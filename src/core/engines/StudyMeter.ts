import type { StudyCharge, StudyFailure, StudyTicketInterface, StudyUsage } from '../types.js'
import type { StudyMeterEvent, StudyMeterInterface, StudyMeterOptions } from './types.js'
import { StudyError } from '../errors.js'
import { isStudyLimit, isStudyRole } from '../validators.js'
import { failureToStudyError } from './helpers.js'
import { StudyRequest } from './StudyRequest.js'

/**
 * Admits request ceilings across every enclosing scope before dispatch.
 * @example
 * ```ts
 * const control = new StudyControl()
 * const limit = { duration: 1000, calls: 4, tokens: 100, bytes: 100 }
 * const scope = new StudyScope({ limit, control, label: 'Goal' })
 * const meter = new StudyMeter({ request: { ...limit, calls: 1 }, scopes: [scope], control })
 * const ticket = meter.admit({ role: 'agent', tokens: 10, bytes: 10 })
 * ticket.finish({ role: 'agent', calls: 1, tokens: 8, bytes: 6, duration: 5 })
 * meter.close()
 * ```
 */
export class StudyMeter implements StudyMeterInterface {
	#options: StudyMeterOptions
	readonly #tickets = new Set<symbol>()
	#usage: readonly StudyUsage[] = []
	#closed = false

	/** Holds the goal's shared admission scopes.
	 * @param options - Request bound, enclosing scopes, and shared failure owner.
	 */
	constructor(options: StudyMeterOptions) {
		if (
			!isStudyLimit(options.request) ||
			options.request.calls !== 1 ||
			options.scopes.length === 0
		)
			throw new StudyError('CONFIG', 'Invalid request admission bounds')
		this.#options = { ...options, request: { ...options.request }, scopes: [...options.scopes] }
	}

	get signal(): AbortSignal {
		return this.#options.control.signal
	}
	get usage(): readonly StudyUsage[] {
		return Object.freeze([...this.#usage])
	}

	/** Reserves one request atomically across all enclosing allowances.
	 * @param charge - Safe integer token and byte ceilings with the request's role.
	 * @returns A request ticket that must settle before the goal completes.
	 * @throws Thrown before dispatch if the request exceeds available capacity.
	 */
	admit(charge: StudyCharge): StudyTicketInterface {
		if (this.#closed) throw new StudyError('FAULT', 'Study meter is closed')
		if (this.#options.control.failure !== undefined)
			throw failureToStudyError(this.#options.control.failure)
		if (
			!isStudyRole(charge.role) ||
			!Number.isSafeInteger(charge.tokens) ||
			charge.tokens < 0 ||
			!Number.isSafeInteger(charge.bytes) ||
			charge.bytes < 0
		) {
			const failure: StudyFailure = {
				cause: 'infrastructure',
				message: 'Request admission requires safe nonnegative ceilings',
				role: undefined,
				stop: undefined,
			}
			this.#options.control.fail(failure)
			throw failureToStudyError(failure)
		}
		const { request } = this.#options
		if (charge.tokens > request.tokens || charge.bytes > request.bytes) {
			const tokens = charge.tokens > request.tokens
			const failure: StudyFailure = {
				cause: 'capacity',
				message: 'Request ceiling exceeds the request allowance',
				role: charge.role,
				stop: {
					layer: 'scope',
					id: tokens ? 'Request tokens' : 'Request bytes',
					max: tokens ? request.tokens : request.bytes,
					consumed: tokens ? charge.tokens : charge.bytes,
				},
			}
			this.#options.control.fail(failure)
			throw failureToStudyError(failure)
		}
		for (const scope of this.#options.scopes) scope.check(charge)
		const id = Symbol('request')
		for (const scope of this.#options.scopes) scope.reserve(id, charge)
		this.#tickets.add(id)
		this.#notify({ event: 'admit', charge: { ...charge } })
		return new StudyRequest({
			charge,
			duration: this.#options.request.duration,
			control: this.#options.control,
			settle: (usage, failure) => {
				for (const scope of this.#options.scopes) scope.settle(id, usage)
				this.#tickets.delete(id)
				this.#usage = [...this.#usage, usage]
				this.#notify({ event: 'settle', usage, failure })
			},
		})
	}

	/** Refuses unfinished requests before closing a goal's admission boundary. */
	close(): void {
		if (this.#closed) return
		this.#closed = true
		if (this.#tickets.size > 0)
			this.#options.control.fail({
				cause: 'infrastructure',
				message: 'Goal completed with unsettled requests',
				role: undefined,
				stop: undefined,
			})
	}

	#notify(event: StudyMeterEvent): void {
		try {
			this.#options.observer?.(event)
		} catch {
			/* Meter observer faults never alter request admission or settlement. */
		}
	}
}
