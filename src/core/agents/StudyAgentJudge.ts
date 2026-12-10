import type { JudgeInterface, JudgeRequest, JudgeResult } from '@orkestrel/agent'
import type { StudyAgentJudgeOptions, StudyLatchInterface } from './types.js'
import { requiredOption, resolveOptions } from '@orkestrel/contract'
import { refuseStudyOption } from '../helpers.js'
import { isStudyLatch } from './validators.js'

/**
 * Latches a real judge's failure before an enclosing runtime can treat it as absent.
 * @example
 * ```ts
 * declare const judge: JudgeInterface
 * declare const latch: StudyLatchInterface
 * new StudyAgentJudge(judge, { latch }).model === judge.model // true
 * ```
 */
export class StudyAgentJudge implements JudgeInterface {
	readonly #judge: JudgeInterface
	readonly #latch: StudyLatchInterface

	/** Binds a real public judge to the trial's failure owner.
	 * @param judge - The admitted judge every question is delegated to.
	 * @param options - The failure owner that retains the first operational failure.
	 * @throws StudyError - Thrown with code `CONFIG` when the failure owner is absent or lacks `check` or `fail`.
	 */
	constructor(judge: JudgeInterface, options: StudyAgentJudgeOptions) {
		const resolved = resolveOptions(
			options,
			{ latch: requiredOption(isStudyLatch, { limit: 'a failure latch with check and fail' }) },
			{ door: 'StudyAgentJudge', refuse: refuseStudyOption },
		)
		this.#judge = judge
		this.#latch = resolved.latch
	}

	/** Reports the delegate's trace label. */
	get id(): string {
		return this.#judge.id
	}

	/** Reports the delegate's backend name. */
	get name(): string {
		return this.#judge.name
	}

	/** Reports the delegate's model identity. */
	get model(): string {
		return this.#judge.model
	}

	/** Refuses dispatch after a retained failure and retains a thrown failure with its identity.
	 * @param request - The real classification request.
	 * @param signal - The caller's cancellation.
	 * @returns The unmodified judge result.
	 */
	async ask(request: JudgeRequest, signal: AbortSignal): Promise<JudgeResult> {
		this.#latch.check()
		try {
			return await this.#judge.ask(request, signal)
		} catch (error) {
			this.#latch.fail(error)
			throw error
		}
	}
}
