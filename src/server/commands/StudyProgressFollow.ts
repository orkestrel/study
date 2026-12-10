import type { StudyManifest, StudyTrial } from '@src/core'
import type { NDJSONParserInterface } from '@orkestrel/ndjson'
import type { FSWatcher } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import type {
	StudyProgressAdvance,
	StudyProgressFollowInterface,
	StudyProgressFollowOptions,
} from './types.js'
import { StudyError, refuseStudyOption } from '@src/core'
import {
	defaultOption,
	instanceOf,
	isFiniteNumber,
	isString,
	literalOf,
	optionalOption,
	requiredOption,
	resolveOptions,
} from '@orkestrel/contract'
import { isStreamTarget } from '@orkestrel/console/server'
import { createNDJSONParser } from '@orkestrel/ndjson'
import { constants, watch } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { matchesSystemError } from '../helpers.js'
import { checkStudyDirectory, readStudyProgressAttempt } from '../stores/helpers.js'
import { isStudyCustodyEvidence, isStudyCustodyManifest } from '../stores/validators.js'
import { STUDY_FOLLOW_INTERVAL } from './constants.js'
import { formatStudyProgressAdvance } from './helpers.js'

/**
 * Watches a live study result's trial evidence and terminal records until `seal.json` arrives.
 * @example
 * ```ts
 * import type { StudyManifest } from '@orkestrel/study'
 * import { StudyProgressFollow } from '@orkestrel/study/server'
 *
 * declare const directory: string
 * declare const manifest: StudyManifest
 * const follower = new StudyProgressFollow({
 * 	directory,
 * 	manifest,
 * 	from: undefined,
 * 	format: 'ndjson',
 * 	stdout: process.stdout,
 * 	signal: new AbortController().signal,
 * })
 * await follower.execute()
 * ```
 */
export class StudyProgressFollow implements StudyProgressFollowInterface {
	readonly #directory: string
	readonly #manifest: StudyManifest
	readonly #from: string | undefined
	readonly #format: 'ndjson' | 'text'
	readonly #stdout: StudyProgressFollowOptions['stdout']
	readonly #signal: AbortSignal
	readonly #interval: number
	readonly #horizons: ReadonlyMap<string, readonly string[]>
	readonly #parsers = new Map<string, NDJSONParserInterface>()
	readonly #decoders = new Map<string, StringDecoder>()
	readonly #offsets = new Map<string, number>()
	readonly #lines = new Map<string, number>()
	readonly #ended = new Set<string>()
	readonly #watched = new Map<string, FSWatcher>()
	#dirty = false
	#notify: (() => void) | undefined
	#executed = false

	/** Binds one live or sealed result directory to its streaming progress sink.
	 * @param options - Result directory, manifest, optional `--from` filter, format, stdout target, and cancellation.
	 */
	constructor(options: StudyProgressFollowOptions) {
		const resolved = resolveOptions(
			options,
			{
				directory: requiredOption(isString, { limit: 'a string path' }),
				manifest: requiredOption(isStudyCustodyManifest, { limit: 'a valid study manifest' }),
				from: optionalOption(isString),
				format: requiredOption(literalOf('ndjson', 'text'), { limit: 'ndjson or text' }),
				stdout: requiredOption(isStreamTarget, { limit: 'a writable stream target' }),
				signal: requiredOption(instanceOf(AbortSignal), { limit: 'an AbortSignal' }),
				interval: defaultOption(isFiniteNumber, STUDY_FOLLOW_INTERVAL, {
					limit: 'a finite number of milliseconds',
				}),
			},
			{ door: 'StudyProgressFollow', refuse: refuseStudyOption },
		)
		this.#directory = resolved.directory
		this.#manifest = resolved.manifest
		this.#from = resolved.from
		this.#format = resolved.format
		this.#stdout = resolved.stdout
		this.#signal = resolved.signal
		this.#interval = resolved.interval
		this.#horizons = new Map(
			resolved.manifest.scenarios.map(
				(scenario) => [scenario.id, scenario.goals.map(({ id }) => id)] as const,
			),
		)
	}

	/** Watches trials and `seal.json`, emitting advances until `seal.json` arrives or `signal` aborts.
	 * @returns Nothing after `seal.json` is observed and emitted.
	 */
	async execute(): Promise<void> {
		if (this.#executed) throw new StudyError('CONFIG', 'Progress follow can execute only once')
		this.#executed = true
		const timer = setInterval(() => this.#wake(), this.#interval)
		timer.unref()
		const listeners = new AbortController()
		this.#signal.addEventListener('abort', () => this.#wake(), {
			once: true,
			signal: listeners.signal,
		})
		try {
			while (true) {
				this.#signal.throwIfAborted()
				this.#dirty = false
				this.#refreshWatchers()
				const sealed = await this.#scan()
				if (sealed) {
					this.#emit({ event: 'seal', id: this.#manifest.id, sealed: true })
					return
				}
				if (!this.#dirty) await this.#wait()
			}
		} finally {
			clearInterval(timer)
			listeners.abort()
			for (const watcher of this.#watched.values()) watcher.close()
			this.#watched.clear()
		}
	}

	async #scan(): Promise<boolean> {
		const sealed = await lstat(join(this.#directory, 'seal.json')).then(
			(stat) => stat.isFile(),
			(error: unknown) => {
				if (matchesSystemError(error, 'ENOENT')) return false
				throw error
			},
		)
		for (const trial of this.#manifest.schedule) {
			this.#signal.throwIfAborted()
			await this.#scanTrial(trial)
		}
		return sealed
	}

	async #scanTrial(trial: StudyTrial): Promise<void> {
		const folder = join(this.#directory, 'execution', 'trials', trial.id)
		const path = join(folder, 'evidence.jsonl')
		const horizon = this.#horizons.get(trial.scenario) ?? []
		const prior = await lstat(path).catch((error: unknown) => {
			if (matchesSystemError(error, 'ENOENT')) return undefined
			throw error
		})
		if (prior !== undefined) {
			await checkStudyDirectory(folder)
			if (prior.isSymbolicLink() || !prior.isFile())
				throw new StudyError('CUSTODY', 'Invalid evidence file')
			const offset = this.#offsets.get(trial.id) ?? 0
			const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
			const chunk = await open(path, flags).then((handle) =>
				handle
					.stat()
					.then(async (stat) => {
						if (!stat.isFile() || stat.dev !== prior.dev || stat.ino !== prior.ino)
							throw new StudyError('CUSTODY', 'Custody file changed during admission')
						if (stat.size > this.#manifest.bounds.trial.bytes)
							throw new StudyError('CUSTODY', 'Evidence exceeds the declared trial')
						if (stat.size <= offset) return Buffer.alloc(0)
						const length = stat.size - offset
						return this.#readRange(handle, Buffer.alloc(length), 0, offset)
					})
					.finally(() => handle.close()),
			)
			if (chunk.byteLength > 0) {
				this.#offsets.set(trial.id, offset + chunk.byteLength)
				const decoder = this.#decoder(trial.id)
				const parser = this.#parser(trial.id)
				const text = decoder.write(chunk)
				const records = this.#parseChunk(parser, text, trial.id)
				const fromIndex = this.#from === undefined ? 0 : horizon.indexOf(this.#from)
				for (const record of records) {
					const line = (this.#lines.get(trial.id) ?? 0) + 1
					this.#lines.set(trial.id, line)
					if (!isStudyCustodyEvidence(record) || !horizon.includes(record.goal))
						throw new StudyError(
							'CUSTODY',
							`Evidence line ${String(line)} of trial ${trial.id} is not a row of a declared goal`,
						)
					if (horizon.indexOf(record.goal) >= fromIndex)
						this.#emit({
							event: 'evidence',
							trial: trial.id,
							goal: record.goal,
							line,
							name: record.event,
						})
				}
			}
		}
		if (!this.#ended.has(trial.id)) {
			const record = await readStudyProgressAttempt(folder, this.#manifest, trial.id)
			if (record !== undefined) {
				this.#ended.add(trial.id)
				this.#emit({
					event: 'trial',
					trial: trial.id,
					ended: true,
					failure: record.failure,
				})
			}
		}
	}

	#parseChunk(
		parser: NDJSONParserInterface,
		text: string,
		trial: string,
	): ReadonlyArray<Record<string, unknown>> {
		try {
			return parser.parse(text)
		} catch {
			const line = (this.#lines.get(trial) ?? 0) + 1
			throw new StudyError(
				'CUSTODY',
				`Evidence line ${String(line)} of trial ${trial} is not a row of a declared goal`,
			)
		}
	}

	#decoder(trial: string): StringDecoder {
		const existing = this.#decoders.get(trial)
		if (existing !== undefined) return existing
		const created = new StringDecoder('utf8')
		this.#decoders.set(trial, created)
		return created
	}

	#parser(trial: string): NDJSONParserInterface {
		const existing = this.#parsers.get(trial)
		if (existing !== undefined) return existing
		const created = createNDJSONParser()
		this.#parsers.set(trial, created)
		return created
	}

	#refreshWatchers(): void {
		const paths = [
			this.#directory,
			join(this.#directory, 'execution'),
			join(this.#directory, 'execution', 'trials'),
			...this.#manifest.schedule.map((trial) =>
				join(this.#directory, 'execution', 'trials', trial.id),
			),
		]
		for (const target of paths) this.#watch(target)
	}

	#watch(target: string): void {
		if (this.#watched.has(target)) return
		try {
			const watcher = watch(target, { persistent: false }, () => this.#wake())
			watcher.on('error', () => {
				watcher.close()
				this.#watched.delete(target)
			})
			this.#watched.set(target, watcher)
		} catch {
			/* Absent directories are picked up on a later scan or fallback tick. */
		}
	}

	#emit(advance: StudyProgressAdvance): void {
		this.#stdout.write(`${formatStudyProgressAdvance(advance, this.#format)}\n`)
	}

	#wake(): void {
		this.#dirty = true
		const resolve = this.#notify
		if (resolve === undefined) return
		this.#notify = undefined
		resolve()
	}

	#wait(): Promise<void> {
		if (this.#dirty || this.#signal.aborted) return Promise.resolve()
		return new Promise((resolve) => {
			this.#notify = resolve
		})
	}

	async #readRange(
		handle: FileHandle,
		target: Buffer,
		filled: number,
		position: number,
	): Promise<Buffer> {
		if (filled >= target.length) return target
		const chunk = await handle.read(target, filled, target.length - filled, position + filled)
		return chunk.bytesRead === 0
			? target.subarray(0, filled)
			: this.#readRange(handle, target, filled + chunk.bytesRead, position)
	}
}
