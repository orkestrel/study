import type { StudyDriverInterface, StudySessionInterface, StudyTrial } from '@src/core'
import type { JSONValue } from '@orkestrel/contract'
import type {
	StudyProcessDriverOptions,
	StudyProcessOptions,
	StudyTrialPreparationFunction,
} from './types.js'
import type { StudyAgentTraceObserver } from '../agents/types.js'
import { StudyError } from '@src/core'
import { isFunction } from '@orkestrel/contract'
import {
	readStudyPreparedDestination,
	readStudyReplayHistory,
	validateStudyCaptureDeclaration,
} from './helpers.js'
import { isStudyExchangeDestination } from './validators.js'
import { StudyProcessSession } from './StudyProcessSession.js'

/**
 * Opens one fresh native child for each scheduled trial.
 * @example
 * ```ts
 * declare const options: StudyProcessDriverOptions
 * declare const trial: StudyTrial
 * const session = await new StudyProcessDriver(options).open(trial, new AbortController().signal)
 * await session.close()
 * ```
 */
export class StudyProcessDriver implements StudyDriverInterface {
	#options: StudyProcessOptions
	readonly #prepare: StudyTrialPreparationFunction | undefined
	readonly #observer: StudyAgentTraceObserver | undefined

	/** Owns immutable resolved launch settings.
	 * @param options - Built entry, admitted identities and exclusive scratch parent.
	 */
	constructor(options: StudyProcessDriverOptions) {
		const { prepare, observer, ...configuration } = options
		if (prepare !== undefined && !isFunction(prepare))
			throw new StudyError('CONFIG', 'Trial preparation must be callable')
		if (observer !== undefined && !isFunction(observer))
			throw new StudyError('CONFIG', 'Driver observer must be callable')
		if (options.replay !== undefined && options.keyed !== undefined)
			throw new StudyError('CONFIG', 'A prefix replay and a keyed replay are mutually exclusive')
		if (
			(options.replay?.offline === true || options.keyed?.offline === true) &&
			prepare !== undefined
		)
			throw new StudyError('CONFIG', 'Offline replay cannot prepare external resources')
		this.#options = structuredClone(configuration)
		this.#prepare = prepare
		this.#observer = observer
	}

	/** Opens isolated child state and waits for its verified readiness.
	 * @param trial - The public scheduled trial.
	 * @param signal - Authoritative parent cancellation.
	 * @param seed - The checkpoint row value the worker hands its driver; undefined opens fresh state.
	 * @returns A ready process-backed session.
	 */
	async open(
		trial: StudyTrial,
		signal: AbortSignal,
		seed?: JSONValue,
	): Promise<StudySessionInterface> {
		signal.throwIfAborted()
		const owned = structuredClone(trial)
		const destination = this.#options.exchanges?.[owned.id]
		if (this.#options.profile.record !== undefined && !isStudyExchangeDestination(destination))
			throw new StudyError('CONFIG', 'Recorded trial requires its reserved destination')
		if (this.#options.profile.record === undefined && destination !== undefined)
			throw new StudyError('CONFIG', 'Unrecorded trial cannot receive a sidecar')
		if (destination !== undefined)
			validateStudyCaptureDeclaration(destination.declaration, this.#options.profile, owned)
		if (this.#options.replay !== undefined) {
			if (destination === undefined) throw new StudyError('CONFIG', 'Replay requires a declaration')
			await readStudyReplayHistory(this.#options.replay, this.#options.profile, owned)
		}
		if (this.#options.keyed !== undefined && destination === undefined)
			throw new StudyError('CONFIG', 'Keyed replay requires a declaration')
		const prepared =
			this.#prepare === undefined
				? destination
				: readStudyPreparedDestination(
						destination,
						await this.#prepare(structuredClone(owned), signal, structuredClone(destination)),
					)
		signal.throwIfAborted()
		const session = new StudyProcessSession({
			...this.#options,
			trial: owned,
			signal,
			...(this.#observer === undefined ? {} : { observer: this.#observer }),
			...(prepared === undefined ? {} : { exchanges: { [owned.id]: prepared } }),
			...(seed === undefined ? {} : { seed: structuredClone(seed) }),
		})
		try {
			await session.start()
			return session
		} catch (error) {
			await session.close().catch(() => undefined)
			throw error
		}
	}
}
