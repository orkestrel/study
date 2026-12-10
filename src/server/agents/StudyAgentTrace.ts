import type { StudySinkInterface, StudyAgentDispatch, StudyAgentMeasurement } from '@src/core'
import type { ProviderRequest } from '@orkestrel/agent'
import type { JSONValue } from '@orkestrel/contract'
import type {
	StudyAgentRole,
	StudyAgentStage,
	StudyAgentStamp,
	StudyAgentTraceInterface,
	StudyAgentTraceMilestone,
	StudyAgentTraceOptions,
} from './types.js'
import { buildStudyAgentParts, isStudyAgentRuntime, refuseStudyOption, StudyError } from '@src/core'
import {
	isBoolean,
	isFunction,
	optionalOption,
	pickDefined,
	requiredOption,
	resolveOptions,
} from '@orkestrel/contract'
import { buildStudyAgentRevision } from './helpers.js'
import { StudyAgentTraceGoal } from './StudyAgentTraceGoal.js'

/**
 * Correlates measured Agent requests and retains their evidence across a trial's goals.
 * @example
 * ```ts
 * declare const runtime: StudyAgentRuntime
 * declare const evidence: StudySinkInterface
 * const trace = new StudyAgentTrace({ runtime, observe: true, origins: () => null })
 * trace.start('open-order')
 * trace.append('note', 'looked up the order')
 * await trace.flush(evidence)
 * ```
 */
export class StudyAgentTrace implements StudyAgentTraceInterface {
	readonly #options: StudyAgentTraceOptions
	// Dispatch identities per role; one current dispatch cannot be overtaken by another of its role
	// because the consumer awaits each request before the next of that role.
	// Each dispatch replaces the map, so a reader never sees one change in place.
	#slots: ReadonlyMap<StudyAgentRole, StudyAgentDispatch> = new Map()
	// The goal in flight; `start` binds it and its flush releases it when it settles.
	#goal: StudyAgentTraceGoal | undefined
	// The goals being flushed; a goal joins when its flush starts and leaves when the flush settles.
	readonly #flushes = new Set<StudyAgentTraceGoal>()
	#ordinal = 0
	#dispatches = 0

	/** Binds the measuring runtime and the consumer origin join.
	 * @param options - Runtime, observation switch and origin handler.
	 */
	constructor(options: StudyAgentTraceOptions) {
		const { runtime, observe } = resolveOptions(
			options,
			{
				runtime: requiredOption(isStudyAgentRuntime, { limit: 'an Agent runtime' }),
				observe: requiredOption(isBoolean),
				origins: requiredOption(isFunction, { limit: 'a function' }),
				observer: optionalOption(isFunction, { limit: 'a function' }),
			},
			{ door: 'StudyAgentTrace', refuse: refuseStudyOption },
		)
		this.#options = {
			runtime,
			observe,
			origins: options.origins,
			...pickDefined({ observer: options.observer }),
		}
	}

	/** Reports the active goal; undefined between goals. */
	get goal(): string | undefined {
		return this.#goal?.goal
	}

	/** Begins a goal's rows. Ordinals, dispatch numbers and role identities continue from earlier goals.
	 * @param goal - The goal whose rows follow.
	 * @throws StudyError - Thrown with code `CONFIG` when a goal is already active; the active goal and its rows stay unchanged.
	 */
	start(goal: string): void {
		if (this.#goal !== undefined) throw new StudyError('CONFIG', 'Trace goal is already active')
		this.#goal = new StudyAgentTraceGoal(goal)
	}

	/** Retains one domain row for the active goal, whether or not observation is enabled; a row outside a goal is dropped.
	 * @param event - The evidence event name.
	 * @param value - The JSON evidence value.
	 */
	append(event: string, value: JSONValue): void {
		const goal = this.#goal
		if (goal === undefined) return
		goal.append(event, value)
		this.#notify({ event: 'append', goal: goal.goal, name: event })
	}

	/** Appends the retained rows in order, including rows added during the flush, and ends the goal even when custody refuses a row.
	 * @param evidence - The sink that takes custody of each row.
	 * @returns Completion after every row is appended; immediately when no goal is active.
	 * @throws StudyError - Thrown with code `CONFIG` when another flush is pending; the pending flush is untouched.
	 */
	async flush(evidence: StudySinkInterface): Promise<void> {
		const goal = this.#goal
		if (goal === undefined) return
		if (this.#flushes.size !== 0) throw new StudyError('CONFIG', 'Trace flush is already pending')
		// The goal joins the registry before the sink can run, so a sink that re-enters `flush` meets it.
		this.#flushes.add(goal)
		try {
			for (const row of goal.rows) await evidence.append(row)
		} finally {
			this.#goal = undefined
			this.#flushes.delete(goal)
		}
	}

	/** Retains a dispatching agent request's measurement, names it for the wire request that follows, and records its estimate.
	 * @param measurement - The explicit size measurement.
	 * @param request - The exact pre-encoding request.
	 */
	record(measurement: StudyAgentMeasurement, request: ProviderRequest): void {
		const goal = this.#observed()
		if (goal === undefined) return
		const dispatch = this.#number('agent', request, measurement)
		goal.append('estimate', {
			estimate: measurement.estimate,
			projected: measurement.projected ?? null,
			revision: dispatch.revision ?? null,
			dispatch: dispatch.id,
		})
		this.#notify({
			event: 'record',
			goal: goal.goal,
			dispatch: dispatch.id,
			estimate: measurement.estimate,
			projected: measurement.projected,
		})
	}

	/** Takes one synchronous measurement row; the goal's flush appends it, failure included.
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
	): StudyAgentStamp | undefined {
		const goal = this.#observed()
		if (goal === undefined) return undefined
		const ordinal = ++this.#ordinal
		const revision = buildStudyAgentRevision(request) ?? null
		goal.append('context', {
			stage,
			role,
			ordinal,
			revision,
			estimate: measurement.estimate,
			projected: measurement.projected ?? null,
			...(dispatch === undefined ? {} : { dispatch }),
			parts: buildStudyAgentParts(this.#options.runtime.measureRequest(request)),
			origins: this.#options.origins(request.messages),
		})
		return { ordinal, revision }
	}

	/** Numbers a request about to be dispatched and retains it as its role's current dispatch; does nothing unless observing.
	 * @param role - The responsibility dispatching.
	 * @param request - The exact pre-encoding request.
	 * @param measurement - The explicit size measurement.
	 */
	dispatch(
		role: StudyAgentRole,
		request: ProviderRequest,
		measurement: StudyAgentMeasurement,
	): void {
		if (this.#observed() === undefined) return
		this.#number(role, request, measurement)
	}

	/** Reads the role's current dispatch identity for the wire request that follows it.
	 * @param role - The responsibility dispatching.
	 * @returns The dispatch id and revision; undefined before any observed dispatch of the role.
	 */
	canonical(role: StudyAgentRole): StudyAgentDispatch | undefined {
		return this.#slots.get(role)
	}

	// Reads the active goal only while observation is enabled.
	#observed(): StudyAgentTraceGoal | undefined {
		return this.#options.observe ? this.#goal : undefined
	}

	// Numbers the dispatch, retains its context row and makes it the role's current identity.
	#number(
		role: StudyAgentRole,
		request: ProviderRequest,
		measurement: StudyAgentMeasurement,
	): StudyAgentDispatch {
		const id = ++this.#dispatches
		const stamp = this.measure('dispatch', role, request, measurement, id)
		const dispatch = Object.freeze({ id, revision: stamp?.revision ?? undefined })
		this.#slots = new Map([...this.#slots, [role, dispatch]])
		return dispatch
	}

	#notify(milestone: StudyAgentTraceMilestone): void {
		try {
			this.#options.observer?.(milestone)
		} catch {
			/* Trace observer faults never alter custody retention. */
		}
	}
}
