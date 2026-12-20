import type { StudyRole } from '@src/core'
import type {
	StudyOllamaFetchFunction,
	StudyOllamaReplayInterface,
	StudyOllamaReplayOptions,
} from './types.js'
import type { StudyFault } from '../types.js'
import { StudyError } from '@src/core'
import { isBudgetError } from '@orkestrel/budget'
import { isFunction } from '@orkestrel/contract'
import { validateStudyExchangeHistory } from '../stores/helpers.js'
import { isStudyOllamaMetadata } from './validators.js'
import { describeStudyReplayDifference, splitStudyOllamaChunks } from './helpers.js'

/**
 * Answers declared HTTP prefixes from complete ordered recorded application bytes.
 * @example
 * ```ts
 * declare const history: StudyExchangeHistory
 * declare const limit: StudyOllamaMetadata
 * const replay = new StudyOllamaReplay({
 * 	history,
 * 	url: 'http://127.0.0.1:11500',
 * 	prefix: history.exchanges.length,
 * 	limit,
 * 	signal: new AbortController().signal,
 * })
 * await replay.close()
 * ```
 */
export class StudyOllamaReplay implements StudyOllamaReplayInterface {
	readonly #options: StudyOllamaReplayOptions
	readonly #readers = new Map<ReadableStream<Uint8Array>, AbortController>()
	readonly #responses = new Set<Promise<Response>>()
	readonly #served = new WeakSet<Response>()
	readonly #started = performance.now()
	#cursor: number
	#bytes = 0
	#calls = 0
	#fault: StudyFault | undefined
	#closed = false

	/** Owns and revalidates the complete selected history before any sender can be reached.
	 * @param options - Verified history, explicit prefix, executing origin and independent bounds.
	 */
	constructor(options: StudyOllamaReplayOptions) {
		const { signal, fetch, ...configuration } = options
		const owned = structuredClone(configuration)
		validateStudyExchangeHistory(owned.history)
		const url = new URL(owned.url)
		if (
			!['http:', 'https:'].includes(url.protocol) ||
			url.username !== '' ||
			url.password !== '' ||
			url.search !== '' ||
			url.hash !== '' ||
			url.pathname !== '/' ||
			!Number.isSafeInteger(owned.prefix) ||
			owned.prefix <= 0 ||
			owned.prefix > owned.history.exchanges.length ||
			(fetch === undefined && owned.prefix !== owned.history.exchanges.length) ||
			(fetch !== undefined && !isFunction(fetch)) ||
			!isStudyOllamaMetadata(owned.limit)
		)
			throw new StudyError(
				'CONFIG',
				'Replay requires an explicit valid origin, prefix and current bounds',
			)
		if (owned.prefix < owned.history.declaration.maintenance.length)
			throw new StudyError('CONFIG', 'Replay prefix omits recorded maintenance')
		if (
			fetch !== undefined &&
			(owned.history.exchanges[owned.prefix - 1]?.attempt.stage === 'postflight' ||
				owned.history.exchanges[owned.prefix]?.attempt.stage === 'preflight')
		)
			throw new StudyError(
				'CONFIG',
				'Live replay prefix must end after preflight and before postflight',
			)
		signal.throwIfAborted()
		this.#options = { ...owned, signal, ...(fetch === undefined ? {} : { fetch }) }
		this.#cursor = owned.history.declaration.maintenance.length
	}

	/** Supplies recorded native responses, forwarding only after the exact declared prefix.
	 * @param role - The validated Study responsibility.
	 * @param input - The executing origin and exact route.
	 * @param init - The method, encoded body and bounded signal.
	 * @returns The recorded response or the explicit live collaborator's response.
	 */
	readonly fetch: StudyOllamaFetchFunction = (role, input, init) => {
		if (
			this.#closed ||
			this.#fault !== undefined ||
			this.#responses.size !== 0 ||
			this.#readers.size !== 0
		) {
			const error =
				this.#fault?.error ??
				new StudyError(
					'FAULT',
					'Replay request is closed, concurrent or follows an unread response',
				)
			this.#fault ??= { error }
			return Promise.reject(error)
		}
		const response = this.#fetch(role, input, init).catch((error: unknown) => {
			// An Agent budget's cut is reported by Agent's own result, so nothing is retained to re-raise.
			if (!isBudgetError(error)) this.#fault ??= { error }
			throw error
		})
		this.#responses.add(response)
		void response.then(
			() => this.#responses.delete(response),
			() => this.#responses.delete(response),
		)
		return response
	}

	/** Reports whether this replay answered a response from the recording.
	 * @param response - The response its `fetch` returned.
	 * @returns True if the response came from the recorded prefix; false otherwise.
	 */
	served(response: Response): boolean {
		return this.#served.has(response)
	}

	/** Refuses a mismatch, an unread response or an incompletely consumed prefix. */
	check(): void {
		if (this.#fault !== undefined) throw this.#fault.error
		this.#options.signal.throwIfAborted()
		if (
			this.#cursor < this.#options.prefix ||
			this.#readers.size !== 0 ||
			this.#responses.size !== 0
		)
			throw new StudyError('FAULT', 'Replay prefix is incomplete or still being read')
	}

	/** Closes admission and cancels retained replay responses.
	 * @returns Completion after pending sends and owned readers settle.
	 */
	async close(): Promise<void> {
		this.#closed = true
		const error = new StudyError('FAULT', 'Replay response was closed')
		const entries = [...this.#readers.entries()]
		this.#readers.clear()
		await Promise.allSettled(
			entries.map(([stream, teardown]) => {
				if (stream.locked) {
					teardown.abort(error)
					return Promise.resolve()
				}
				return stream.cancel(error)
			}),
		)
		await Promise.allSettled([...this.#responses])
	}

	async #fetch(role: StudyRole, input: string | URL, init: RequestInit): Promise<Response> {
		this.#options.signal.throwIfAborted()
		init.signal?.throwIfAborted()
		if (this.#cursor >= this.#options.prefix) {
			if (this.#options.fetch === undefined)
				throw new StudyError(
					'FAULT',
					describeStudyReplayDifference(undefined, {
						ordinal: this.#cursor + 1,
						path: new URL(input).pathname,
						method: init.method ?? 'GET',
						role,
						body: new Uint8Array(),
					}) ?? 'Replay member=none',
				)
			const response = await this.#options.fetch(role, input, init)
			if (this.#closed) {
				await response.body?.cancel().catch(() => undefined)
				throw new StudyError('FAULT', 'Replay was closed during live fetch')
			}
			return response
		}
		const pair = this.#options.history.exchanges[this.#cursor]
		const url = new URL(input)
		const request = new Request(url, init)
		const body = Buffer.from(await request.arrayBuffer())
		if (this.#closed) throw new StudyError('FAULT', 'Replay was closed during request read')
		const reason = describeStudyReplayDifference(pair?.attempt, {
			ordinal: this.#cursor + 1,
			path:
				url.origin === new URL(this.#options.url).origin &&
				url.username === '' &&
				url.password === '' &&
				url.search === '' &&
				url.hash === ''
					? url.pathname
					: url.href,
			method: request.method,
			role,
			body,
		})
		if (reason !== undefined) throw new StudyError('FAULT', reason)
		if (pair === undefined) throw new StudyError('FAULT', 'Replay cursor has no recorded exchange')
		this.#calls += 1
		this.#bytes += body.length + pair.response.size
		if (this.#calls > this.#options.limit.calls || this.#bytes > this.#options.limit.bytes)
			throw new StudyError('CAPACITY', 'Replay exceeds the executing allowance')
		if (performance.now() - this.#started >= this.#options.limit.duration)
			throw new StudyError('DEADLINE', 'Replay exceeds the executing duration')
		this.#cursor += 1
		const bytes = Buffer.from(pair.response.body, 'base64')
		const source = splitStudyOllamaChunks(bytes, pair.response.chunks).values()
		const teardown = new AbortController()
		const listeners = new AbortController()
		const stream = new ReadableStream<Uint8Array>(
			{
				start: (controller) => {
					teardown.signal.addEventListener(
						'abort',
						() => controller.error(teardown.signal.reason),
						{
							once: true,
							signal: listeners.signal,
						},
					)
				},
				pull: (controller) => {
					if (this.#options.signal.aborted || init.signal?.aborted || this.#closed) {
						const error =
							this.#options.signal.reason ??
							init.signal?.reason ??
							new StudyError('FAULT', 'Replay response was closed')
						this.#fault ??= { error }
						listeners.abort()
						this.#readers.delete(stream)
						controller.error(error)
						return
					}
					const chunk = source.next()
					if (chunk.done) {
						listeners.abort()
						controller.close()
						this.#readers.delete(stream)
					} else controller.enqueue(chunk.value)
				},
				cancel: () => {
					listeners.abort()
					this.#readers.delete(stream)
					this.#fault ??= { error: new StudyError('FAULT', 'Replay response was abandoned') }
				},
			},
			{ highWaterMark: 0 },
		)
		this.#readers.set(stream, teardown)
		const served = new Response(stream, {
			status: pair.response.status,
			headers: pair.response.headers
				.filter(([name]) => name !== 'content-encoding')
				.map(([name, value]): [string, string] => [name, value]),
		})
		this.#served.add(served)
		return served
	}
}
