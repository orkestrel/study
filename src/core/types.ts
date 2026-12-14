import type { ContractInterface, JSONValue } from '@orkestrel/contract'

/** Names the evidence a study can establish. */
export type StudyPurpose = 'mechanism' | 'quality' | 'capacity'

/** Names a request's measured responsibility. */
export type StudyRole = 'agent' | 'judge' | 'triage' | 'metadata' | 'maintenance' | 'tool'

/**
 * Names an operational ending separately from task achievement.
 * @remarks
 * `content` means a request completed but its consumer refused the content as unusable. It
 * claims no model or decoder cause and grades no semantic quality.
 */
export type StudyCause = 'capacity' | 'infrastructure' | 'deadline' | 'interrupted' | 'content'

/** Names malformed configuration, evidence, custody and operational failures. */
export type StudyErrorCode = 'CONFIG' | 'EVIDENCE' | 'CUSTODY' | 'CAPACITY' | 'FAULT' | 'DEADLINE'

/** Holds finite allowances in milliseconds, calls, tokens and bytes. */
export interface StudyLimit {
	readonly duration: number
	readonly calls: number
	readonly tokens: number
	readonly bytes: number
}

/** Holds nested execution allowances; each request also has a deadline. */
export interface StudyAllowance {
	readonly request: StudyLimit
	readonly goal: StudyLimit
	readonly trial: StudyLimit
	readonly series: StudyLimit
}

/** Holds a declared goal's public input without its grading truth. */
export interface StudyGoal {
	readonly id: string
	readonly input: JSONValue
}

/** Holds ordered goals sharing state within an isolated trial. */
export interface StudyScenario {
	readonly id: string
	readonly goals: readonly StudyGoal[]
}

/** Holds the frozen study question, population and explicit repetition orders. */
export interface StudyDefinition {
	readonly name: string
	readonly version: string
	readonly question: string
	readonly purpose: StudyPurpose
	readonly driver: string
	readonly arms: readonly string[]
	readonly scenarios: readonly string[]
	readonly order: ReadonlyArray<readonly string[]>
	readonly retries: 0
	readonly rubric: string
}

/** Holds the model context and generation allowance as separate measurements. */
export interface StudyRoom {
	readonly context: number
	readonly output: number
	readonly safety: number
	readonly think: boolean
}

/** Holds caller-selected provider artifacts and model identities. */
export interface StudyProvider {
	readonly entry: string
	readonly url: string
	readonly model: string
	/** Names the judge model; declared together with its digest or both absent. */
	readonly judge: string | undefined
	/** Names the System One model; declared together with its digest or both absent. */
	readonly triage?: string
	/** Pins the serving inventory independently of mutable model names. */
	readonly digest: StudyProviderDigest
	/** Declares an execution-owned daemon at this provider's dedicated URL. */
	readonly daemon?: StudyDaemon
}

/** Pins a provider's serving inventory independently of mutable model names. */
export interface StudyProviderDigest {
	readonly model: string
	/** Pins the judge model; declared together with its name or both absent. */
	readonly judge: string | undefined
	/** Pins the System One model independently of its mutable name. */
	readonly triage?: string
}

/** Pins an executable and the model population an execution owns until cleanup.
 * @remarks
 * Study owns this declaration independently of Ollama's server API. The executable is an absolute
 * canonical path. The declaration names no digest and no version: each execution reads the
 * executable's SHA-256 at daemon startup, and the startup identity records it with the version the
 * daemon reports, compared with nothing. The
 * provider URL must be a dedicated loopback origin outside port 11434. Environment entries are
 * explicit non-secret overrides, merged by case-folded name; the host owns OLLAMA_HOST. Models
 * have distinct names and SHA-256 digests equal to the provider's model, judge and triage pins; shared
 * pins require one entry. Execution
 * verifies identity before use, unloads this population before each trial, and stops and joins
 * on every ending. Offline replay never creates this daemon.
 */
export interface StudyDaemon {
	readonly executable: string
	/** Holds explicit overrides with distinct case-folded names and no NUL characters. */
	readonly environment?: Readonly<Record<string, string>> | undefined
	readonly models: readonly StudyDaemonModel[]
}

/** Pins one model the declared daemon verifies and unloads before each trial. */
export interface StudyDaemonModel {
	readonly name: string
	readonly digest: string
}

/** Bounds serialized exchange bytes, execution calls and summed model time for each trial.
 * @remarks
 * Bytes is a positive safe integer counting all UTF-8 JSONL bytes, including declarations,
 * base64 expansion, terminal records, and LF separators. Recording is independent of passive
 * observation. Sidecars have their own trial allowance and also consume series custody capacity;
 * they do not consume the goal evidence allowance or the model's request quota.
 * Calls and duration are positive safe integers. Calls counts retained execution attempts;
 * duration sums their send-to-settlement milliseconds, independently of elapsed scope limits.
 */
export interface StudyRecord {
	readonly bytes: number
	/** Bounds every execution exchange retained, including a replayed prefix. */
	readonly calls: number
	/** Bounds summed execution send-to-settlement milliseconds independently of elapsed bounds. */
	readonly duration: number
}

/** Holds execution settings independently of scenario and grading declarations. */
export interface StudyProfile {
	readonly name: string
	/** Selects the Agent runtime entry, independently of the package under study. */
	readonly agent: string
	/** Selects the entry of the package under study; it can equal the Agent entry. */
	readonly subject: string
	readonly roots: readonly string[]
	readonly bounds: StudyAllowance
	readonly room: StudyRoom
	readonly provider: StudyProvider | undefined
	readonly qualification: string | undefined
	/** Holds driver-owned JSON; the driver owns its interpretation and Study only validates and owns the object. */
	readonly settings: Readonly<Record<string, JSONValue>> | undefined
	/** Requires one bounded exchange sidecar for every trial when present. */
	readonly record?: StudyRecord | undefined
}

/** Holds a scheduled trajectory, with a fresh state for each repetition and arm. */
export interface StudyTrial {
	readonly id: string
	readonly scenario: string
	readonly arm: string
	readonly repetition: number
}

/**
 * Holds the native runtime identity and the content-bound identities of the captured code, each role entry, and the instrument.
 * @remarks
 * Every member but `runtime` keys captured files relative to the admitted roots' common base and
 * binds their bytes, so equal bytes in one relative layout give equal identities at any location.
 */
export interface StudyArtifactIdentity {
	/** Binds the Node version, execution arguments, NODE_OPTIONS, platform, and architecture. */
	readonly runtime: string
	/** Binds the captured code, its selected entries, and the Study executable bytes. */
	readonly content: string
	/** Binds the agent entry's relative key over the bundle: the admitted packages' code without the adapter source or any Study package that does not hold the entry. */
	readonly agent: string
	/** Binds the subject entry's relative key over the bundle. */
	readonly subject: string
	/** Binds the provider entry's relative key over the bundle; undefined without a provider. */
	readonly provider: string | undefined
	/** Binds the Study executable, the adapter graph, and the admitted roots' code. */
	readonly instrument: string
}

/** Holds byte identities that qualification and comparisons must agree on. */
export interface StudyIdentity extends StudyArtifactIdentity {
	readonly fixtures: string
	readonly profile: string
}

/** Identifies a sealed source and retains its execution identities. */
export interface StudyAncestor {
	readonly result: string
	readonly seal: string
	readonly identity: StudyIdentity
}

/**
 * Binds the sealed recording a keyed replay serves requests from.
 * @remarks
 * `roles` lists the roles served. `offline`: if `true`, a request the recording cannot answer refuses
 * before send; if `false`, it sends live. The source's identity is provenance and needs no equal
 * runtime, because a served reply is keyed by its request's own path, method, and body bytes.
 */
export interface StudyKeyedSource extends StudyAncestor {
	readonly roles: readonly StudyRole[]
	readonly offline: boolean
}

/** Holds an inclusive goal range named by its first and last goal ids. */
export interface StudyRange {
	readonly first: string
	readonly last: string
}

/**
 * Identifies the sealed `checkpoint` evidence row a seeded execution opens its trial from.
 * @remarks
 * `result` and `seal` name the sealed source, `trial` and `goal` the row's source trial and goal,
 * and `digest` the SHA-256 of the row's canonical JSON bytes.
 */
export interface StudySeed {
	readonly result: string
	readonly seal: string
	readonly trial: string
	readonly goal: string
	readonly digest: string
}

/**
 * Holds the execute-time segment an execution selected from its declared population.
 * @remarks
 * `trial` names the one scheduled trial, `goals` the inclusive goal range every selected scenario
 * was projected to, and `seed` the checkpoint row the trial opened from; each is undefined when its
 * selector was not given. The identity's full-scenario fixture digest stays unchanged beside it.
 */
export interface StudySelection {
	readonly trial: string | undefined
	readonly goals: StudyRange | undefined
	readonly seed: StudySeed | undefined
}

/**
 * Holds each role's executable entry as a slash key relative to the executing root.
 * @remarks
 * A manifest retains it as JSON under `host.entry`, beside the dependency root keys under
 * `host.roots`, so a grade resolves both against its own working root.
 */
export interface StudyEntry {
	readonly agent: string
	readonly subject: string
	readonly provider: string | undefined
}

/** Holds the execution declaration sealed before any trial begins. */
export interface StudyManifest {
	readonly id: string
	readonly created: string
	readonly definition: StudyDefinition
	readonly scenarios: readonly StudyScenario[]
	readonly identity: StudyIdentity
	readonly schedule: readonly StudyTrial[]
	readonly bounds: StudyAllowance
	readonly qualification: string | undefined
	/** Holds host facts, with the dependency root keys under `roots` and the {@link StudyEntry} keys under `entry`, each as JSON. */
	readonly host: Readonly<Record<string, string>>
	/** Copies the profile's recording declaration before any trial starts. */
	readonly record?: StudyRecord | undefined
	readonly ancestor?: StudyAncestor
	/** Binds the recording a keyed replay serves from; absent without one. */
	readonly keyed?: StudyKeyedSource
	/** Records the selected segment; absent when no selector was given. */
	readonly selection?: StudySelection
}

/**
 * Names the ceiling that stopped a run.
 * @remarks
 * `scope` is a limit Study declares: the calls, tokens, bytes, or duration of a request, goal,
 * trial, series, or operation, the product output allowance, and a provider's declared byte bound.
 * `window` is a prompt room. `custody` is an evidence allowance. `meter`, `budget`, and `model`
 * mirror the `layer` of the `AgentStop` type from `@orkestrel/agent`: the run's estimate allowance,
 * any other budget, and the model's own token limit, which also names the daemon's context and
 * output caps.
 */
export type StudyLayer = 'scope' | 'window' | 'custody' | 'meter' | 'budget' | 'model'

/**
 * Holds the ceiling that stopped a run and the readings it crossed.
 * @remarks
 * `id` names the ceiling: a Study label and quantity such as `Goal tokens`, an Agent budget's trace
 * id, or the provider option that capped the model such as `num_predict`. `max` is the ceiling and
 * `consumed` the tally at the crossing, the refused charge included; each is undefined when its
 * source reports none. On the `model` layer `max` is the cap and `consumed` the completion or prompt.
 * Finite foreign readings retain their source values, including negative and fractional values.
 */
export interface StudyStop {
	readonly layer: StudyLayer
	readonly id: string
	readonly max: number | undefined
	readonly consumed: number | undefined
}

/** Holds an attributable operational fault without awarding a task verdict. */
export interface StudyFailure {
	readonly cause: StudyCause
	readonly message: string
	readonly role: StudyRole | undefined
	/** Names the ceiling that stopped the run; undefined for a failure no ceiling caused, and for a record sealed before this member existed. */
	readonly stop: StudyStop | undefined
}

/** Holds a request's pre-dispatch upper bounds. */
export interface StudyCharge {
	readonly role: StudyRole
	readonly tokens: number
	readonly bytes: number
}

/** Holds actual request measurements; absent token usage remains unknown. */
export interface StudyUsage {
	readonly role: StudyRole
	readonly calls: number
	readonly tokens?: number | undefined
	readonly bytes?: number | undefined
	readonly duration: number
	/** Marks a request a recording served, which spends no model time; absent for a live request. */
	readonly replayed?: true | undefined
}

/** Holds one admitted request until its actual charge is recorded. */
export interface StudyTicketInterface {
	readonly signal: AbortSignal
	/** Reports whether this ticket already recorded its own settlement; an aborted signal does not establish it. */
	readonly settled: boolean
	/** Records actual measurements for one admitted request.
	 * @param usage - The request's measured charges.
	 * @returns Nothing after settlement.
	 */
	finish(usage: StudyUsage): void
	/** Records an attributable failure for one admitted request.
	 * @param failure - The retained operational attribution.
	 * @returns Nothing after failure propagation.
	 */
	fail(failure: StudyFailure): void
}

/** Admits requests against enclosing limits before an adapter dispatches them. */
export interface StudyAdmissionInterface {
	readonly signal: AbortSignal
	readonly usage: readonly StudyUsage[]
	/** Resolves admission before dispatch; local meters may return the ticket synchronously. */
	admit(charge: StudyCharge): StudyTicketInterface | Promise<StudyTicketInterface>
}

/** Holds append-only domain evidence in a JSON-compatible form. */
export interface StudyEvidence {
	readonly event: string
	readonly goal: string
	readonly value: JSONValue
}

/** Holds an evidence sink whose implementation owns byte limits and custody. */
export interface StudySinkInterface {
	/** Appends bounded domain evidence to the owned execution record.
	 * @param evidence - The public evidence for a declared goal.
	 * @returns A promise that resolves when custody accepts the bytes.
	 */
	append(evidence: StudyEvidence): Promise<void>
}

/** Holds the resources visible to one running goal. */
export interface StudyContext {
	readonly signal: AbortSignal
	readonly meter: StudyAdmissionInterface
	readonly evidence: StudySinkInterface
}

/** Holds observed output and partial completion, never self-awarded success. */
export interface StudyProduct {
	readonly value: JSONValue
	readonly partial: boolean
}

/** Owns domain state across a trial and releases it before the next trial. */
export interface StudySessionInterface {
	/** Executes one public goal against the trial's retained domain state.
	 * @param goal - The declared public input.
	 * @param context - Cancellation, borrowed admission, and evidence custody.
	 * @returns The observed product without a task verdict.
	 */
	execute(goal: StudyGoal, context: StudyContext): Promise<StudyProduct>
	/** Releases the trial's domain resources.
	 * @returns A promise that resolves after release.
	 */
	close(): Promise<void>
}

/** Creates isolated domain state through a concrete package consumer. */
export interface StudyDriverInterface {
	/** Creates fresh domain state for one scheduled trial.
	 * @param trial - The scheduled scenario, arm, and repetition.
	 * @param signal - The caller's cancellation.
	 * @param seed - The row value a seeded execution hands the trial; undefined opens fresh state.
	 * @returns The isolated session for this trial.
	 */
	open(trial: StudyTrial, signal: AbortSignal, seed?: JSONValue): Promise<StudySessionInterface>
}

/** Holds the retained outcome of a scheduled goal. */
export interface StudyObservation {
	readonly goal: string
	readonly product: StudyProduct | undefined
	readonly failure: StudyFailure | undefined
	readonly usage: readonly StudyUsage[]
	readonly duration: number
	/** Records whether the engine dispatched the goal to the session; never inferred from product, usage, duration or failure. */
	readonly executed: boolean
}

/** Holds a terminal trial record, including goals never dispatched. */
export interface StudyAttempt {
	readonly trial: StudyTrial
	readonly observations: readonly StudyObservation[]
	readonly failure: StudyFailure | undefined
	readonly duration: number
	/** Records whether the trial entered execution without an inherited terminal series failure, including failures before the driver opened; not a claim that the driver was opened. */
	readonly executed: boolean
}

/** Appends terminal records without overwriting a prior attempt. */
export interface StudyStoreInterface {
	/** Opens append-only evidence custody for one scheduled trial.
	 * @param trial - The exact scheduled trial.
	 * @returns The borrowed evidence sink.
	 */
	start(trial: StudyTrial): Promise<StudySinkInterface>
	/** Retains the terminal record for one scheduled trial.
	 * @param attempt - The complete scheduled goal horizon.
	 * @returns A promise that resolves after custody retains the record.
	 */
	finish(attempt: StudyAttempt): Promise<void>
}

/** Reports the start of a scheduled study series. */
export interface StudySeriesStartEvent {
	readonly event: 'start'
	readonly study: string
	readonly total: number
	readonly goals: number
}

/** Reports one scheduled trial entering or leaving execution. */
export interface StudySeriesTrialEvent {
	readonly event: 'trial'
	readonly trial: StudyTrial
	readonly index: number
	readonly total: number
	readonly state: 'start' | 'finish'
	readonly duration: number | undefined
	readonly failure: StudyFailure | undefined
}

/** Reports one declared goal entering or leaving execution inside a trial. */
export interface StudySeriesGoalEvent {
	readonly event: 'goal'
	readonly trial: StudyTrial
	readonly goal: string
	readonly index: number
	readonly total: number
	readonly state: 'start' | 'finish'
	readonly duration: number | undefined
	readonly usage: readonly StudyUsage[] | undefined
	readonly failure: StudyFailure | undefined
}

/** Reports one admitted request starting or settling with its role, token, byte, and timing counts. */
export interface StudySeriesExchangeEvent {
	readonly event: 'exchange'
	readonly trial: StudyTrial
	readonly goal: string | undefined
	readonly role: StudyRole
	readonly state: 'start' | 'finish'
	readonly tokens: number | undefined
	readonly bytes: number | undefined
	readonly duration: number | undefined
	readonly replayed: true | undefined
	readonly failure: StudyFailure | undefined
}

/** Reports the remaining allowance of one enclosing scope after admission or settlement. */
export interface StudySeriesBudgetEvent {
	readonly event: 'budget'
	readonly trial: StudyTrial
	readonly goal: string | undefined
	readonly label: string
	readonly calls: number
	readonly tokens: number
	readonly bytes: number
	readonly duration: number
}

/** Reports completion of a scheduled study series with its terminal trial counts. */
export interface StudySeriesDoneEvent {
	readonly event: 'done'
	readonly total: number
	readonly completed: number
	readonly failed: number
	readonly duration: number
}

/** Names the execution milestones emitted during a study series without prompt or response text. */
export type StudySeriesEvent =
	| StudySeriesStartEvent
	| StudySeriesTrialEvent
	| StudySeriesGoalEvent
	| StudySeriesExchangeEvent
	| StudySeriesBudgetEvent
	| StudySeriesDoneEvent

/** Receives execution milestones synchronously without altering custody or admission. */
export type StudySeriesObserver = (event: StudySeriesEvent) => void

/** Carries the state of an anytime sequential betting e-process updated by `advanceStudyWager`. */
export interface StudyWager {
	/** Holds how many observations have been incorporated so far. */
	readonly observations: number
	/** Holds the cumulative `[0, 1]` observation sum across incorporated steps. */
	readonly events: number
	/** Holds the current nonnegative martingale wealth starting at `1`. */
	readonly wealth: number
	/** Holds the natural-log wealth `Math.log(wealth)` starting at `0`. */
	readonly evidence: number
	/** True if `wealth >= 1 / alpha` has triggered under Ville's inequality, freezing subsequent updates; false otherwise. */
	readonly stopped: boolean
}

/** Configures the null rate and anytime Type-I bound `alpha` of an `advanceStudyWager` e-process. */
export interface StudyWagerOptions {
	/** Holds the tolerated null expected value in `(0, 1)`. Default: `STUDY_WAGER_RATE`. */
	readonly rate?: number
	/** Holds the anytime Type-I stop level in `(0, 1)` for `wealth >= 1 / alpha`. Default: `STUDY_WAGER_ALPHA`. */
	readonly alpha?: number
}

/** Configures an opt-in cooperative budget evaluated before opening each pending trial. */
export interface StudySeriesBudget {
	/** Holds the finite positive wall-clock group duration limit in milliseconds. */
	readonly duration?: number
	/** Holds the positive safe integer cap of newly executed trials in one group invocation. */
	readonly trials?: number
}

/** Configures an opt-in sequential betting e-process early-stop wager evaluated after each completed trial. */
export interface StudySeriesWager {
	/** Projects a completed trial attempt into an observation in `[0, 1]`, or `undefined` to leave wealth unchanged. */
	readonly observe: (attempt: StudyAttempt, index: number) => boolean | number | undefined
	/** Configures the null rate and `alpha` bound passed to `advanceStudyWager`. */
	readonly options?: StudyWagerOptions
	/** Supplies a start wager state to resume across trial groups. Default: `STUDY_WAGER_START`. */
	readonly initial?: StudyWager
	/** Receives each updated wager state synchronously without altering execution on callback error. */
	readonly notify?: (wager: StudyWager, attempt: StudyAttempt) => void
}

/** Names the terminal disposition of a single `StudySeries` group execution. */
export type StudySeriesStatus =
	| 'completed'
	| 'budget-exhausted'
	| 'early-stopped'
	| 'operational-failure'

/** Summarizes completed, resumed, pending, and early-stop state after one `StudySeries` execution. */
export interface StudySeriesResult {
	readonly status: StudySeriesStatus
	readonly attempts: readonly StudyAttempt[]
	readonly executed: readonly StudyTrial[]
	readonly resumed: readonly StudyTrial[]
	readonly pending: readonly StudyTrial[]
	readonly wager: StudyWager | undefined
}

/** Holds the common engine's fixed execution inputs. */
export interface StudySeriesOptions {
	readonly manifest: StudyManifest
	readonly driver: StudyDriverInterface
	readonly store: StudyStoreInterface
	readonly signal: AbortSignal
	/** Holds the checkpoint row value handed to each trial's opening; absent opens fresh state. */
	readonly seed?: JSONValue
	/** Receives lightweight execution milestones without altering custody. */
	readonly observer?: StudySeriesObserver
	/** Configures an opt-in cooperative time or trial-count budget for this invocation. */
	readonly budget?: StudySeriesBudget
	/** Supplies previously completed scheduled attempts skipped without re-execution on resume. */
	readonly resume?: readonly StudyAttempt[]
	/** Configures an opt-in anytime sequential betting e-process early-stop wager. */
	readonly wager?: StudySeriesWager
}

/** Names how a grader establishes a criterion. */
export type StudyCriterionMethod = 'state' | 'trace' | 'semantic'

/** Names the outcome a judgment awards; missing evidence stays `unknown`. */
export type StudyVerdict = 'achieved' | 'unsuccessful' | 'unknown'

/** Names how a judgment was established. */
export type StudyJudgmentMethod = 'state' | 'trace' | 'human' | 'model'

/** Holds a grader-owned criterion outside the driver's public input. */
export interface StudyCriterion {
	readonly id: string
	readonly scenario: string
	readonly goal: string
	readonly method: StudyCriterionMethod
	readonly critical: boolean
	readonly assertion: JSONValue
}

/** Holds a versioned grading declaration independently of execution. */
export interface StudyRubric {
	readonly version: string
	readonly criteria: readonly StudyCriterion[]
}

/** Holds an evidence-backed verdict; missing evidence stays unknown. */
export interface StudyJudgment {
	readonly trial: string
	readonly criterion: string
	readonly verdict: StudyVerdict
	readonly method: StudyJudgmentMethod
	readonly reason: string
	readonly references: readonly string[]
}

/**
 * Holds one labeling lane's answers over a pool's control rows, as the labeling tool counted them.
 * @remarks
 * `answered` counts the controls the lane answered with a reason. `missed` counts the controls it
 * omitted or answered against the authored verdict. Study holds no control map, so a report marks
 * the tally as imported.
 */
export interface StudyLabelTally {
	readonly labeler: string
	readonly answered: number
	readonly missed: number
}

/** Holds imported semantic judgments and their accountable origin. */
export interface StudyLabelSheet {
	readonly packet: string
	readonly labeler: string
	readonly version: string
	readonly created: string
	readonly usage: readonly StudyUsage[]
	readonly judgments: readonly StudyJudgment[]
	/** Holds each labeling lane's control tally, in lane order; absent when the pool seated no control. */
	readonly controls?: readonly StudyLabelTally[]
}

/** Lists, by path, what a contract's shape cannot express in a value the contract accepted. */
export type StudyContractScanFunction<T> = (value: T) => readonly string[]

/**
 * Configures one contract-backed parse of a value an author, a labeler, or an adapter filled.
 * @remarks
 * `noun` names the value in a refusal. `scan` lists, by path, what the contract's shape cannot
 * express; it reads a value the contract accepted.
 */
export interface StudyContractOptions<T> {
	readonly code: StudyErrorCode
	readonly noun: string
	readonly contract: ContractInterface<T>
	readonly scan: StudyContractScanFunction<T>
}

/** Holds a grading identity that cannot replace or mutate execution bytes. */
export interface StudyAssessment {
	readonly result: string
	readonly rubric: string
	readonly grader: string
	readonly instrument: string
	readonly attempts: readonly string[]
	readonly labels: string | undefined
	/** Binds the retained public packet and private mapping when semantic criteria exist. */
	readonly packet?: string
	/** Lists the tracked rubric's criterion ids a goal range dropped, in rubric order; absent without a goal range. */
	readonly unselected?: readonly string[]
	readonly judgments: readonly StudyJudgment[]
}

/** Holds an arm's whole-horizon counts without hiding unresolved criteria. */
export interface StudyScore {
	readonly arm: string
	readonly total: number
	readonly achieved: number
	readonly unsuccessful: number
	readonly unknown: number
	readonly critical: number
	readonly lower: number
	readonly upper: number
	readonly coverage: number
}

/**
 * Holds one role's request readings over the `wire` evidence rows of one goal.
 * @remarks
 * `calls` counts the role's `wire` rows. `replayed` counts those whose ordinal lies within the
 * exchange prefix the trial's sidecar declaration names as replayed, and those a replay marks
 * `replayed`, and is 0 without either. `prompt`, `cached`, `completion`, and `total` read the rows
 * no recording served, so they state what this execution spent.
 * `prompt` and `completion` sum the token counts the rows report; `cached` sums the cached prompt
 * count each row's `timing` reports. Each of those three is undefined when any of the role's rows
 * leaves its reading unreported. `total` sums the Ollama `total_duration` each row's `timing`
 * reports, in nanoseconds, over the rows that report it. `length` counts the rows whose `finish` is
 * `length`, the Ollama `done_reason`.
 */
export interface StudyProgressUsage {
	readonly role: StudyRole
	readonly calls: number
	readonly replayed: number
	readonly prompt: number | undefined
	readonly cached: number | undefined
	readonly completion: number | undefined
	readonly total: number
	readonly length: number
}

/**
 * Holds what the complete evidence rows of one goal show while or after its trial runs.
 * @remarks
 * `rows` holds the one-based `evidence.jsonl` line numbers of the goal's first and last row.
 * `usage` holds one entry per role with at least one `wire` row, in report order. `stops` holds the
 * ceilings the goal's `stop` rows name. `events` counts every row of the goal by its event name,
 * Study's own `dispatch`, `wire`, `stop`, and `cut` rows included. `projection` holds the adapter's
 * progress projection, and is undefined when no projection ran.
 */
export interface StudyProgressGoal {
	readonly goal: string
	readonly rows: { readonly first: number; readonly last: number }
	readonly usage: readonly StudyProgressUsage[]
	readonly stops: readonly StudyStop[]
	readonly events: Readonly<Record<string, number>>
	readonly projection: JSONValue | undefined
}

/**
 * Holds the listed goals of one scheduled trial and whether its terminal record exists.
 * @remarks
 * `horizon` counts the scenario's declared goals. `ended` is true after the trial's terminal attempt
 * parses as a valid record, and `failure` is that attempt's failure.
 */
export interface StudyProgressTrial {
	readonly trial: StudyTrial
	readonly horizon: number
	readonly ended: boolean
	readonly failure: StudyFailure | undefined
	readonly goals: readonly StudyProgressGoal[]
}

/**
 * Holds what a live or sealed result's complete evidence rows show, trial by trial.
 * @remarks
 * `sealed` reports that `seal.json` is present as a regular file. The progress reader never
 * verifies the seal; verification belongs to `study check` and `study grade`.
 */
export interface StudyProgress {
	readonly id: string
	readonly sealed: boolean
	readonly trials: readonly StudyProgressTrial[]
}

/** Weights observations equally (`'observation'`) or averages each cluster equally (`'cluster'`). */
export type StudyClusterUnit = 'observation' | 'cluster'

/** Configures paired cluster-aware bootstrap intervals. */
export interface StudyBootstrapOptions {
	/** Optional cluster group identifier per observation; `undefined` entries form singleton clusters. Default: singleton clusters for every observation. */
	readonly groups?: ReadonlyArray<string | undefined>
	/** Number of bootstrap resamples. Default: `STUDY_BOOTSTRAP_RESAMPLES`. */
	readonly resamples?: number
	/** Confidence level strictly between `0` and `1`. Default: `STUDY_BOOTSTRAP_CONFIDENCE`. */
	readonly confidence?: number
	/** Unsigned 32-bit PRNG seed. Default: `STUDY_BOOTSTRAP_SEED`. */
	readonly seed?: number
	/** Aggregation weighting unit (`'observation'` or `'cluster'`). Default: `'observation'`. */
	readonly unit?: StudyClusterUnit
}

/** Holds the frozen summary of a paired cluster-aware bootstrap comparison. */
export interface StudyBootstrap {
	/** Total paired observations evaluated across all clusters. */
	readonly observations: number
	/** Number of distinct clusters resampled. */
	readonly clusters: number
	/** Point estimate of the baseline mean under `unit`. */
	readonly baseline: number
	/** Point estimate of the candidate mean under `unit`. */
	readonly candidate: number
	/** Paired difference `candidate - baseline` under `unit`. */
	readonly delta: number
	/** Lower percentile confidence bound across bootstrap resamples. */
	readonly lower: number
	/** Upper percentile confidence bound across bootstrap resamples. */
	readonly upper: number
	/** Sample standard deviation (`n - 1` divisor) across bootstrap resamples. */
	readonly deviation: number
	/** Resolved confidence level in `(0, 1)`. */
	readonly confidence: number
	/** Resolved number of bootstrap resamples drawn. */
	readonly resamples: number
	/** Resolved unsigned 32-bit PRNG seed. */
	readonly seed: number
	/** Resolved aggregation weighting unit. */
	readonly unit: StudyClusterUnit
}

/** Configures a paired sign-flip cluster permutation test. */
export interface StudyPermutationOptions {
	/** Optional cluster group identifier per observation; `undefined` entries form singleton clusters. Default: singleton clusters for every observation. */
	readonly groups?: ReadonlyArray<string | undefined>
	/** Number of random sign-flip draws. Default: `STUDY_PERMUTATION_DRAWS`. */
	readonly draws?: number
	/** Unsigned 32-bit PRNG seed. Default: `STUDY_PERMUTATION_SEED`. */
	readonly seed?: number
	/** Aggregation weighting unit (`'observation'` or `'cluster'`). Default: `'observation'`. */
	readonly unit?: StudyClusterUnit
}

/** Holds one cluster's observation count and paired sums across observations in first-appearance order. */
export interface StudyCluster {
	/** Number of paired observations in this cluster. */
	readonly observations: number
	/** Sum of baseline observations in this cluster. */
	readonly baseline: number
	/** Sum of candidate observations in this cluster. */
	readonly candidate: number
	/** Sum of paired differences (`candidate - baseline`) in this cluster. */
	readonly delta: number
}

/** Holds the frozen summary of a paired sign-flip cluster permutation test. */
export interface StudyPermutation {
	/** Total paired observations evaluated across all clusters. */
	readonly observations: number
	/** Number of distinct clusters flipped. */
	readonly clusters: number
	/** Observed paired difference `candidate - baseline` under `unit`. */
	readonly delta: number
	/** Two-sided randomization probability `(1 + hits) / (draws + 1)`. */
	readonly probability: number
	/** Resolved number of random sign-flip draws. */
	readonly draws: number
	/** Resolved unsigned 32-bit PRNG seed. */
	readonly seed: number
	/** Resolved aggregation weighting unit. */
	readonly unit: StudyClusterUnit
}
