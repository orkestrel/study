import type {
	StudyContext,
	StudyRole,
	StudyAgentRuntime,
	StudyAgentDispatch,
	StudyAgentMeasurement,
	StudyEvidence,
	StudySinkInterface,
} from '@src/core'
import type { JSONValue } from '@orkestrel/contract'
import type {
	Message,
	ProviderDelta,
	ProviderInterface,
	ProviderRequest,
	ProviderResult,
} from '@orkestrel/agent'
import type { ToolCall } from '@orkestrel/tool'

/** Names the model responsibility whose requests the trace measures. */
export type StudyAgentRole = Extract<StudyRole, 'agent'>

/**
 * Names where a measurement was taken.
 * @remarks
 * `admission` is a window or room check before a request is admitted; `dispatch` is the request
 * the provider sends.
 */
export type StudyAgentStage = 'admission' | 'dispatch'

/**
 * Holds the ordinal and revision one measurement received.
 * @remarks
 * `revision` is null, never omitted, when the request could not be canonically rendered; the
 * retained evidence format distinguishes the two.
 */
export interface StudyAgentStamp {
	readonly ordinal: number
	readonly revision: string | null
}

/** Joins each message of a measured request to its origin, one JSON entry per message in order. */
export type StudyAgentOriginHandler = (messages: readonly Message[]) => JSONValue

/** Names the lightweight trace milestone emitted immediately on record or append. */
export type StudyAgentTraceMilestone =
	| {
			readonly event: 'record'
			readonly goal: string | undefined
			readonly dispatch: number
			readonly estimate: number
			readonly projected: number | undefined
	  }
	| {
			readonly event: 'append'
			readonly goal: string | undefined
			readonly name: string
	  }

/** Receives lightweight trace milestones synchronously without altering flush custody timing. */
export type StudyAgentTraceObserver = (milestone: StudyAgentTraceMilestone) => void

/**
 * Holds the trace's measuring runtime and consumer origin join.
 * @remarks
 * `runtime` measures requests. `observe`: if `true`, the trace retains measurement rows; if
 * `false`, it retains none, while domain rows still follow an active goal. `origins` supplies the
 * consumer's origin annotation for a measured request's messages. `observer` receives lightweight
 * milestones immediately on `record` and `append` without altering `flush` timing.
 */
export interface StudyAgentTraceOptions {
	readonly runtime: StudyAgentRuntime
	readonly observe: boolean
	readonly origins: StudyAgentOriginHandler
	readonly observer?: StudyAgentTraceObserver
}

/**
 * Declares one scripted reply.
 * @remarks
 * `content` and `calls` are the reply the provider returns. `consume` names the prior tool result
 * the reply consumes; undefined consumes none. `abort`: if `true`, the reply aborts the goal's
 * workload; if `false` or undefined, it does not. `tokens` and `bytes` override the admitted
 * token count and byte charge of the reply; undefined keeps the defaults. `truncated`: if `true`,
 * the reply reports that the model ended it at its own token limit, which the Agent reads as a
 * `model` stop; if `false` or undefined, it does not.
 */
export interface StudyAgentResponse {
	readonly content: string
	readonly calls: readonly ToolCall[]
	readonly consume: string | undefined
	readonly abort: boolean | undefined
	readonly tokens: number | undefined
	readonly bytes: number | undefined
	readonly truncated: boolean | undefined
}

/**
 * Holds the scripted provider's fixed byte bound and the model it reports.
 * @remarks
 * `bytes` bounds every served request and response, and is each response's default admitted
 * bytes; the admitted token count defaults to one. `model` names the model the provider reports
 * serving; it must be a non-empty string.
 */
export interface StudyAgentScriptOptions {
	readonly bytes: number
	readonly model: string
}

/** Holds one goal's scripted replies and the resources the provider charges and cancels through. */
export interface StudyAgentPlan {
	readonly responses: readonly StudyAgentResponse[]
	readonly goal: string
	readonly context: StudyContext
	readonly workload: AbortController
}

/** Serves one goal's owned response sequence in declared order. */
export interface StudyAgentScriptGoalInterface {
	/** Reports the goal's owned plan. */
	readonly plan: StudyAgentPlan
	/** Takes the next declared response and advances past it.
	 * @returns The response; undefined after the sequence is exhausted, which it then stays.
	 */
	take(): StudyAgentResponse | undefined
}

/** Holds one goal's retained trace rows. */
export interface StudyAgentTraceGoalInterface {
	/** Reports the goal the rows belong to. */
	readonly goal: string
	/** Reports every row retained so far, as one live view for the goal's whole life. */
	readonly rows: readonly StudyEvidence[]
	/** Retains one row for the goal.
	 * @param event - The evidence event name.
	 * @param value - The JSON evidence value.
	 */
	append(event: string, value: JSONValue): void
}

/** Serves declared inert responses through the actual Agent provider boundary. */
export interface StudyAgentScriptInterface extends ProviderInterface {
	/**
	 * Prepares one goal's declared response sequence and metered operational boundary until `clear` ends the goal.
	 * @param plan - The workload's responses and its operational context
	 * @returns Nothing when the provider is ready
	 */
	prepare(plan: StudyAgentPlan): void
	/**
	 * Ends the prepared goal so another goal can be prepared; a stream already running keeps serving its own goal.
	 * @returns Nothing; a provider with no prepared goal stays unprepared
	 */
	clear(): void
	/**
	 * Consumes the same streaming response into its assembled provider result.
	 * @param messages - The actual Agent conversation
	 * @param signal - The enclosing Agent run signal
	 * @returns The assembled declared response
	 */
	generate(messages: readonly Message[], signal: AbortSignal): Promise<ProviderResult>
	/**
	 * Streams a declared response after authoritative admission and retains actual request bytes.
	 * @param messages - The actual Agent conversation
	 * @param signal - The enclosing Agent run signal
	 * @returns The declared response, optionally consuming an actual prior tool message
	 */
	stream(
		messages: readonly Message[],
		signal: AbortSignal,
	): AsyncGenerator<ProviderDelta, ProviderResult>
}

/** Correlates measured Agent requests and retains their evidence across a trial's goals. */
export interface StudyAgentTraceInterface {
	/** Reports the active goal; undefined between goals. */
	readonly goal: string | undefined
	/** Begins a goal's rows; ordinals, dispatch numbers, and role identities continue from earlier goals.
	 * @param goal - The goal whose rows follow.
	 */
	start(goal: string): void
	/** Retains one domain row for the active goal; a row outside a goal is dropped.
	 * @param event - The evidence event name.
	 * @param value - The JSON evidence value.
	 */
	append(event: string, value: JSONValue): void
	/** Appends the retained rows in order and ends the goal even when custody refuses a row.
	 * @param evidence - The sink that takes custody of each row.
	 * @returns Completion after every row is appended; immediately when no goal is active.
	 */
	flush(evidence: StudySinkInterface): Promise<void>
	/** Retains a dispatching agent request's measurement and records its estimate.
	 * @param measurement - The explicit size measurement.
	 * @param request - The exact pre-encoding request.
	 */
	record(measurement: StudyAgentMeasurement, request: ProviderRequest): void
	/** Takes one synchronous measurement row; the goal's flush appends it.
	 * @param stage - Where the measurement was taken.
	 * @param role - The responsibility whose request was measured.
	 * @param request - The exact pre-encoding request.
	 * @param measurement - The explicit size measurement.
	 * @param dispatch - The dispatch number the request received; undefined for an admission.
	 * @returns The ordinal and revision; undefined when not observing.
	 */
	measure(
		stage: StudyAgentStage,
		role: StudyAgentRole,
		request: ProviderRequest,
		measurement: StudyAgentMeasurement,
		dispatch: number | undefined,
	): StudyAgentStamp | undefined
	/** Numbers a request about to be dispatched and retains it as its role's current dispatch.
	 * @param role - The responsibility dispatching.
	 * @param request - The exact pre-encoding request.
	 * @param measurement - The explicit size measurement.
	 */
	dispatch(role: StudyAgentRole, request: ProviderRequest, measurement: StudyAgentMeasurement): void
	/** Reads the role's current dispatch identity for the wire request that follows it.
	 * @param role - The responsibility dispatching.
	 * @returns The dispatch id and revision; undefined before any observed dispatch of the role.
	 */
	canonical(role: StudyAgentRole): StudyAgentDispatch | undefined
}
