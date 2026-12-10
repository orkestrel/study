import type { JSONValue } from '@orkestrel/contract'
import type {
	StudyAdmissionInterface,
	StudyAttempt,
	StudyCharge,
	StudyDriverInterface,
	StudyFailure,
	StudyLimit,
	StudySeriesResult,
	StudySessionInterface,
	StudySinkInterface,
	StudyStoreInterface,
	StudyUsage,
} from '../types.js'

/** Owns the first operational failure and cancellation of enclosing work. */
export interface StudyControlInterface {
	readonly signal: AbortSignal
	readonly failure: StudyFailure | undefined
	/** Latches an operational failure and cancels all linked work.
	 * @param failure - The first attribution to preserve.
	 * @returns Nothing after failure propagation.
	 */
	fail(failure: StudyFailure): void
	/** Races work against cancellation and removes its listener after either ending.
	 * @param work - Work whose late rejection remains observed.
	 * @returns The result when work settles before cancellation.
	 */
	wait<T>(work: PromiseLike<T>): Promise<T>
	/** Removes the lifecycle listener without changing the retained failure.
	 * @returns Nothing after listener release.
	 */
	close(): void
}

/** Holds cumulative admission ceilings for one timed execution scope. */
export interface StudyScopeInterface {
	/** Names the scope's diagnostic label. */
	readonly label: string
	/** Reports the remaining unreserved calls, tokens, bytes, and milliseconds. */
	readonly remaining: StudyLimit
	/** Checks cumulative consumption and every pending ceiling before admission.
	 * @param charge - The prospective request's ceilings, when supplied.
	 * @returns Nothing when admission remains possible.
	 */
	check(charge?: StudyCharge): void
	/** Reserves one request after the enclosing meter checked all scopes.
	 * @param id - The reservation identity.
	 * @param charge - The admitted ceilings.
	 * @returns Nothing after reservation.
	 */
	reserve(id: symbol, charge: StudyCharge): void
	/** Commits known charges while retaining ceilings for missing measurements.
	 * @param id - The pending reservation identity.
	 * @param usage - The retained public measurements.
	 * @returns Nothing after settlement.
	 */
	settle(id: symbol, usage: StudyUsage): void
	/** Checks deadline attribution before clearing the timer.
	 * @returns Nothing after resource release.
	 */
	close(): void
}

/** Bounds one independent asynchronous operation under its own deadline. */
export interface StudyDeadlineInterface {
	/** Waits for work under a fresh failure owner and releases its timer and listener.
	 * @param work - Already-started work whose late rejection remains observed.
	 * @returns The work's result when it settles before the deadline.
	 */
	wait<T>(work: PromiseLike<T>): Promise<T>
}

/** Owns request admission and the goal's terminal lifecycle. */
export interface StudyMeterInterface extends StudyAdmissionInterface {
	/** Refuses unfinished requests before closing a goal's admission boundary.
	 * @returns Nothing after admission closes.
	 */
	close(): void
}

/** Supplies one deadline and its shared failure owner. */
export interface StudyScopeOptions {
	readonly limit: StudyLimit
	readonly control: StudyControlInterface
	readonly label: string
}

/** Supplies one bounded operation's finite deadline and diagnostic label. */
export interface StudyDeadlineOptions {
	readonly duration: number
	readonly label: string
}

/** Reports one request admission or settlement on a meter. */
export type StudyMeterEvent =
	| {
			readonly event: 'admit'
			readonly charge: StudyCharge
	  }
	| {
			readonly event: 'settle'
			readonly usage: StudyUsage
			readonly failure: StudyFailure | undefined
	  }

/** Receives meter admission and settlement milestones. */
export type StudyMeterObserver = (event: StudyMeterEvent) => void

/** Supplies the request allowance and all enclosing admission scopes. */
export interface StudyMeterOptions {
	readonly request: StudyLimit
	readonly scopes: readonly StudyScopeInterface[]
	readonly control: StudyControlInterface
	readonly observer?: StudyMeterObserver
}

/** Records the settlement of one admitted request. */
export type StudySettlementHandler = (usage: StudyUsage, failure?: StudyFailure) => void

/** Supplies one admitted request with its shared failure owner and settlement sink. */
export interface StudyRequestOptions {
	readonly charge: StudyCharge
	readonly duration: number
	readonly control: StudyControlInterface
	readonly settle: StudySettlementHandler
}

/** Executes a frozen serial study schedule with finite admission and sticky failures. */
export interface StudySeriesInterface {
	/** Reports the terminal group result after `execute` finishes. */
	readonly result: StudySeriesResult | undefined
	/** Runs scheduled pending trials inside optional budget, resume, and wager bounds.
	 * @returns Ordered terminal attempts without task success labels.
	 */
	execute(): Promise<readonly StudyAttempt[]>
}

/**
 * Supplies one trial lease's owned inputs, failure owner, series scope, and cleanup deadline.
 * @remarks
 * `limit` is the trial allowance the lease's own scope enforces. `driver` opens the trial session
 * and `store` starts evidence custody. `seed` is the checkpoint row value handed to the driver;
 * absent opens fresh state. `control` owns the series failure, `series` is the enclosing series
 * admission scope, and `deadline` bounds custody and cleanup.
 */
export interface StudyTrialLeaseOptions {
	readonly limit: StudyLimit
	readonly driver: StudyDriverInterface
	readonly store: StudyStoreInterface
	readonly seed?: JSONValue
	readonly control: StudyControlInterface
	readonly series: StudyScopeInterface
	readonly deadline: StudyDeadlineInterface
}

/** Holds one trial's evidence custody, admission scope, and driver session from opening to cleanup. */
export interface StudyTrialLeaseInterface {
	/** Reports the trial scope after opening; undefined when the trial inherited a failure. */
	readonly scope: StudyScopeInterface | undefined
	/** Reports the trial's evidence sink after custody starts. */
	readonly evidence: StudySinkInterface | undefined
	/** Reports the driver session after it opens. */
	readonly session: StudySessionInterface | undefined
	/** Starts evidence custody and, unless a failure is latched, opens the trial scope and driver session.
	 * @returns Nothing after the session opened, or after custody alone started under a latched failure.
	 */
	open(): Promise<void>
	/** Closes the opened session, or a session that opened late, then the trial scope.
	 * @returns The cleanup failure, or undefined when cleanup succeeded or repeated the latched failure.
	 */
	close(): Promise<StudyFailure | undefined>
}
