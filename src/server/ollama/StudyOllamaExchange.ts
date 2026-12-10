import type { StudyAgentDispatch, StudyTicketInterface } from '@src/core'
import type { OllamaMetrics } from '@orkestrel/ollama'
import type { TimeoutInterface } from '@orkestrel/timeout'
import type {
	StudyOllamaActivity,
	StudyOllamaDecoderInterface,
	StudyOllamaExchangeInterface,
	StudyOllamaExchangeOptions,
	StudyOllamaRequest,
	StudyOllamaTerminal,
} from './types.js'
import type { StudyExchangeIdentity, StudyExchangeReply } from '../stores/types.js'
import { StudyError } from '@src/core'
import { buildStudyOllamaBytes } from './helpers.js'

/**
 * Tracks one owned HTTP response through its counted bytes, decoded rows, terminal and settlement.
 * @example
 * ```ts
 * declare const options: StudyOllamaExchangeOptions
 * const exchange = new StudyOllamaExchange(options)
 * exchange.decode(new TextEncoder().encode('{"done":false}\n{"do'))
 * exchange.take(false) // ['{"done":false}']
 * exchange.settle()
 * ```
 */
export class StudyOllamaExchange implements StudyOllamaExchangeInterface {
	readonly #deadline: TimeoutInterface | undefined
	readonly #slot: symbol
	readonly #identity: StudyExchangeIdentity | undefined
	readonly #headers: ReadonlyArray<readonly [string, string]>
	readonly #ceiling: number
	readonly #activity: StudyOllamaActivity
	readonly #request: StudyOllamaRequest
	readonly #ticket: StudyTicketInterface
	readonly #signal: AbortSignal
	readonly #reader: ReadableStreamDefaultReader<Uint8Array>
	readonly #decoder: StudyOllamaDecoderInterface
	readonly #status: number
	readonly #started: number
	readonly #id: number
	readonly #sent: number
	readonly #dispatch: StudyAgentDispatch | undefined
	readonly #served: boolean
	#bytes: number
	#text = ''
	#terminal: StudyOllamaTerminal | undefined
	#telemetry: OllamaMetrics | undefined
	#settled = false
	readonly #chunks: Uint8Array[] = []
	#recorded = false
	readonly #abort = new AbortController()

	/** Binds the facts of one dispatched request and its open response.
	 * @param options - The request, accounting boundary, reader and identities; its byte count starts the tally.
	 */
	constructor(options: StudyOllamaExchangeOptions) {
		this.#deadline = options.deadline
		this.#slot = options.slot
		this.#identity = options.identity
		this.#headers = options.headers
		this.#ceiling = options.ceiling
		this.#activity = options.activity
		this.#request = options.request
		this.#ticket = options.ticket
		this.#signal = options.signal
		this.#reader = options.reader
		this.#decoder = options.decoder
		this.#status = options.status
		this.#started = options.started
		this.#id = options.id
		this.#sent = options.sent
		this.#dispatch = options.dispatch
		this.#served = options.served
		this.#bytes = options.bytes
	}

	/** Holds the recording deadline armed immediately before send, released at settlement. */
	get deadline(): TimeoutInterface | undefined {
		return this.#deadline
	}

	/** Holds the admission registry key until this exchange settles. */
	get slot(): symbol {
		return this.#slot
	}

	/** Holds the sidecar identity when recording is declared. */
	get identity(): StudyExchangeIdentity | undefined {
		return this.#identity
	}

	/** Holds bounded reply headers in native iteration order. */
	get headers(): ReadonlyArray<readonly [string, string]> {
		return this.#headers
	}

	/** Holds the combined request and response byte ceiling admitted for this exchange. */
	get ceiling(): number {
		return this.#ceiling
	}

	/** Holds the goal's accounting boundary the request was dispatched under. */
	get activity(): StudyOllamaActivity {
		return this.#activity
	}

	/** Holds the dispatched request's validated facts. */
	get request(): StudyOllamaRequest {
		return this.#request
	}

	/** Holds the admission ticket the request holds until settlement. */
	get ticket(): StudyTicketInterface {
		return this.#ticket
	}

	/** Holds the signal that cancels the native response. */
	get signal(): AbortSignal {
		return this.#signal
	}

	/** Holds the native response reader. */
	get reader(): ReadableStreamDefaultReader<Uint8Array> {
		return this.#reader
	}

	/** Holds the strict decoder the response text passes through. */
	get decoder(): StudyOllamaDecoderInterface {
		return this.#decoder
	}

	/** Holds the HTTP status the daemon answered with. */
	get status(): number {
		return this.#status
	}

	/** Holds the monotonic millisecond reading taken when the exchange started. */
	get started(): number {
		return this.#started
	}

	/** Holds the trial-local request id. */
	get id(): number {
		return this.#id
	}

	/** Holds the monotonic millisecond reading taken immediately before native fetch. */
	get sent(): number {
		return this.#sent
	}

	/** Holds the canonical dispatch this wire request was made for, when the caller measured one. */
	get dispatch(): StudyAgentDispatch | undefined {
		return this.#dispatch
	}

	/** Reports whether a keyed replay served the response from a recording. */
	get served(): boolean {
		return this.#served
	}

	/** Holds the encoded request bytes plus every response byte counted so far. */
	get bytes(): number {
		return this.#bytes
	}

	/** Holds the decoded response text not yet consumed as complete rows. */
	get text(): string {
		return this.#text
	}

	/** Holds the validated terminal row after observation. */
	get terminal(): StudyOllamaTerminal | undefined {
		return this.#terminal
	}

	/** Holds the daemon telemetry, the Ollama metrics of the terminal row, after observation. */
	get telemetry(): OllamaMetrics | undefined {
		return this.#telemetry
	}

	/** Reports whether the request was accounted, finished or failed. */
	get settled(): boolean {
		return this.#settled
	}

	/** Reports whether a sidecar terminal has already been admitted. */
	get recorded(): boolean {
		return this.#recorded
	}

	/** Reports whether the consumer aborted the response; native accounting continues independently. */
	get aborted(): boolean {
		return this.#abort.signal.aborted
	}

	/** Holds the exact bounded bytes and native chunk lengths observed so far. */
	get reply(): StudyExchangeReply {
		return {
			status: this.status,
			headers: this.headers,
			...buildStudyOllamaBytes(Buffer.concat(this.#chunks)),
			chunks: this.#chunks.map((chunk) => chunk.byteLength),
		}
	}

	/** Marks the response aborted by its consumer for the finalizer; known EOF accounting continues.
	 * @param reason - The normalized consumer reason; the first abort keeps its identity.
	 */
	abort(reason: unknown): void {
		this.#abort.abort(reason)
	}

	/** Refuses further response work after the consumer aborted.
	 * @throws unknown - Thrown with the reason the first abort carried.
	 */
	check(): void {
		this.#abort.signal.throwIfAborted()
	}

	/** Retains one bounded chunk before decoding changes its representation.
	 * @param chunk - The native response bytes already counted under the ceiling.
	 */
	retain(chunk: Uint8Array): void {
		if (this.identity !== undefined && chunk.byteLength > 0) this.#chunks.push(Buffer.from(chunk))
	}

	/** Marks a sidecar terminal admitted so failure cleanup cannot append another. */
	record(): void {
		this.#recorded = true
	}

	/** Adds a response chunk's bytes to the tally and refuses a tally beyond the allowance.
	 * @param length - The chunk's byte length.
	 * @param limit - The response byte allowance.
	 * @throws StudyError - Thrown with code `CAPACITY` and the request's role when the tally exceeds the allowance.
	 */
	count(length: number, limit: number): void {
		this.#bytes += length
		if (this.#bytes <= limit) return
		const message = 'Ollama wire byte allowance exceeded'
		throw new StudyError('CAPACITY', message, {
			cause: 'capacity',
			message,
			role: this.request.role,
			stop: { layer: 'scope', id: 'Wire bytes', max: limit, consumed: this.#bytes },
		})
	}

	/** Appends a chunk to the retained text through the strict decoder.
	 * @param chunk - The next response bytes.
	 * @throws TypeError - Thrown when the bytes are not valid UTF-8.
	 */
	decode(chunk: Uint8Array): void {
		this.#text += this.decoder.decode(chunk, { stream: true })
	}

	/** Appends what the strict decoder still holds after the last chunk.
	 * @throws TypeError - Thrown when the bytes ended inside a UTF-8 sequence.
	 */
	flush(): void {
		this.#text += this.decoder.decode()
	}

	/** Takes the complete lines of the retained text and keeps the unfinished tail.
	 * @param final - If `true`, the whole text is consumed and nothing is kept; if `false`, the last line is kept as an unfinished tail.
	 * @returns The lines in arrival order.
	 */
	take(final: boolean): readonly string[] {
		const lines = this.#text.split(/\r\n|\n/)
		this.#text = final ? '' : (lines.at(-1) ?? '')
		return final ? lines : lines.slice(0, -1)
	}

	/** Retains what a row read as its terminal and its daemon telemetry.
	 * @param terminal - The terminal the row validated as, or undefined when the row is not terminal.
	 * @param telemetry - The daemon telemetry of that row, or undefined when it is not observed.
	 */
	observe(terminal: StudyOllamaTerminal | undefined, telemetry: OllamaMetrics | undefined): void {
		this.#terminal = terminal
		this.#telemetry = telemetry
	}

	/** Marks the request accounted, finished or failed. */
	settle(): void {
		this.deadline?.clear()
		this.#settled = true
	}
}
