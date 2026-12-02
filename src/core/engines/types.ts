import type {
	StudyAdmissionInterface,
	StudyCharge,
	StudyFailure,
	StudyLimit,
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
