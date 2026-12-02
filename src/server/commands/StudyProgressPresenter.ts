import type { StudySeriesEvent, StudyTrial } from '@src/core'
import type { ServerSinkInterface, StreamTargetInterface } from '@orkestrel/console/server'
import type { StudyAgentTraceMilestone } from '../agents/types.js'
import type { StudyProgressPresenterOptions } from './types.js'
import { isRecord } from '@orkestrel/contract'
import { formatDuration } from '@orkestrel/console'
import { createServerSink } from '@orkestrel/console/server'
import { valueToWire } from '../processes/helpers.js'
import { STUDY_HEARTBEAT_DURATION } from './constants.js'
import { formatStudySeriesLine, formatStudyTraceLine } from './helpers.js'

/**
 * Narrates live study execution milestones to `stderr` through `@orkestrel/console` and optionally writes NDJSON milestones to an external trace stream.
 * @example
 * ```ts
 * import { StudyProgressPresenter } from '@orkestrel/study/server'
 *
 * const lines: string[] = []
 * const presenter = new StudyProgressPresenter({
 * 	stderr: { write: (text) => { lines.push(text); return true } },
 * 	mode: 'line',
 * })
 * presenter.series({ event: 'start', study: 'demo', total: 1, goals: 1 })
 * presenter.close()
 * ```
 */
export class StudyProgressPresenter {
	readonly #sink: ServerSinkInterface
	readonly #target: StreamTargetInterface
	readonly #mode: 'tty' | 'line'
	readonly #heartbeat: number
	readonly #trace: ((line: string) => void) | undefined
	readonly #started = performance.now()
	#timer: ReturnType<typeof setInterval> | undefined
	#trial: StudyTrial | undefined
	#goal: string | undefined
	#inline = false
	#closed = false

	/** Creates a live progress presenter over `stderr` with optional external NDJSON tracing.
	 * @param options - Target stream, presentation mode, heartbeat interval, and external trace callback.
	 */
	constructor(options: StudyProgressPresenterOptions = {}) {
		const target = options.stderr ?? process.stderr
		this.#target = target
		this.#sink = createServerSink({ stdout: target, stderr: target })
		this.#mode = options.mode ?? (target.isTTY === true ? 'tty' : 'line')
		this.#heartbeat = options.heartbeat ?? STUDY_HEARTBEAT_DURATION
		this.#trace = options.trace
	}

	/** Arms the unrefed periodic heartbeat timer until `done` or `close`. */
	start(): void {
		if (this.#closed || this.#timer !== undefined || this.#heartbeat <= 0) return
		this.#timer = setInterval(() => this.#pulse(), this.#heartbeat)
		this.#timer.unref()
	}

	/** Narrates one series lifecycle, exchange, or budget milestone.
	 * @param event - Pure core execution milestone without prompt or response text.
	 */
	series(event: StudySeriesEvent): void {
		if (this.#closed) return
		this.#recordTrace(event)
		if (event.event === 'start') this.start()
		if (event.event === 'trial') {
			this.#trial = event.state === 'start' ? event.trial : undefined
			if (event.state === 'finish') this.#goal = undefined
		} else if (event.event === 'goal') {
			this.#trial = event.trial
			this.#goal = event.state === 'start' ? event.goal : undefined
		} else if (event.event === 'exchange' || event.event === 'budget') {
			this.#trial = event.trial
			this.#goal = event.goal
		}
		const line = formatStudySeriesLine(event)
		if (this.#mode === 'tty' && (event.event === 'exchange' || event.event === 'budget')) {
			this.#writeInline(line)
			return
		}
		if (
			this.#mode === 'line' &&
			(event.event === 'budget' || (event.event === 'exchange' && event.failure === undefined))
		)
			return
		const level =
			(event.event === 'trial' || event.event === 'goal' || event.event === 'exchange') &&
			event.failure !== undefined
				? 'error'
				: event.event === 'done' && event.failed > 0
					? 'warn'
					: 'info'
		this.#writeLine(line, level)
		if (event.event === 'done') this.#clearTimer()
	}

	/** Narrates one lightweight intra-goal trace milestone received from a worker over IPC.
	 * @param milestone - Bounded trace milestone without prompt or response text.
	 */
	trace(milestone: StudyAgentTraceMilestone): void {
		if (this.#closed) return
		this.#recordTrace({
			...(this.#trial === undefined ? {} : { trial: this.#trial.id }),
			...milestone,
		})
		const line = formatStudyTraceLine(milestone, this.#trial?.id)
		if (this.#mode === 'tty') this.#writeInline(line)
		else this.#writeLine(line, 'info')
	}

	/** Clears the heartbeat timer and terminates any active inline TTY line. */
	close(): void {
		if (this.#closed) return
		this.#closed = true
		this.#clearTimer()
		this.#commitInline()
	}

	#pulse(): void {
		if (this.#closed) return
		const elapsed = formatDuration(Math.ceil(performance.now() - this.#started))
		const line = `[study] heartbeat trial=${this.#trial?.id ?? '-'} goal=${this.#goal ?? '-'} elapsed=${elapsed}`
		if (this.#mode === 'tty') this.#writeInline(line)
		else this.#writeLine(line, 'info')
	}

	#writeInline(line: string): void {
		const width = Math.max(0, this.#sink.columns - 1)
		const padded = line.length < width ? line.padEnd(width, ' ') : line
		this.#sink.write(`\r${padded}`, 'info')
		this.#inline = true
	}

	#writeLine(line: string, level: 'info' | 'warn' | 'error'): void {
		this.#commitInline()
		this.#sink.write(line, level)
	}

	#commitInline(): void {
		if (!this.#inline) return
		this.#inline = false
		this.#target.write('\n')
	}

	#clearTimer(): void {
		if (this.#timer === undefined) return
		clearInterval(this.#timer)
		this.#timer = undefined
	}

	#recordTrace(payload: unknown): void {
		if (this.#trace === undefined) return
		this.#trace(
			JSON.stringify(
				valueToWire({
					time: new Date().toISOString(),
					...(isRecord(payload) ? payload : {}),
				}),
			),
		)
	}
}
