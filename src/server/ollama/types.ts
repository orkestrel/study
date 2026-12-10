import type {
	StudyContext,
	StudyLatchInterface,
	StudyRole,
	StudyTicketInterface,
	StudyAgentDispatch,
} from '@src/core'
import type { JSONValue } from '@orkestrel/contract'
import type { TimeoutInterface } from '@orkestrel/timeout'
import type { OllamaMetrics, OllamaOptions, extractMetrics } from '@orkestrel/ollama'
import type {
	StudyExchangeHistory,
	StudyExchangeIdentity,
	StudyExchangePath,
	StudyExchangeReply,
	StudyExchangeSinkInterface,
} from '../stores/types.js'

/**
 * Names the model roles an Ollama study transport dispatches under a declared policy.
 * @remarks
 * Inventory and metadata reads use the `metadata` role and need no policy.
 */
export type StudyOllamaRole = Extract<StudyRole, 'agent' | 'judge' | 'triage'>

/**
 * Declares one model role's exact wire policy.
 * @remarks
 * `model` names the served model the role dispatches to; the inventory must pin it. `options`
 * mirrors the Ollama `options` object the role must send exactly, and its `num_predict` member
 * is the role's output allowance. `think`: if `true`, a chat request may enable `think`; if
 * `false`, it must send `think: false`. `strict`: if `true`, a chat request must carry the Ollama
 * `truncate` and `shift` fields as `false`; if `false`, neither field is read. `length`: if
 * `true`, a `length` finish is the declared completion and generation may reach its allowance;
 * if `false`, either is a capacity refusal. The `judge` role dispatches the raw generate wire,
 * which carries no strict fields.
 */
export interface StudyOllamaPolicy {
	readonly model: string
	readonly options: Readonly<Record<string, number>>
	readonly think: boolean
	readonly strict: boolean
	readonly length: boolean
}

/** Declares the pinned System One model and the total token reservation for each request. */
export interface StudySystemOnePolicy {
	readonly model: string
	readonly tokens: number
}

/** Holds the structural envelope of an Ollama Responses wire format payload prior to answer inspection (wire `input_tokens` and `output_tokens` preserve the upstream JSON snake_case field names). */
export interface StudySystemOneResponse {
	readonly model?: string
	readonly answers: Readonly<Record<string, unknown>>
	readonly usage?: {
		readonly input_tokens?: number | null
		readonly output_tokens?: number | null
	}
}

/**
 * Holds the Ollama provider options one role's declared policy determines.
 * @remarks
 * `truncate` and `shift` are present, and `false`, only when the policy is strict; the policy's
 * `length` allowance is transport-only and projects nothing.
 */
export type StudyOllamaOptions = Pick<
	OllamaOptions,
	'model' | 'think' | 'options' | 'truncate' | 'shift'
>

/** Pins one served model identity the inventory verifies. */
export interface StudyOllamaModel {
	readonly name: string
	readonly digest: string
}

/**
 * Sends one validated, admitted request under its Study role and returns the native response.
 * @remarks
 * Study owns response validation, cancellation, accounting, and the failure latch. The collaborator
 * receives the validated URL, encoded body, headers, bounded signal, and redirect policy;
 * it never settles a Study ticket.
 * @param role - The validated transport role, independent of the model name
 * @param input - The validated request URL
 * @param init - The owned request settings with the bounded signal and `redirect: 'error'`
 * @returns The native response Study reads and accounts
 */
export type StudyOllamaFetchFunction = (
	role: StudyRole,
	input: string | URL,
	init: RequestInit,
) => Promise<Response>

/**
 * Reads the Ollama metrics of a terminal row, which the selected Ollama runtime's `extractMetrics` export does.
 * @param record - The terminal row
 * @returns The metrics the row reports, or undefined when it reports none
 */
export type StudyOllamaExtractFunction = typeof extractMetrics

/** Bounds metadata calls, encoded bytes, and elapsed milliseconds outside model quotas.
 * @remarks
 * Each allowance is positive and finite; calls and bytes are safe integers. This budget covers
 * both verification passes across a trial and has no model-meter parent. The enclosing wall
 * deadline and sidecar custody budget still apply. No default is inferred from model limits.
 */
export interface StudyOllamaMetadata {
	readonly calls: number
	readonly bytes: number
	readonly duration: number
}

/** Names the ordered verification, model work, and daemon maintenance stages. */
export type StudyOllamaStage = 'preflight' | 'execution' | 'postflight' | 'maintenance'

/** Names the Ollama paths a model step dispatches to: chat for agent, generate for judge, and System One for triage. */
export type StudyOllamaPath = Extract<
	StudyExchangePath,
	'/api/chat' | '/api/generate' | '/v1/systemone'
>

/** Declares an ordered model request's goal, responsibility, route, and wire policy.
 * @remarks
 * Ordinal is a positive, contiguous, one-based position among declared model steps in a trial.
 * Metadata and maintenance have their own sidecar ordinals and consume no model-step position.
 * Path is /api/chat for agent, /api/generate for judge, and /v1/systemone for triage.
 * Triage declares a System One policy; the other model roles declare a generation policy.
 * Goal must be a declared member of the trial. Policy is checked before body collection and again before sending.
 */
export interface StudyOllamaStepIdentity {
	readonly ordinal: number
	readonly goal: string
	readonly role: StudyOllamaRole
	readonly path: StudyOllamaPath
	readonly policy: StudyOllamaPolicy | StudySystemOnePolicy
}

/** Declares an exact UTF-8 request body and its SHA-256 input receipt.
 * @remarks
 * Body is compared byte for byte, never as parsed JSON or by length alone. Input is a SHA-256
 * receipt of the encoded body, verified before execution rather than trusted in place of bytes.
 * Encoded length is derived from body, so an independent bytes declaration is forbidden.
 */
export interface StudyOllamaExactStep extends StudyOllamaStepIdentity {
	readonly admission: 'exact'
	readonly body: string
	readonly input: string
	readonly bytes?: never
}

/** Declares a captured request's positive safe byte length without predicting its content.
 * @remarks
 * Body and input are forbidden own members, including explicit undefined at runtime. Capture
 * proves declared identity, policy, and encoded length; it makes no content-fidelity claim.
 */
export interface StudyOllamaCaptureStep extends StudyOllamaStepIdentity {
	readonly admission: 'capture'
	readonly bytes: number
	readonly body?: never
	readonly input?: never
}

/** Separates exact request admission from length-declared capture admission. */
export type StudyOllamaStep = StudyOllamaExactStep | StudyOllamaCaptureStep

/** Selects a sealed recording and an explicit replay prefix for every scheduled trial.
 * @remarks
 * Result names a sealed result directory. Prefix maps each trial id to its positive safe count
 * of complete HTTP exchanges, including metadata and maintenance; each prefix ends at an
 * exchange boundary. Offline true requires the complete recorded population and forbids daemon
 * startup or a live sender. Offline false permits live continuation only after that prefix.
 * A changed request inside the prefix always refuses. Replay uses the executing profile's
 * bounds, never the recorded execution's elapsed-time allowance.
 */
export interface StudyOllamaReplaySelection {
	readonly result: string
	readonly prefix: Readonly<Record<string, number>>
	readonly offline: boolean
}

/** Names the roles a keyed replay can serve. */
export type StudyOllamaKeyedRole = Extract<StudyRole, 'agent' | 'judge' | 'triage' | 'metadata'>

/**
 * Selects a sealed recording and the roles a keyed replay serves from it.
 * @remarks
 * A listed role's request whose path, method, and body bytes equal a recorded attempt of that role is
 * served from that attempt's response, the first recorded when a request repeats. Offline true refuses
 * every other request before send and forbids daemon startup; offline false sends it live and cannot
 * list `metadata`, because serving recorded inventory would verify the recording, not the daemon.
 */
export interface StudyOllamaKeyedSelection {
	readonly result: string
	readonly roles: readonly StudyOllamaKeyedRole[]
	readonly offline: boolean
}

/**
 * Configures a keyed replay over verified histories.
 * @remarks
 * `histories` must come from the strict sealed sidecar reader; the constructor checks each again.
 * `url` pins the executing origin. Without `fetch`, a request the histories cannot answer refuses.
 */
export interface StudyOllamaKeyedReplayOptions {
	readonly histories: readonly StudyExchangeHistory[]
	readonly roles: readonly StudyRole[]
	readonly url: string
	readonly signal: AbortSignal
	readonly fetch?: StudyOllamaFetchFunction
}

/** Configures exact recorded replies and optional live continuation after a declared prefix.
 * @remarks
 * History must come from the strict sealed sidecar reader and be checked completely before
 * construction, including declarations, byte digests, order, evidence joins, and completion.
 * Url pins the executing origin. Prefix counts complete HTTP exchanges, not JSONL rows. Limit
 * bounds replay work independently of recorded timing. Without fetch, the prefix must consume
 * the entire history and all later requests refuse; no native sender or daemon is created.
 * With fetch, only requests after the prefix are forwarded. A prefix mismatch never forwards.
 */
export interface StudyOllamaReplayOptions {
	readonly history: StudyExchangeHistory
	readonly url: string
	readonly prefix: number
	readonly limit: StudyOllamaMetadata
	readonly signal: AbortSignal
	readonly fetch?: StudyOllamaFetchFunction
}

/** Holds the executing request compared with the recorded cursor. */
export interface StudyOllamaReplayRequest {
	readonly ordinal: number
	readonly path: string
	readonly method: string
	readonly role: StudyRole
	readonly body: Uint8Array
}

/** Answers an exact recorded prefix through the role-aware transport collaborator. */
export interface StudyOllamaReplayInterface {
	/** Supplies native responses over retained bytes without settling a Study ticket. */
	readonly fetch: StudyOllamaFetchFunction
	/** Reports whether this replay answered a response its `fetch` returned from the recording.
	 * @param response - A response the transport received.
	 * @returns True if this replay served the response from the recording; false otherwise.
	 */
	served(response: Response): boolean
	/** Refuses a latched mismatch, an unread response, or an incompletely consumed prefix.
	 * @returns Nothing after the complete declared prefix has been consumed.
	 */
	check(): void
	/** Closes admission and cancels or drains owned response readers.
	 * @returns Completion after all replay resources are released.
	 */
	close(): Promise<void>
}

/** Holds the context a transport reserves for a request and the safety margin it keeps. */
export interface StudyOllamaRoom {
	readonly context: number
	readonly safety: number
}

/** Bounds each transport request's duration in milliseconds and its encoded bytes. */
export interface StudyOllamaAllowance {
	readonly duration: number
	readonly bytes: number
}

/** Pins the served model identities, keyed by the label their inventory evidence carries. */
export type StudyOllamaInventory = Readonly<Record<string, StudyOllamaModel>>

/** Declares the wire policy of each model role a consumer dispatches; an absent role is refused. */
export interface StudyOllamaRolePolicy {
	readonly agent?: StudyOllamaPolicy
	readonly judge?: StudyOllamaPolicy
	readonly triage?: StudySystemOnePolicy
	/** Forbids a model-generation policy for daemon maintenance. */
	readonly maintenance?: never
}

/**
 * Holds what a transport reads to admit a request: its origin, its pinned models, and its role policies.
 * @remarks
 * `url` is the admitted daemon origin, `models` the pinned inventory, and `roles` the declared
 * policy of each role.
 */
export interface StudyOllamaAdmission {
	readonly url: string
	readonly models: StudyOllamaInventory
	readonly roles: StudyOllamaRolePolicy
}

/**
 * Holds the Ollama study transport's immutable configuration.
 * @remarks
 * `url` is the admitted daemon origin. `room` supplies the context the transport reserves and the
 * safety margin it keeps. `limit` bounds each request's duration and encoded bytes. `models` pins
 * the served identities, keyed by the label their inventory evidence carries. `roles` declares the
 * wire policy of every model role the consumer dispatches; an undeclared role is refused.
 * `signal` cancels all work. `observe`: if `true`, existing evidence rows gain passive timing and
 * correlation fields; if `false`, passive fields are absent. Recording always retains exchange
 * ordinals and raw bytes independently of observation. `extract` reads the daemon telemetry, the Ollama metrics of a terminal row; the selected Ollama runtime supplies the extractor and the transport imports none.
 * `fetch` optionally sends the validated request under its role. Default: native fetch. Study keeps
 * response validation and accounting; the collaborator returns a native response and settles no ticket.
 * `replay` sends through a replay instead, which also tells the transport which replies a recording
 * served; it is exclusive with `fetch`.
 */
export interface StudyOllamaTransportOptions extends StudyOllamaAdmission {
	readonly room: StudyOllamaRoom
	readonly limit: StudyOllamaAllowance
	readonly signal: AbortSignal
	readonly observe: boolean
	readonly extract: StudyOllamaExtractFunction
	readonly fetch?: StudyOllamaFetchFunction | undefined
	readonly replay?: StudyOllamaReplayInterface | undefined
	/** Bounds both metadata passes independently of every model quota. */
	readonly metadata: StudyOllamaMetadata
	/** Supplies the parent-composed declaration and retains exact bytes independently of observation. */
	readonly exchanges?: StudyExchangeSinkInterface
}

/**
 * Holds one outbound request's facts as owned at admission.
 * @remarks
 * `url` is the caller's URL spelling and `init` carries a copy of the caller's accepted settings
 * with owned headers; the caller's `signal` keeps its live identity. `dispatch` is a copy of the
 * caller's canonical dispatch. Later caller mutation changes none of them.
 */
export interface StudyOllamaSnapshot {
	readonly url: string
	readonly init: RequestInit | undefined
	readonly dispatch: StudyAgentDispatch | undefined
}

/** Holds one active goal's accounting and attribution. */
export interface StudyOllamaActivity {
	readonly goal: string
	readonly context: StudyContext
	/** Holds the public view retained with the goal's first observed dispatch; undefined omits that view and observed request bodies independently of exchange recording. */
	readonly checkpoint: JSONValue | undefined
}

/** Holds validated wire dispatch facts without retaining payload text. */
export interface StudyOllamaRequest {
	/** Holds the System One total token reservation; generation uses the declared context room. */
	readonly tokens?: number
	readonly role: StudyRole
	readonly path: string
	readonly model: string | undefined
	readonly output: number
	readonly bytes: number
	readonly options: Readonly<Record<string, number>>
	/** Reports whether the request's native `truncate` and `shift` fields were verified false. */
	readonly strict: boolean
	/** Reports whether the declared policy admits a `length` finish. */
	readonly length: boolean
}

/** Holds a validated terminal's finish reason and actual usage, unknown when unreported. */
export interface StudyOllamaTerminal {
	readonly prompt: number | undefined
	readonly completion: number | undefined
	readonly reason: string | undefined
}

/**
 * Decodes a response's bytes as text, chunk by chunk, which the host's global `TextDecoder` does.
 * @remarks
 * The interface holds the one `decode` signature an exchange calls, so the global `TextDecoder`
 * fits it under the Node and the DOM library declarations alike.
 */
export interface StudyOllamaDecoderInterface {
	/** Decodes one chunk, or with no argument the bytes it still holds.
	 * @param input - The next chunk; absent ends the stream.
	 * @param options - `stream`: if `true`, holds an incomplete sequence for the next chunk; if `false`, ends the stream.
	 * @returns The text decoded so far.
	 */
	decode(input?: Uint8Array, options?: { readonly stream?: boolean }): string
}

/** Holds the facts of one dispatched request and its open response, which an exchange binds. */
export interface StudyOllamaExchangeOptions {
	/** Holds the recording deadline armed immediately before send, released at settlement. */
	readonly deadline?: TimeoutInterface | undefined
	/** Holds the admission registry key until this exchange settles. */
	readonly slot: symbol
	/** Holds the sidecar identity when recording is declared. */
	readonly identity: StudyExchangeIdentity | undefined
	/** Holds bounded reply headers in native iteration order. */
	readonly headers: ReadonlyArray<readonly [string, string]>
	/** Holds the combined request and response byte ceiling admitted for this exchange. */
	readonly ceiling: number
	readonly activity: StudyOllamaActivity
	readonly request: StudyOllamaRequest
	readonly ticket: StudyTicketInterface
	readonly signal: AbortSignal
	readonly reader: ReadableStreamDefaultReader<Uint8Array>
	readonly decoder: StudyOllamaDecoderInterface
	/** Holds the HTTP status the daemon answered with. */
	readonly status: number
	readonly started: number
	/** Holds the trial-local request id. */
	readonly id: number
	/** Holds the monotonic millisecond reading taken immediately before native fetch. */
	readonly sent: number
	/** Holds the canonical dispatch this wire request was made for, when the caller measured one. */
	readonly dispatch: StudyAgentDispatch | undefined
	/** Holds the encoded request bytes plus every response byte counted so far. */
	readonly bytes: number
	/** Reports whether a keyed replay served the response from a recording. */
	readonly served: boolean
}

/** Tracks one owned HTTP response through its counted bytes, decoded rows, terminal and settlement. */
export interface StudyOllamaExchangeInterface {
	/** Holds the recording deadline armed immediately before send, released at settlement. */
	readonly deadline: TimeoutInterface | undefined
	/** Holds the admission registry key until this exchange settles. */
	readonly slot: symbol
	/** Holds the sidecar identity when recording is declared. */
	readonly identity: StudyExchangeIdentity | undefined
	/** Holds bounded reply headers in native iteration order. */
	readonly headers: ReadonlyArray<readonly [string, string]>
	/** Holds the combined request and response byte ceiling admitted for this exchange. */
	readonly ceiling: number
	/** Holds the goal's accounting boundary the request was dispatched under. */
	readonly activity: StudyOllamaActivity
	/** Holds the dispatched request's validated facts. */
	readonly request: StudyOllamaRequest
	/** Holds the admission ticket the request holds until settlement. */
	readonly ticket: StudyTicketInterface
	/** Holds the signal that cancels the native response. */
	readonly signal: AbortSignal
	/** Holds the native response reader. */
	readonly reader: ReadableStreamDefaultReader<Uint8Array>
	/** Holds the strict decoder the response text passes through. */
	readonly decoder: StudyOllamaDecoderInterface
	/** Holds the HTTP status the daemon answered with. */
	readonly status: number
	/** Holds the monotonic millisecond reading taken when the exchange started. */
	readonly started: number
	/** Holds the trial-local request id. */
	readonly id: number
	/** Holds the monotonic millisecond reading taken immediately before native fetch. */
	readonly sent: number
	/** Holds the canonical dispatch this wire request was made for, when the caller measured one. */
	readonly dispatch: StudyAgentDispatch | undefined
	/** Reports whether a keyed replay served the response from a recording. */
	readonly served: boolean
	/** Holds the encoded request bytes plus every response byte counted so far. */
	readonly bytes: number
	/** Holds the decoded response text not yet consumed as complete rows. */
	readonly text: string
	/** Holds the validated terminal row after observation. */
	readonly terminal: StudyOllamaTerminal | undefined
	/** Holds the daemon telemetry, the Ollama metrics of the terminal row, after observation. */
	readonly telemetry: OllamaMetrics | undefined
	/** Reports whether the request was accounted, finished or failed. */
	readonly settled: boolean
	/** Reports whether a sidecar terminal has already been admitted. */
	readonly recorded: boolean
	/** Reports whether the consumer aborted the response; native accounting continues independently. */
	readonly aborted: boolean
	/** Holds the exact bounded bytes and native chunk lengths observed so far. */
	readonly reply: StudyExchangeReply
	/** Marks the response aborted by its consumer for the finalizer; known EOF accounting continues.
	 * @param reason - The normalized consumer reason; the first abort keeps its identity.
	 */
	abort(reason: unknown): void
	/** Refuses further response work after the consumer aborted. */
	check(): void
	/** Retains one bounded chunk before decoding changes its representation.
	 * @param chunk - The native response bytes already counted under the ceiling.
	 */
	retain(chunk: Uint8Array): void
	/** Marks a sidecar terminal admitted so failure cleanup cannot append another. */
	record(): void
	/** Adds a response chunk's bytes to the tally and refuses a tally beyond the allowance.
	 * @param length - The chunk's byte length.
	 * @param limit - The response byte allowance.
	 */
	count(length: number, limit: number): void
	/** Appends a chunk to the retained text through the strict decoder.
	 * @param chunk - The next response bytes.
	 */
	decode(chunk: Uint8Array): void
	/** Appends what the strict decoder still holds after the last chunk. */
	flush(): void
	/** Takes the complete lines of the retained text and keeps the unfinished tail.
	 * @param final - If `true`, the whole text is consumed and nothing is kept; if `false`, the last line is kept as an unfinished tail.
	 * @returns The lines in arrival order.
	 */
	take(final: boolean): readonly string[]
	/** Retains what a row read as its terminal and its daemon telemetry.
	 * @param terminal - The terminal the row validated as, or undefined when the row is not terminal.
	 * @param telemetry - The daemon telemetry of that row, or undefined when it is not observed.
	 */
	observe(terminal: StudyOllamaTerminal | undefined, telemetry: OllamaMetrics | undefined): void
	/** Marks the request accounted, finished or failed. */
	settle(): void
}

/** Holds one goal's accounting boundary and whether its checkpoint has joined a dispatch row. */
export interface StudyOllamaGoalInterface {
	/** Reports the goal's accounting boundary. */
	readonly activity: StudyOllamaActivity
	/** Hands out the goal's checkpoint for its first observed dispatch.
	 * @returns The checkpoint the first time it is asked for; undefined afterwards and whenever the goal has none.
	 */
	attach(): JSONValue | undefined
}

/** Dispatches admitted study model requests to a pinned Ollama daemon with custody evidence. */
export interface StudyOllamaTransportInterface extends StudyLatchInterface {
	/** Binds subsequent wire requests to one live goal until `clear` or `close` ends it.
	 * @param activity - The goal's accounting boundary.
	 */
	prepare(activity: StudyOllamaActivity): void
	/** Ends the bound goal so another goal can be prepared; a request already admitted keeps its own goal. */
	clear(): void
	/** Checks every pinned serving identity through admitted inventory and metadata requests.
	 * @returns Completion after inventory validation and support evidence.
	 */
	verify(): Promise<void>
	/** Dispatches exactly one admitted request with bounded streaming reads.
	 * @param role - The accountable responsibility.
	 * @param input - The exact configured URL.
	 * @param init - The native fetch settings.
	 * @param original - The immutable canonical dispatch the caller measured for this request.
	 * @returns A validated streaming response.
	 */
	fetch(
		role: StudyRole,
		input: string | URL | Request,
		init?: RequestInit,
		original?: StudyAgentDispatch,
	): Promise<Response>
	/** Cancels every outstanding native reader and permanently closes the transport.
	 * @returns Shared completion after response finalization and native cancellation.
	 */
	close(): Promise<void>
}
