import type { StudyCharge, StudyFailure, StudyLimit, StudyUsage } from '../types.js'
import type { StudyScopeInterface, StudyScopeOptions } from './types.js'
import { Abort } from '@orkestrel/abort'
import { Budget } from '@orkestrel/budget'
import { Timeout } from '@orkestrel/timeout'
import { StudyError } from '../errors.js'
import { isStudyLimit } from '../validators.js'
import { failureToStudyError } from './helpers.js'

/**
 * Reserves finite request ceilings around cumulative actual budgets and one deadline.
 * @example
 * ```ts
 * const scope = new StudyScope({
 * 	limit: { duration: 1000, calls: 4, tokens: 100, bytes: 100 },
 * 	control: new StudyControl(),
 * 	label: 'Goal',
 * })
 * scope.check({ role: 'agent', tokens: 10, bytes: 10 })
 * scope.close()
 * ```
 */
export class StudyScope implements StudyScopeInterface {
	#options: StudyScopeOptions
	#calls: Budget<number>
	#tokens: Budget<number>
	#bytes: Budget<number>
	#timeout: Timeout
	#listeners = new Abort()
	readonly #reservations = new Map<symbol, StudyCharge>()
	#started = performance.now()
	#closed = false

	/** Starts a timed scope with independent counters.
	 * @param options - Finite limit, shared failure owner, and diagnostic label.
	 */
	constructor(options: StudyScopeOptions) {
		if (!isStudyLimit(options.limit)) throw new StudyError('CONFIG', 'Invalid study scope limit')
		this.#options = { ...options, limit: { ...options.limit } }
		this.#calls = new Budget({ max: options.limit.calls, consumer: (value: number) => value })
		this.#tokens = new Budget({ max: options.limit.tokens, consumer: (value: number) => value })
		this.#bytes = new Budget({ max: options.limit.bytes, consumer: (value: number) => value })
		this.#timeout = new Timeout({ ms: options.limit.duration })
		this.#timeout.signal.addEventListener('abort', () => this.#expire(), {
			once: true,
			signal: this.#listeners.signal,
		})
		this.#timeout.start()
	}

	/** Names the scope's diagnostic label. */
	get label(): string {
		return this.#options.label
	}

	/** Reports the remaining unreserved calls, tokens, bytes, and milliseconds. */
	get remaining(): StudyLimit {
		const charges = [...this.#reservations.values()]
		const tokens = charges.reduce((total, entry) => total + entry.tokens, 0)
		const bytes = charges.reduce((total, entry) => total + entry.bytes, 0)
		return {
			calls: Math.max(0, this.#calls.remaining - this.#reservations.size),
			tokens: Math.max(0, this.#tokens.remaining - tokens),
			bytes: Math.max(0, this.#bytes.remaining - bytes),
			duration: Math.max(
				0,
				this.#options.limit.duration - Math.ceil(performance.now() - this.#started),
			),
		}
	}

	/** Checks cumulative consumption and every pending ceiling before admission.
	 * @param charge - One prospective request's ceilings.
	 * @throws Thrown when this scope cannot admit the request.
	 */
	check(charge?: StudyCharge): void {
		this.#checkTime()
		if (this.#closed) throw new StudyError('FAULT', 'Study scope is closed')
		const prior = this.#options.control.failure
		if (prior !== undefined) throw failureToStudyError(prior)
		if (charge === undefined) return
		const charges = [...this.#reservations.values()]
		const tokens = charges.reduce((total, entry) => total + entry.tokens, 0)
		const bytes = charges.reduce((total, entry) => total + entry.bytes, 0)
		const { label, limit } = this.#options
		const refusal = [
			{
				id: `${label} calls`,
				refused: this.#calls.remaining - this.#reservations.size < 1,
				max: limit.calls,
				consumed: this.#calls.consumed + this.#reservations.size + 1,
			},
			{
				id: `${label} tokens`,
				refused: this.#tokens.remaining - tokens < charge.tokens,
				max: limit.tokens,
				consumed: this.#tokens.consumed + tokens + charge.tokens,
			},
			{
				id: `${label} bytes`,
				refused: this.#bytes.remaining - bytes < charge.bytes,
				max: limit.bytes,
				consumed: this.#bytes.consumed + bytes + charge.bytes,
			},
		].find((entry) => entry.refused)
		if (refusal !== undefined) {
			const failure: StudyFailure = {
				cause: 'capacity',
				message: `${label} allowance cannot admit the request`,
				role: charge.role,
				stop: { layer: 'scope', id: refusal.id, max: refusal.max, consumed: refusal.consumed },
			}
			this.#options.control.fail(failure)
			throw failureToStudyError(failure)
		}
	}

	/** Reserves one request after the enclosing meter checked all scopes.
	 * @param id - The request's unique reservation identity.
	 * @param charge - Its admitted ceilings.
	 */
	reserve(id: symbol, charge: StudyCharge): void {
		if (this.#reservations.has(id)) throw new StudyError('FAULT', 'Duplicate study reservation')
		this.#reservations.set(id, { ...charge })
	}

	/** Commits known charges while retaining ceilings for missing measurements.
	 * @param id - The pending reservation identity.
	 * @param usage - The request's retained public measurements.
	 */
	settle(id: symbol, usage: StudyUsage): void {
		const charge = this.#reservations.get(id)
		if (charge === undefined) throw new StudyError('FAULT', 'Study reservation is not pending')
		this.#reservations.delete(id)
		this.#calls.consume(1)
		this.#tokens.consume(Math.min(charge.tokens, usage.tokens ?? charge.tokens))
		this.#bytes.consume(Math.min(charge.bytes, usage.bytes ?? charge.bytes))
	}

	/** Checks deadline attribution before clearing the timer. */
	close(): void {
		if (this.#closed) return
		this.#checkTime()
		this.#closed = true
		this.#listeners.abort()
		this.#timeout.clear()
	}

	#checkTime(): void {
		if (
			!this.#closed &&
			(this.#timeout.expired || performance.now() - this.#started >= this.#options.limit.duration)
		)
			this.#expire()
	}

	#expire(): void {
		this.#options.control.fail({
			cause: 'deadline',
			message: `${this.#options.label} deadline expired`,
			role: undefined,
			stop: {
				layer: 'scope',
				id: `${this.#options.label} duration`,
				max: this.#options.limit.duration,
				consumed: Math.ceil(performance.now() - this.#started),
			},
		})
	}
}
