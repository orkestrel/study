import type { StudyAgentPlan, StudyAgentResponse, StudyAgentScriptGoalInterface } from './types.js'

/**
 * Serves one goal's owned response sequence in declared order.
 * @example
 * ```ts
 * declare const plan: StudyAgentPlan
 * const goal = new StudyAgentScriptGoal(plan)
 * goal.take() === plan.responses[0] // true
 * ```
 */
export class StudyAgentScriptGoal implements StudyAgentScriptGoalInterface {
	readonly #plan: StudyAgentPlan
	#cursor = 0

	/** Binds one goal's owned plan.
	 * @param plan - The validated plan whose response snapshot the provider owns.
	 */
	constructor(plan: StudyAgentPlan) {
		this.#plan = plan
	}

	/** Reports the goal's owned plan. */
	get plan(): StudyAgentPlan {
		return this.#plan
	}

	/** Takes the next declared response and advances past it.
	 * @returns The response; undefined after the sequence is exhausted, which it then stays.
	 */
	take(): StudyAgentResponse | undefined {
		const response = this.#plan.responses[this.#cursor]
		if (response !== undefined) this.#cursor++
		return response
	}
}
