import type { ChildProcess } from 'node:child_process'
import type {
	StudyLaunchChildInterface,
	StudyLaunchChildOptions,
	StudyLaunchForward,
	StudyLaunchResult,
} from './types.js'
import { StudyError, refuseStudyOption } from '@src/core'
import {
	groupOption,
	instanceOf,
	isBoolean,
	isFiniteNumber,
	orOf,
	requiredOption,
	resolveOptions,
} from '@orkestrel/contract'
import { isStreamTarget } from '@orkestrel/console/server'
import { StringDecoder } from 'node:string_decoder'
import { drainStudyChild, terminateStudyChild } from '../processes/helpers.js'
import { STUDY_LAUNCH_BYTES, STUDY_LAUNCH_TAIL } from './constants.js'
import { decodeStudyTail } from './helpers.js'

/**
 * Supervises one launched command child until it closes under its stdout allowance and deadline.
 * @example
 * ```ts
 * import { spawn } from 'node:child_process'
 *
 * declare const entry: string
 * const child = spawn(process.execPath, [entry, '--version'], { stdio: ['ignore', 'pipe', 'pipe'] })
 * const result = await new StudyLaunchChild(child, {
 * 	duration: 60000,
 * 	forward: { stdout: false, stderr: false },
 * 	signal: new AbortController().signal,
 * }).execute()
 * result.code // 0 when the command succeeded
 * ```
 */
export class StudyLaunchChild implements StudyLaunchChildInterface {
	readonly #child: ChildProcess
	readonly #duration: number
	readonly #forward: StudyLaunchForward
	readonly #signal: AbortSignal
	readonly #stdout: Buffer[] = []
	readonly #stderr: Buffer[] = []
	readonly #terminated = new AbortController()
	#bytes = 0
	#tailBytes = 0
	#tailTruncated = false
	#failure: Error | undefined
	#expired = false
	#closed = false
	#executed = false

	/** Binds one spawned child to its deadline, output route and the launcher's interruption.
	 * @param child - The spawned child; `execute` subscribes before any of its events can fire.
	 * @param options - The deadline in milliseconds, each stream's route, and the launcher's interruption.
	 * @throws StudyError - Thrown with code `CONFIG` when the deadline, either route, or the interruption is invalid.
	 */
	constructor(child: ChildProcess, options: StudyLaunchChildOptions) {
		const { duration, forward, signal } = resolveOptions(
			options,
			{
				duration: requiredOption(isFiniteNumber, { limit: 'a finite number of milliseconds' }),
				forward: groupOption({
					stdout: requiredOption(isBoolean),
					stderr: requiredOption(orOf(isBoolean, isStreamTarget), {
						limit: 'a boolean or a writable stream target',
					}),
				}),
				signal: requiredOption(instanceOf(AbortSignal), { limit: 'an AbortSignal' }),
			},
			{ door: 'StudyLaunchChild', refuse: refuseStudyOption },
		)
		this.#child = child
		this.#duration = duration
		this.#forward = forward
		this.#signal = signal
	}

	/** Waits for the child to close and reports its exit code and the text each captured stream carried.
	 * @returns The child's code, 130 after interruption or 124 after the deadline, with each captured stream.
	 * @throws StudyError - Thrown with code `CONFIG` when this child is already supervised.
	 */
	execute(): Promise<StudyLaunchResult> {
		if (this.#executed) throw new StudyError('CONFIG', 'Study launch can execute only once')
		this.#executed = true
		const child = this.#child
		const signal = this.#signal
		const target = isStreamTarget(this.#forward.stderr) ? this.#forward.stderr : undefined
		const decoder = target === undefined ? undefined : new StringDecoder('utf8')
		return new Promise((resolve, reject) => {
			const listeners = new AbortController()
			this.#terminated.signal.addEventListener('abort', () => drainStudyChild(child), {
				once: true,
				signal: listeners.signal,
			})
			const timer = setTimeout(() => {
				this.#expired = true
				this.#terminate()
			}, this.#duration)
			signal.addEventListener('abort', () => this.#terminate(), {
				once: true,
				signal: listeners.signal,
			})
			child.stdout?.on('data', (chunk: Buffer) => {
				if (!this.#measure(chunk)) return
				if (this.#forward.stdout) process.stdout.write(chunk)
				else this.#stdout.push(chunk)
			})
			child.stderr?.on('data', (chunk: Buffer) => {
				this.#writeStderr(chunk, decoder)
			})
			child.once('error', (error) => {
				if (this.#closed) return
				this.#failure ??= error
				this.#terminate()
			})
			child.once('close', (code) => {
				this.#closed = true
				clearTimeout(timer)
				listeners.abort()
				if (decoder !== undefined && target !== undefined) {
					const trailing = decoder.end()
					if (trailing !== '') target.write(trailing)
				}
				if (this.#failure !== undefined) {
					reject(this.#failure)
					return
				}
				if (this.#expired)
					this.#writeStderr(
						Buffer.from(
							`study: DEADLINE: Process tree exceeded its ${this.#duration} ms deadline\n`,
						),
					)
				const resolvedCode = signal.aborted ? 130 : this.#expired ? 124 : (code ?? 1)
				const retainTail = this.#forward.stderr === false || resolvedCode !== 0
				resolve({
					code: resolvedCode,
					stdout: Buffer.concat(this.#stdout).toString('utf8'),
					stderr: retainTail ? decodeStudyTail(this.#stderr, this.#tailTruncated) : '',
				})
			})
			if (signal.aborted) this.#terminate()
		})
	}

	// Counts stdout chunks against the 16 MiB allowance; stderr progress never triggers this limit.
	#measure(chunk: Buffer): boolean {
		this.#bytes += chunk.byteLength
		if (this.#bytes <= STUDY_LAUNCH_BYTES) return true
		this.#failure ??= new Error('Study command output exceeds the 16 MiB host allowance')
		this.#terminate()
		return false
	}

	#terminate(): void {
		this.#terminated.abort()
		terminateStudyChild(this.#child)
	}

	#writeStderr(chunk: Buffer, decoder?: StringDecoder): void {
		this.#recordTail(chunk)
		if (isStreamTarget(this.#forward.stderr)) {
			const text = decoder === undefined ? chunk.toString('utf8') : decoder.write(chunk)
			if (text !== '') this.#forward.stderr.write(text)
			return
		}
		if (this.#forward.stderr) process.stderr.write(chunk)
	}

	#recordTail(chunk: Buffer): void {
		if (chunk.byteLength === 0) return
		if (chunk.byteLength >= STUDY_LAUNCH_TAIL) {
			this.#stderr.splice(
				0,
				this.#stderr.length,
				chunk.subarray(chunk.byteLength - STUDY_LAUNCH_TAIL),
			)
			this.#tailBytes = STUDY_LAUNCH_TAIL
			this.#tailTruncated = true
			return
		}
		this.#stderr.push(chunk)
		this.#tailBytes += chunk.byteLength
		while (this.#tailBytes > STUDY_LAUNCH_TAIL) {
			this.#tailTruncated = true
			const head = this.#stderr[0]
			if (head === undefined) break
			const overflow = this.#tailBytes - STUDY_LAUNCH_TAIL
			if (head.byteLength <= overflow) {
				this.#stderr.shift()
				this.#tailBytes -= head.byteLength
			} else {
				this.#stderr[0] = head.subarray(overflow)
				this.#tailBytes -= overflow
			}
		}
	}
}
