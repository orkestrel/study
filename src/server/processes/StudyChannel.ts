import type {
	StudyChannelInterface,
	StudyChannelOptions,
	StudyFrame,
	StudyOperation,
	StudyResponse,
} from './types.js'
import type { JSONValue } from '@orkestrel/contract'
import { StudyControl, failureToStudyError, readStudyFailure } from '@src/core'
import { STUDY_FRAME_BYTES, STUDY_PENDING_LIMIT, STUDY_PROGRESS_BYTES } from './constants.js'
import { createStudyProcessFailure, valueToWire } from './helpers.js'
import { isStudyFrame, isStudyProcessFailure } from './validators.js'

/**
 * Correlates bounded IPC work and rejects every outstanding request on transport failure.
 * @example
 * ```ts
 * import { fork } from 'node:child_process'
 *
 * declare const entry: string
 * const channel = new StudyChannel({
 * 	endpoint: fork(entry),
 * 	handle: async () => null,
 * 	abort: () => undefined,
 * })
 * const reply = await channel.request('evidence', null)
 * channel.close()
 * ```
 */
export class StudyChannel implements StudyChannelInterface {
	#options: StudyChannelOptions
	#control = new StudyControl()
	readonly #responses = new Map<number, StudyResponse>()
	#next = 0
	#received = 0
	readonly #requests = new Set<symbol>()
	#message: (value: unknown) => void
	#disconnect: () => void
	#error: (error: Error) => void

	/** Subscribes to one native IPC endpoint.
	 * @param options - Native endpoint and owning domain handlers; the bag is snapshotted while selected collaborators keep their identity.
	 */
	constructor(options: StudyChannelOptions) {
		this.#options = { ...options }
		this.#message = this.#onMessage.bind(this)
		this.#disconnect = this.#onDisconnect.bind(this)
		this.#error = this.close.bind(this)
		this.#options.endpoint.on('message', this.#message)
		this.#options.endpoint.on('disconnect', this.#disconnect)
		this.#options.endpoint.on('error', this.#error)
	}

	get signal(): AbortSignal {
		return this.#control.signal
	}

	/** Sends one correlated domain request.
	 * @param operation - The domain operation expected by the peer.
	 * @param value - Public JSON payload.
	 * @returns The peer's acknowledged result.
	 */
	request(operation: StudyOperation, value: JSONValue): Promise<JSONValue> {
		if (this.#control.failure !== undefined)
			return Promise.reject(failureToStudyError(this.#control.failure))
		if (this.#responses.size >= STUDY_PENDING_LIMIT)
			return Promise.reject(
				failureToStudyError(createStudyProcessFailure('Study IPC pending limit exceeded')),
			)
		const id = ++this.#next
		return new Promise<JSONValue>((resolve, reject) => {
			this.#responses.set(id, { resolve, reject })
			this.#send({ id, operation, value }).catch((error: unknown) => this.close(error))
		})
	}

	/** Forwards cancellation without closing the cleanup transport.
	 * @param value - Validated goal, trial or ticket cancellation attribution.
	 */
	abort(value: JSONValue): void {
		void this.#send({ id: 0, operation: 'abort', value }).catch((error: unknown) =>
			this.close(error),
		)
	}

	/** Sends a bounded lightweight progress notification without blocking or consuming request quota.
	 * @param value - Bounded milestone payload without prompt or response text.
	 */
	progress(value: JSONValue): void {
		if (this.#control.failure !== undefined) return
		const frame: StudyFrame = { id: 0, operation: 'progress', value }
		if (Buffer.byteLength(JSON.stringify(frame)) > STUDY_PROGRESS_BYTES) return
		void this.#send(frame).catch(() => undefined)
	}

	/** Removes endpoint handlers and rejects all unresolved calls.
	 * @param error - The first transport or owning lifecycle failure.
	 */
	close(
		error: unknown = failureToStudyError(createStudyProcessFailure('Study channel closed')),
	): void {
		this.#control.fail(readStudyFailure(error))
		this.#options.endpoint.removeListener('message', this.#message)
		this.#options.endpoint.removeListener('disconnect', this.#disconnect)
		this.#options.endpoint.removeListener('error', this.#error)
		for (const response of this.#responses.values())
			response.reject(failureToStudyError(this.#control.failure ?? readStudyFailure(error)))
		this.#responses.clear()
		this.#control.close()
	}

	// Node dispatches every frame of one read before any microtask, so a fault closes here, synchronously, before a later frame is admitted.
	#onMessage(value: unknown): void {
		try {
			this.#receive(value)
		} catch (error) {
			this.close(error)
		}
	}

	#onDisconnect(): void {
		this.close(failureToStudyError(createStudyProcessFailure('Study process disconnected')))
	}

	async #send(frame: StudyFrame): Promise<void> {
		if (Buffer.byteLength(JSON.stringify(frame)) > STUDY_FRAME_BYTES)
			throw failureToStudyError(createStudyProcessFailure('Study IPC frame limit exceeded'))
		if (!this.#options.endpoint.connected || this.#options.endpoint.send === undefined)
			throw failureToStudyError(createStudyProcessFailure('Study IPC is unavailable'))
		await new Promise<void>((resolve, reject) => {
			this.#options.endpoint.send?.(frame, undefined, {}, (error: Error | null) =>
				error === null ? resolve() : reject(error),
			)
		})
	}

	#receive(value: unknown): void {
		if (!isStudyFrame(value) || Buffer.byteLength(JSON.stringify(value)) > STUDY_FRAME_BYTES)
			throw failureToStudyError(createStudyProcessFailure('Malformed study IPC frame'))
		if (value.operation === 'abort') {
			if (value.id !== 0)
				throw failureToStudyError(createStudyProcessFailure('Foreign study cancellation'))
			this.#options.abort(value.value)
			return
		}
		if (value.operation === 'progress') {
			if (value.id !== 0 || Buffer.byteLength(JSON.stringify(value)) > STUDY_PROGRESS_BYTES)
				throw failureToStudyError(createStudyProcessFailure('Malformed study progress frame'))
			try {
				this.#options.progress?.(value.value)
			} catch {
				/* Progress observer faults never close the IPC channel. */
			}
			return
		}
		if (value.operation === 'reply' || value.operation === 'error') {
			const response = this.#responses.get(value.id)
			if (response === undefined)
				throw failureToStudyError(createStudyProcessFailure('Unknown study IPC reply'))
			if (value.operation === 'reply') response.resolve(value.value)
			else {
				if (!isStudyProcessFailure(value.value))
					throw failureToStudyError(createStudyProcessFailure('Invalid study IPC failure'))
				response.reject(failureToStudyError(value.value))
			}
			this.#responses.delete(value.id)
			return
		}
		if (value.id !== this.#received + 1 || this.#requests.size >= STUDY_PENDING_LIMIT)
			throw failureToStudyError(
				createStudyProcessFailure('Out-of-order or excessive study IPC request'),
			)
		const id = value.id
		this.#received = id
		// The request joins the registry before its handler can run, so a request the handler admits
		// on its synchronous path meets the limit.
		const request = Symbol('request')
		this.#requests.add(request)
		void this.#answer(id, request, value.operation, value.value).catch((error: unknown) =>
			this.close(error),
		)
	}

	async #answer(
		id: number,
		request: symbol,
		operation: StudyOperation,
		value: JSONValue,
	): Promise<void> {
		try {
			const result = await this.#options.handle(operation, value)
			// The admitted id answers both outcomes: another listener on the shared endpoint may edit
			// the borrowed frame while the handler is pending.
			await this.#send({ id, operation: 'reply', value: result })
		} catch (error) {
			await this.#send({
				id,
				operation: 'error',
				value: valueToWire(readStudyFailure(error)),
			})
		} finally {
			this.#requests.delete(request)
		}
	}
}
