import type {
	StudyAttempt,
	StudyIdentity,
	StudyProfile,
	StudyRubric,
	StudyTicketInterface,
	StudyTrial,
	StudyUsage,
	StudyFailure,
	StudyAdmissionInterface,
	StudyArtifactIdentity,
	StudyContext,
	StudyControl,
	StudySessionInterface,
} from '@src/core'
import type { JSONValue } from '@orkestrel/contract'
import type { ChildProcess } from 'node:child_process'
import type {
	StudyAdapterInterface,
	StudyArtifactModule,
	StudyValidation,
	StudyProgressTarget,
} from '../adapters/types.js'
import type { StudyClosure } from '../commands/types.js'
import type { StudyExchangeDestination, StudySealedCustody } from '../stores/types.js'
import type { StudyOllamaKeyedSelection, StudyOllamaReplaySelection } from '../ollama/types.js'
import type { StudyAgentTraceObserver } from '../agents/types.js'

/** Holds a bounded adapter-only native operation. */
export interface StudyTaskOptions {
	readonly entry: string
	readonly root: string
	readonly adapter: string
	readonly roots: readonly string[]
	readonly duration?: number
	/** Binds fresh adapter validation to the already verified relocated selection. */
	readonly closure?: StudyClosure
}

/** Names a verified sealed result and its rubric, so a grading child reads and verifies the result's evidence itself.
 * @remarks
 * The child reads each scheduled trial's `evidence.jsonl` under `directory` within the manifest's
 * trial byte bound, and refuses with `CUSTODY` a file whose digest differs from its `seal` entry.
 * It then resolves the manifest's `host.entry` keys against its working root and refuses with
 * `CONFIG` when an agent, subject, or provider bundle identity differs from the manifest's; it
 * compares no instrument, so another Study executable or adapter grades.
 */
export interface StudyGradeInput extends StudySealedCustody {
	readonly attempts: readonly StudyAttempt[]
	readonly rubric: StudyRubric
}

/** Holds the progress targets an adapter child reads, each one listed goal's complete evidence rows. */
export interface StudyTaskTargets {
	readonly targets: readonly StudyProgressTarget[]
}

/** Requests an adapter child's validation of a study's declarations. */
export interface StudyTaskValidate {
	readonly operation: 'validate'
	readonly input: StudyValidation
}

/** Requests an adapter child's grading of a verified sealed result. */
export interface StudyTaskGrade {
	readonly operation: 'grade'
	readonly input: StudyGradeInput
}

/** Requests an adapter child's progress projection of listed goals. */
export interface StudyTaskProgress {
	readonly operation: 'progress'
	readonly input: StudyTaskTargets
}

/** Carries declarations, a sealed result's custody, or progress evidence to an adapter child. */
export type StudyTaskRequest = StudyTaskValidate | StudyTaskGrade | StudyTaskProgress

/** Returns adapter output with the exact active instrumentation digest. */
export interface StudyTaskResult {
	readonly instrument: string
	readonly value: JSONValue
}

/** Holds the trusted instrument and caller-selected built artifact locations. */
export interface StudyArtifactLoaderOptions {
	readonly entry: string
	readonly root: string
	readonly profile: StudyProfile
	readonly adapter: string
	/** Selects relocated captured bytes and their checked identity instead of original paths. */
	readonly closure?: StudyClosure
}

/** Holds the parent-owned fresh trial process configuration. */
export interface StudyProcessOptions extends StudyArtifactLoaderOptions {
	readonly identity: StudyIdentity
	readonly driver: string
	readonly directory: string
	/** Names parent-reserved sidecars by scheduled trial; no recorded bodies cross IPC. */
	readonly exchanges?: Readonly<Record<string, StudyExchangeDestination>>
	/** Carries sealed source selection; each fresh worker rechecks its own trial's file. */
	readonly replay?: StudyOllamaReplaySelection
	/** Carries a keyed recording's selection; each fresh worker reverifies the sealed source. */
	readonly keyed?: StudyOllamaKeyedSelection
}

/** Prepares one trial's external resources before its worker starts.
 * @remarks
 * The execution owns daemon start and stop. This callback performs the declared pre-trial
 * unload and closes any maintenance prefix before returning its retained file identity.
 * A returned destination must preserve the supplied path and record allowance. The driver
 * awaits it before constructing the session and never serializes this callback over IPC.
 * Offline replay supplies no callback and starts no external resource.
 * @param trial - The exact scheduled trial about to open.
 * @param signal - The enclosing execution cancellation.
 * @param exchanges - The parent-reserved sidecar destination, when recording is declared.
 * @returns The same destination with verified maintenance-prefix identity, or undefined without recording.
 */
export type StudyTrialPreparationFunction = (
	trial: StudyTrial,
	signal: AbortSignal,
	exchanges: StudyExchangeDestination | undefined,
) => Promise<StudyExchangeDestination | undefined>

/** Supplies parent-only trial preparation separately from serializable worker options. */
export interface StudyProcessDriverOptions extends StudyProcessOptions {
	readonly prepare?: StudyTrialPreparationFunction
	/** Receives lightweight trace milestones forwarded from each worker over IPC. */
	readonly observer?: StudyAgentTraceObserver
}

/** Names the bounded transport's domain operations. */
export type StudyOperation = 'open' | 'goal' | 'close' | 'admit' | 'finish' | 'fail' | 'evidence'

/** Names a frame's operation: a domain request, or the reply, error, cancellation, or progress notification. */
export type StudyFrameOperation = StudyOperation | 'reply' | 'error' | 'abort' | 'progress'

/** Names the two operations that settle an admitted ticket. */
export type StudySettleOperation = Extract<StudyOperation, 'finish' | 'fail'>

/** Holds a correlated JSON request, reply, cancellation, or progress notification. */
export interface StudyFrame {
	readonly id: number
	readonly operation: StudyFrameOperation
	readonly value: JSONValue
}

/** Receives the value of a cancellation frame the peer sent. */
export type StudyAbortHandler = (value: JSONValue) => void

/** Receives the value of a lightweight progress notification the peer sent. */
export type StudyProgressHandler = (value: JSONValue) => void

/** Receives the value a peer's reply carries to an outstanding request. */
export type StudyReplyHandler = (value: JSONValue) => void

/** Receives the error that ends an outstanding request. */
export type StudyRejectHandler = (error: unknown) => void

/** Records one transported ticket's settlement with its parent. */
export type StudySettleHandler = (
	operation: StudySettleOperation,
	value: StudyUsage | StudyFailure,
) => void

/** Handles validated transport requests at their owning domain boundary. */
export type StudyMessageHandler = (
	operation: StudyOperation,
	value: JSONValue,
) => Promise<JSONValue>

/** Holds one native IPC endpoint and its domain handlers. */
export interface StudyChannelOptions {
	readonly endpoint: ChildProcess | NodeJS.Process
	readonly handle: StudyMessageHandler
	readonly abort: StudyAbortHandler
	readonly progress?: StudyProgressHandler
}

/** Holds an outstanding bounded IPC response. */
export interface StudyResponse {
	readonly resolve: StudyReplyHandler
	readonly reject: StudyRejectHandler
}

/** Holds one fresh child trial's launch parameters and cancellation. */
export interface StudyProcessSessionOptions extends StudyProcessOptions {
	readonly trial: StudyTrial
	readonly signal: AbortSignal
	/** Carries the checkpoint row value the worker hands its driver at opening; absent opens fresh state. */
	readonly seed?: JSONValue
	/** Receives lightweight trace milestones forwarded from this trial's worker over IPC. */
	readonly observer?: StudyAgentTraceObserver
}

/** Holds an authoritative parent ticket and its transport listener lifetime. */
export interface StudyParentTicket {
	readonly ticket: StudyTicketInterface
	readonly listeners: AbortController
}

/** Holds the worker meter's parent-authorized transport and failure latch. */
export interface StudyRemoteMeterOptions {
	readonly channel: StudyChannelInterface
	readonly control: StudyControl
}

/** Owns transported admission, parent cancellation, and settlement drainage. */
export interface StudyRemoteMeterInterface extends StudyAdmissionInterface {
	/** Propagates the parent's ticket cancellation without changing its cause.
	 * @param id - The parent-issued ticket identity.
	 * @param failure - The authoritative parent attribution.
	 * @returns Nothing after cancellation propagation.
	 */
	abort(id: number, failure: StudyFailure): void
	/** Closes admission and requires every ticket and acknowledgment to finish.
	 * @returns A promise that resolves after acknowledged settlements drain.
	 */
	close(): Promise<void>
}

/** Holds one transported ticket's identity and settlement owner. */
export interface StudyRemoteTicketOptions {
	readonly id: number
	readonly signal: AbortSignal
	readonly settle: StudySettleHandler
}

/** Binds consumer instrumentation separately from selected executable identities. */
export interface StudyArtifactLoaderInterface {
	/** Inventories bytes without importing selected code.
	 * @returns Bound executable and instrumentation identities.
	 */
	inspect(): Promise<StudyArtifactIdentity>
	/** Loads the adapter from the trial inventory.
	 * @returns The complete consumer adapter.
	 */
	adapter(): Promise<StudyAdapterInterface>
	/** Loads admitted built namespaces inside the trial child.
	 * @returns The agent, subject and optional provider; a shared entry loads once and keeps each role.
	 */
	load(): Promise<StudyArtifactModule>
	/** Refuses instrument and inventory drift after inspection. */
	verify(): void
}

/** Correlates bounded IPC work and rejects every outstanding request on transport failure. */
export interface StudyChannelInterface {
	/** Reports the channel's lifecycle cancellation. */
	readonly signal: AbortSignal
	/** Sends one correlated domain request.
	 * @param operation - The domain operation expected by the peer.
	 * @param value - Public JSON payload.
	 * @returns The peer's acknowledged result.
	 */
	request(operation: StudyOperation, value: JSONValue): Promise<JSONValue>
	/** Forwards cancellation without closing the cleanup transport.
	 * @param value - Validated goal, trial or ticket cancellation attribution.
	 */
	abort(value: JSONValue): void
	/** Sends a bounded lightweight progress notification without blocking or consuming request quota.
	 * @param value - Bounded milestone payload without prompt or response text.
	 */
	progress(value: JSONValue): void
	/** Removes endpoint handlers and rejects all unresolved calls.
	 * @param error - The first transport or owning lifecycle failure.
	 */
	close(error?: unknown): void
}

/** Holds one goal's parent context and the worker admission sequence it issues while the goal runs. */
export interface StudyProcessGoalInterface {
	/** Reports the parent meter and evidence sink the goal runs under. */
	readonly context: StudyContext
	/** Issues the identifier of the next worker admission when the worker asked for exactly that one.
	 * @param requested - The identifier the worker supplied.
	 * @returns The issued identifier, or undefined when the requested one is not the next in sequence.
	 */
	issue(requested: unknown): number | undefined
}

/** Bounds adapter evaluation by an independent native parent timer. */
export interface StudyTaskInterface {
	/** Executes one validation or grading operation in a fresh child.
	 * @param request - Declarations, a sealed result's custody, or progress evidence, never a trial payload.
	 * @param signal - Caller cancellation.
	 * @returns Verified adapter output and active instrumentation identity.
	 */
	execute(request: StudyTaskRequest, signal: AbortSignal): Promise<StudyTaskResult>
}

/**
 * Supplies one adapter child's owned route, validated deadline, and caller cancellation.
 * @remarks
 * The members of `StudyTaskOptions` are the owning task's snapshotted entry, root, and selection.
 * `duration` is the validated deadline in milliseconds, and `signal` is the caller's cancellation.
 */
export interface StudyTaskChildOptions extends StudyTaskOptions {
	readonly duration: number
	readonly signal: AbortSignal
}

/** Supervises one forked adapter child until it closes with one verified response. */
export interface StudyTaskChildInterface {
	/** Forks the adapter child, sends one request frame and settles with its single verified response.
	 * @param input - The validated request frame.
	 * @returns The verified adapter output and instrumentation identity.
	 */
	execute(input: Readonly<Record<string, unknown>>): Promise<StudyTaskResult>
}

/** Evaluates only admitted instrumentation in a disposable native child. */
export interface StudyTaskWorkerInterface {
	/** Processes exactly one inherited request and returns a bounded response. */
	execute(): Promise<void>
}

/** Executes one verified trial behind parent-authorized admission and custody. */
export interface StudyWorkerInterface {
	/** Serves the inherited IPC channel until its parent disconnects.
	 * @returns Completion after channel and acquired session cleanup.
	 */
	execute(): Promise<void>
}

/** Supervises one forked worker child across readiness verification, trial execution, and teardown. */
export interface StudyProcessSessionInterface extends StudySessionInterface {
	/** Starts the child and verifies its artifact-bound readiness. */
	start(): Promise<void>
}
