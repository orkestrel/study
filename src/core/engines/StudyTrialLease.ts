import type {
	StudyFailure,
	StudySessionInterface,
	StudySinkInterface,
	StudyTrial,
} from '../types.js'
import type {
	StudyScopeInterface,
	StudyTrialLeaseInterface,
	StudyTrialLeaseOptions,
} from './types.js'
import { StudyError } from '../errors.js'
import { failureToStudyError, readStudyFailure } from './helpers.js'
import { StudyScope } from './StudyScope.js'

/**
 * Holds one trial's evidence custody, admission scope and driver session from opening to cleanup.
 * @example
 * ```ts
 * declare const trial: StudyTrial
 * declare const options: StudyTrialLeaseOptions
 * const lease = new StudyTrialLease(trial, options)
 * await lease.open()
 * const failure = await lease.close() // undefined after a clean cleanup
 * ```
 */
export class StudyTrialLease implements StudyTrialLeaseInterface {
	readonly #trial: StudyTrial
	readonly #options: StudyTrialLeaseOptions
	#scope: StudyScope | undefined
	#evidence: StudySinkInterface | undefined
	#promise: Promise<StudySessionInterface> | undefined
	#session: StudySessionInterface | undefined

	/** Binds one scheduled trial to the series' owned inputs, failure owner, series scope and cleanup deadline.
	 * @param trial - The scheduled trial.
	 * @param options - The trial allowance, driver, store, optional seed, failure owner, series scope and cleanup deadline.
	 */
	constructor(trial: StudyTrial, options: StudyTrialLeaseOptions) {
		this.#trial = trial
		this.#options = { ...options }
	}

	/** Reports the trial scope after opening; undefined when the trial inherited a failure. */
	get scope(): StudyScopeInterface | undefined {
		return this.#scope
	}

	/** Reports the trial's evidence sink after custody starts. */
	get evidence(): StudySinkInterface | undefined {
		return this.#evidence
	}

	/** Reports the driver session after it opens. */
	get session(): StudySessionInterface | undefined {
		return this.#session
	}

	/** Starts evidence custody and, unless a failure is latched, opens the trial scope and driver session.
	 * @returns Nothing after the session opened, or after custody alone started under a latched failure.
	 * @throws StudyError - Thrown with code `CUSTODY` when custody refuses the trial; thrown for a series or trial limit or an opening failure.
	 */
	async open(): Promise<void> {
		const control = this.#options.control
		if (control.failure !== undefined) {
			this.#evidence = await this.#start()
			return
		}
		this.#options.series.check()
		const scope = new StudyScope({
			limit: this.#options.limit,
			control,
			label: 'Trial',
		})
		this.#scope = scope
		this.#evidence = await this.#start()
		this.#options.series.check()
		scope.check()
		const promise = this.#launch()
		this.#promise = promise
		this.#session = await control.wait(promise)
	}

	/** Closes the opened session, or a session that opened late, then the trial scope.
	 * @returns The cleanup failure, or undefined when cleanup succeeded or repeated the latched failure.
	 */
	async close(): Promise<StudyFailure | undefined> {
		const cleanup = await this.#release()
		this.#scope?.close()
		return cleanup
	}

	// Closes the session or awaits and closes a late opening; a session close failure is latched, a late one only reported when it differs.
	async #release(): Promise<StudyFailure | undefined> {
		const session = this.#session
		const promise = this.#promise
		if (session !== undefined) {
			try {
				await this.#options.deadline.wait(session.close())
				return undefined
			} catch (error) {
				const cleanup = readStudyFailure(error)
				this.#options.control.fail(cleanup)
				return cleanup
			}
		}
		if (promise === undefined) return undefined
		try {
			const late = await this.#options.deadline.wait(promise)
			await this.#options.deadline.wait(late.close())
			return undefined
		} catch (error) {
			const late = readStudyFailure(error)
			return late.message !== this.#options.control.failure?.message ? late : undefined
		}
	}

	// Opens the driver session; a failure latched while it opened closes it and refuses.
	async #launch(): Promise<StudySessionInterface> {
		const control = this.#options.control
		const session = await this.#options.driver.open(this.#trial, control.signal, this.#options.seed)
		if (control.failure !== undefined) {
			await this.#options.deadline.wait(session.close())
			throw failureToStudyError(control.failure)
		}
		return session
	}

	// Starts evidence custody; a refusal latches the failure and surfaces as a custody error.
	async #start(): Promise<StudySinkInterface> {
		const control = this.#options.control
		try {
			const sink = this.#options.store.start(this.#trial)
			return control.failure === undefined
				? await control.wait(sink)
				: await this.#options.deadline.wait(sink)
		} catch (error) {
			control.fail(readStudyFailure(error))
			const failure = control.failure ?? readStudyFailure(error)
			throw new StudyError('CUSTODY', failure.message, failure)
		}
	}
}
