import type {
	StudyAttempt,
	StudyFailure,
	StudyGoal,
	StudyObservation,
	StudyProduct,
	StudyScenario,
	StudySeriesEvent,
	StudySeriesOptions,
	StudySeriesResult,
	StudySeriesStatus,
	StudySeriesWager,
	StudySessionInterface,
	StudySinkInterface,
	StudyTrial,
	StudyWager,
} from '../types.js'
import type { StudyMeterEvent, StudyScopeInterface } from './types.js'
import { Budget } from '@orkestrel/budget'
import {
	attempt,
	canonicalStringify,
	cloneJSONValue,
	holds,
	isArray,
	isRecord,
} from '@orkestrel/contract'
import { STUDY_WAGER_ALPHA, STUDY_WAGER_START } from '../constants.js'
import { isStudyError, StudyError } from '../errors.js'
import { advanceStudyWager, buildStudySchedule, filterStudySchedule } from '../helpers.js'
import {
	isStudyAllowance,
	isStudyProduct,
	isStudySeriesBudget,
	isStudyUsage,
	isStudyWager,
	isStudyWagerOptions,
} from '../validators.js'
import { computeStudyOutputStop, readStudyFailure } from './helpers.js'
import { StudyControl } from './StudyControl.js'
import { StudyDeadline } from './StudyDeadline.js'
import { StudyMeter } from './StudyMeter.js'
import { StudyScope } from './StudyScope.js'
import { StudyTrialLease } from './StudyTrialLease.js'

/**
 * Executes a frozen serial study schedule with finite admission and sticky failures.
 * @example
 * ```ts
 * declare const options: StudySeriesOptions
 * const series = new StudySeries({ ...options, budget: { trials: 1 } })
 * const attempts = await series.execute()
 * attempts.length === series.result?.attempts.length // true
 * ```
 */
export class StudySeries {
	#options: StudySeriesOptions
	#executed = false
	#result: StudySeriesResult | undefined

	/** Owns the declared inputs while retaining the concrete driver and custody store.
	 * @param options - Frozen manifest, concrete adapters, and parent cancellation.
	 */
	constructor(options: StudySeriesOptions) {
		this.#options = { ...options, manifest: structuredClone(options.manifest) }
	}

	/** Reports the terminal group result after `execute` finishes. */
	get result(): StudySeriesResult | undefined {
		return this.#result
	}

	/** Runs scheduled pending trials inside optional budget, resume, and wager bounds, retaining explicit unexecuted observations after failure.
	 * Custody rejection leaves the run unsealed; callers must seal only a fulfilled execution.
	 * @returns Ordered terminal attempts without task success labels.
	 * @throws Thrown when configuration is invalid or custody operations fail or time out.
	 */
	async execute(): Promise<readonly StudyAttempt[]> {
		if (this.#executed) throw new StudyError('CONFIG', 'Study series can execute only once')
		this.#executed = true
		const manifest = this.#options.manifest
		const expected = filterStudySchedule(
			buildStudySchedule(manifest.definition, manifest.scenarios),
			manifest.selection?.trial,
		)
		if (
			!isStudyAllowance(manifest.bounds) ||
			canonicalStringify(expected) !== canonicalStringify(manifest.schedule)
		)
			throw new StudyError('CONFIG', 'Study manifest schedule or bounds are invalid')
		const budgetSnapshot = attempt(() =>
			this.#options.budget === undefined
				? undefined
				: isRecord(this.#options.budget)
					? { ...this.#options.budget }
					: false,
		)
		if (!budgetSnapshot.success || budgetSnapshot.value === false)
			throw new StudyError('CONFIG', 'Study series budget is invalid')
		const budget: unknown = budgetSnapshot.value
		if (budget !== undefined && !isStudySeriesBudget(budget))
			throw new StudyError('CONFIG', 'Study series budget is invalid')
		const wagerInput = this.#options.wager
		if (
			wagerInput !== undefined &&
			(!isRecord(wagerInput) ||
				typeof wagerInput.observe !== 'function' ||
				(wagerInput.notify !== undefined && typeof wagerInput.notify !== 'function'))
		)
			throw new StudyError('CONFIG', 'Study wager configuration is invalid')
		const optionsSnapshot = attempt(() =>
			wagerInput?.options === undefined
				? undefined
				: isRecord(wagerInput.options)
					? { ...wagerInput.options }
					: false,
		)
		if (!optionsSnapshot.success || optionsSnapshot.value === false)
			throw new StudyError('CONFIG', 'Study wager configuration is invalid')
		const wagerOptions: unknown = optionsSnapshot.value
		if (wagerOptions !== undefined && !isStudyWagerOptions(wagerOptions))
			throw new StudyError('CONFIG', 'Study wager configuration is invalid')
		const initialSnapshot = attempt(() =>
			wagerInput?.initial === undefined
				? undefined
				: isRecord(wagerInput.initial)
					? { ...wagerInput.initial }
					: false,
		)
		if (!initialSnapshot.success || initialSnapshot.value === false)
			throw new StudyError('CONFIG', 'Study wager configuration is invalid')
		const initialValue: unknown = initialSnapshot.value
		if (initialValue !== undefined && !isStudyWager(initialValue))
			throw new StudyError('CONFIG', 'Study wager configuration is invalid')
		const wagerConfig: StudySeriesWager | undefined =
			wagerInput === undefined
				? undefined
				: {
						observe: wagerInput.observe,
						...(wagerOptions === undefined ? {} : { options: wagerOptions }),
						...(initialValue === undefined ? {} : { initial: Object.freeze(initialValue) }),
						...(wagerInput.notify === undefined ? {} : { notify: wagerInput.notify }),
					}
		const alpha = wagerOptions?.alpha ?? STUDY_WAGER_ALPHA
		if (initialValue !== undefined && !initialValue.stopped && initialValue.wealth >= 1 / alpha)
			throw new StudyError('CONFIG', 'Study wager state cannot stay unstopped at or over 1 / alpha')
		const resumedById = this.#validateResume(this.#options.resume)
		if (
			this.#options.resume !== undefined &&
			initialValue !== undefined &&
			initialValue.observations > resumedById.size
		)
			throw new StudyError('CONFIG', 'Resumed study wager exceeds resumed completed trials')
		const control = new StudyControl(this.#options.signal)
		const scope = new StudyScope({ limit: manifest.bounds.series, control, label: 'Series' })
		const deadline = new StudyDeadline({
			duration: manifest.bounds.request.duration,
			label: 'Custody or cleanup',
		})
		const output = new Budget({
			id: 'Series output',
			max: manifest.bounds.series.bytes,
			consumer: (bytes: number) => bytes,
		})
		const started = performance.now()
		const goals = manifest.schedule.reduce((total, trial) => {
			const scenario = manifest.scenarios.find((entry) => entry.id === trial.scenario)
			return total + (scenario?.goals.length ?? 0)
		}, 0)
		this.#emit({
			event: 'start',
			study: manifest.definition.name,
			total: manifest.schedule.length,
			goals,
		})
		const initialWager =
			wagerConfig === undefined ? undefined : (wagerConfig.initial ?? STUDY_WAGER_START)
		const steps: Array<{
			readonly trial: StudyTrial
			readonly category: 'resumed' | 'executed' | 'budget-exhausted' | 'early-stopped'
			readonly attempt: StudyAttempt | undefined
			readonly wager: StudyWager | undefined
		}> = []
		try {
			for (const [index, trial] of manifest.schedule.entries()) {
				const priorStep = steps[steps.length - 1]
				const currentWager = priorStep === undefined ? initialWager : priorStep.wager
				const priorStopped =
					priorStep?.category === 'early-stopped' || currentWager?.stopped === true
				const priorBudgeted = priorStep?.category === 'budget-exhausted'
				const executedCount = steps.filter((step) => step.category === 'executed').length
				const priorAttempt = resumedById.get(trial.id)
				if (priorAttempt !== undefined) {
					steps.push(
						Object.freeze({
							trial,
							category: 'resumed',
							attempt: priorAttempt,
							wager: currentWager,
						}),
					)
					continue
				}
				const failed = control.failure !== undefined
				if (!failed && priorStopped) {
					steps.push(
						Object.freeze({
							trial,
							category: 'early-stopped',
							attempt: undefined,
							wager: currentWager,
						}),
					)
					continue
				}
				if (
					!failed &&
					(priorBudgeted ||
						(budget?.trials !== undefined && executedCount >= budget.trials) ||
						(budget?.duration !== undefined &&
							executedCount > 0 &&
							performance.now() - started >= budget.duration))
				) {
					steps.push(
						Object.freeze({
							trial,
							category: 'budget-exhausted',
							attempt: undefined,
							wager: currentWager,
						}),
					)
					continue
				}
				const recorded = await this.#executeTrial(trial, index, control, scope, output, deadline)
				const nextWager = this.#stepWager(wagerConfig, currentWager, recorded, index)
				steps.push(
					Object.freeze({
						trial,
						category: 'executed',
						attempt: recorded,
						wager: nextWager,
					}),
				)
			}
		} finally {
			const attempts = steps.flatMap((step) => (step.attempt === undefined ? [] : [step.attempt]))
			const completed = attempts.filter((entry) => entry.failure === undefined).length
			this.#emit({
				event: 'done',
				total: manifest.schedule.length,
				completed,
				failed: attempts.length - completed,
				duration: Math.ceil(performance.now() - started),
			})
			scope.close()
			control.close()
		}
		const attempts = Object.freeze(
			steps.flatMap((step) => (step.attempt === undefined ? [] : [step.attempt])),
		)
		const executed = Object.freeze(
			steps.filter((step) => step.category === 'executed').map((step) => step.trial),
		)
		const resumed = Object.freeze(
			steps.filter((step) => step.category === 'resumed').map((step) => step.trial),
		)
		const pending = Object.freeze(
			steps
				.filter((step) => step.category === 'early-stopped' || step.category === 'budget-exhausted')
				.map((step) => step.trial),
		)
		const finalWager = steps.reduce<StudyWager | undefined>(
			(_latest, step) => step.wager,
			initialWager,
		)
		const status: StudySeriesStatus = attempts.some((entry) => entry.failure !== undefined)
			? 'operational-failure'
			: pending.length > 0 && steps.some((step) => step.category === 'early-stopped')
				? 'early-stopped'
				: pending.length > 0
					? 'budget-exhausted'
					: 'completed'
		this.#result = Object.freeze({
			status,
			attempts,
			executed,
			resumed,
			pending,
			wager: finalWager,
		})
		return attempts
	}

	#stepWager(
		wagerConfig: StudySeriesWager | undefined,
		currentWager: StudyWager | undefined,
		recorded: StudyAttempt,
		index: number,
	): StudyWager | undefined {
		if (wagerConfig === undefined || currentWager === undefined || recorded.failure !== undefined)
			return currentWager
		const observed = attempt(() => wagerConfig.observe(recorded, index))
		if (!observed.success || observed.value === undefined) return currentWager
		const sample = observed.value
		const advanced = attempt(() => advanceStudyWager(currentWager, sample, wagerConfig.options))
		if (!advanced.success) return currentWager
		attempt(() => wagerConfig.notify?.(advanced.value, recorded))
		return advanced.value
	}

	#validateResume(resume: readonly StudyAttempt[] | undefined): ReadonlyMap<string, StudyAttempt> {
		if (resume === undefined) return new Map()
		if (!isArray(resume)) throw new StudyError('CONFIG', 'Study resume list must be an array')
		const schedule = new Map(this.#options.manifest.schedule.map((trial) => [trial.id, trial]))
		const scenarios = new Map(
			this.#options.manifest.scenarios.map((scenario) => [scenario.id, scenario]),
		)
		const pairs = resume.map((candidate) => {
			const cloned = attempt(() => structuredClone(candidate))
			if (!cloned.success) throw new StudyError('CONFIG', 'Resumed study attempt is invalid')
			const snapshot = cloned.value
			if (
				!holds(
					() =>
						isRecord(snapshot) && isRecord(snapshot.trial) && typeof snapshot.trial.id === 'string',
				)
			)
				throw new StudyError('CONFIG', 'Resumed study attempt is invalid')
			const scheduled = schedule.get(snapshot.trial.id)
			const scenario = scenarios.get(scheduled?.scenario ?? '')
			const valid = holds(
				() =>
					scheduled !== undefined &&
					scenario !== undefined &&
					canonicalStringify(snapshot.trial) === canonicalStringify(scheduled) &&
					snapshot.executed === true &&
					snapshot.failure === undefined &&
					typeof snapshot.duration === 'number' &&
					Number.isSafeInteger(snapshot.duration) &&
					snapshot.duration >= 0 &&
					isArray(snapshot.observations) &&
					snapshot.observations.length === scenario.goals.length &&
					snapshot.observations.every(
						(observation, goalIndex) =>
							isRecord(observation) &&
							observation.goal === scenario.goals[goalIndex]?.id &&
							observation.executed === true &&
							observation.failure === undefined &&
							typeof observation.duration === 'number' &&
							Number.isSafeInteger(observation.duration) &&
							observation.duration >= 0 &&
							isArray(observation.usage) &&
							observation.usage.every(isStudyUsage) &&
							isStudyProduct(observation.product),
					),
			)
			if (!valid || scheduled === undefined)
				throw new StudyError(
					'CONFIG',
					`Resumed study attempt is invalid or foreign: ${snapshot.trial.id}`,
				)
			return [scheduled.id, Object.freeze({ ...snapshot, failure: undefined })] as const
		})
		const result = new Map(pairs)
		if (result.size !== pairs.length)
			throw new StudyError('CONFIG', 'Resumed study attempts repeat a scheduled trial')
		return result
	}

	async #executeTrial(
		trial: StudyTrial,
		index: number,
		control: StudyControl,
		series: StudyScope,
		output: Budget<number>,
		deadline: StudyDeadline,
	): Promise<StudyAttempt> {
		const started = performance.now()
		const scenario = this.#options.manifest.scenarios.find((entry) => entry.id === trial.scenario)
		if (scenario === undefined) throw new StudyError('CONFIG', 'Scheduled scenario is absent')
		this.#emit({
			event: 'trial',
			trial,
			index,
			total: this.#options.manifest.schedule.length,
			state: 'start',
			duration: undefined,
			failure: undefined,
		})
		const prior = control.failure
		const lease = new StudyTrialLease(trial, this.#options, control, series, deadline)
		const executed = await this.#executeGoals(trial, scenario, lease, control, series, output)
		const cleanup = await this.#release(lease, control, series)
		const failure = control.failure
		const observations: readonly StudyObservation[] = [
			...executed,
			...scenario.goals.slice(executed.length).map((goal): StudyObservation => {
				const unexecuted: StudyFailure =
					failure === undefined
						? {
								cause: 'infrastructure',
								message: 'Goal unexecuted because the trial did not open',
								role: undefined,
								stop: undefined,
							}
						: { ...failure, message: `Goal unexecuted: ${failure.message}` }
				return Object.freeze({
					goal: goal.id,
					product: undefined,
					failure: unexecuted,
					usage: Object.freeze([]),
					duration: 0,
					executed: false,
				})
			}),
		]
		const recorded: StudyAttempt = Object.freeze({
			trial,
			observations: Object.freeze(observations),
			failure:
				cleanup !== undefined &&
				failure !== undefined &&
				(prior !== undefined || failure.message !== cleanup.message)
					? { ...failure, message: `${failure.message}; cleanup: ${cleanup.message}` }
					: failure,
			duration: Math.ceil(performance.now() - started),
			// The trial entered execution unless it inherited a terminal series failure at its
			// boundary. This does not claim that driver.open ran.
			executed: prior === undefined,
		})
		try {
			await deadline.wait(this.#options.store.finish(recorded))
			if (recorded.failure === undefined) series.check()
		} catch (error) {
			control.fail(readStudyFailure(error))
			const custody = control.failure ?? readStudyFailure(error)
			throw new StudyError('CUSTODY', custody.message, custody)
		}
		this.#emit({
			event: 'trial',
			trial,
			index,
			total: this.#options.manifest.schedule.length,
			state: 'finish',
			duration: recorded.duration,
			failure: recorded.failure,
		})
		return recorded
	}

	// Opens the lease and executes each goal while the trial stays open; a custody refusal releases the lease before it propagates.
	async #executeGoals(
		trial: StudyTrial,
		scenario: StudyScenario,
		lease: StudyTrialLease,
		control: StudyControl,
		series: StudyScope,
		output: Budget<number>,
	): Promise<readonly StudyObservation[]> {
		const observations: StudyObservation[] = []
		try {
			await lease.open()
			const trialOutput = new Budget({
				id: 'Trial output',
				max: this.#options.manifest.bounds.trial.bytes,
				consumer: (bytes: number) => bytes,
			})
			for (const [index, goal] of scenario.goals.entries()) {
				const { session, scope, evidence } = lease
				if (
					control.failure !== undefined ||
					session === undefined ||
					scope === undefined ||
					evidence === undefined
				)
					break
				series.check()
				scope.check()
				this.#emit({
					event: 'goal',
					trial,
					goal: goal.id,
					index,
					total: scenario.goals.length,
					state: 'start',
					duration: undefined,
					usage: undefined,
					failure: undefined,
				})
				const observation = await this.#executeGoal(
					trial,
					goal,
					session,
					evidence,
					control,
					[scope, series],
					[trialOutput, output],
				)
				observations.push(observation)
				this.#emit({
					event: 'goal',
					trial,
					goal: goal.id,
					index,
					total: scenario.goals.length,
					state: 'finish',
					duration: observation.duration,
					usage: observation.usage,
					failure: observation.failure,
				})
			}
		} catch (error) {
			if (isStudyError(error) && error.code === 'CUSTODY') {
				await this.#release(lease, control, series)
				throw error
			}
			control.fail(readStudyFailure(error))
		}
		return observations
	}

	// Closes the lease, then rechecks the series ceiling, and returns the lease's cleanup failure.
	async #release(
		lease: StudyTrialLease,
		control: StudyControl,
		series: StudyScope,
	): Promise<StudyFailure | undefined> {
		const cleanup = await lease.close()
		try {
			series.check()
		} catch (error) {
			control.fail(readStudyFailure(error))
		}
		return cleanup
	}

	async #executeGoal(
		trial: StudyTrial,
		goal: StudyGoal,
		session: StudySessionInterface,
		evidence: StudySinkInterface,
		control: StudyControl,
		parents: readonly StudyScope[],
		outputs: ReadonlyArray<Budget<number>>,
	): Promise<StudyObservation> {
		const started = performance.now()
		const bounds = this.#options.manifest.bounds
		const scope = new StudyScope({ limit: bounds.goal, control, label: 'Goal' })
		const scopes = [scope, ...parents]
		const meter = new StudyMeter({
			request: bounds.request,
			scopes,
			control,
			observer: (event) => this.#observeMeter(trial, goal.id, event, scopes),
		})
		const product = await this.#produce(
			goal,
			session,
			evidence,
			control,
			scope,
			meter,
			parents,
			outputs,
		)
		return Object.freeze({
			goal: goal.id,
			product,
			failure: control.failure,
			usage: meter.usage,
			duration: Math.ceil(performance.now() - started),
			executed: true,
		})
	}

	// Runs one goal and closes its meter and scope; a late check failure leaves the retained product in place.
	async #produce(
		goal: StudyGoal,
		session: StudySessionInterface,
		evidence: StudySinkInterface,
		control: StudyControl,
		scope: StudyScope,
		meter: StudyMeter,
		parents: readonly StudyScope[],
		outputs: ReadonlyArray<Budget<number>>,
	): Promise<StudyProduct | undefined> {
		const bounds = this.#options.manifest.bounds
		try {
			const value: unknown = await control.wait(
				session.execute(goal, { signal: control.signal, meter, evidence }),
			)
			if (!isStudyProduct(value))
				throw new StudyError('FAULT', 'Driver returned no valid study product')
			const candidate = Object.freeze({
				value: cloneJSONValue(value.value),
				partial: value.partial,
			})
			const bytes = new TextEncoder().encode(JSON.stringify(candidate.value)).byteLength
			const stop = computeStudyOutputStop(bytes, bounds.goal.bytes, outputs)
			const product = stop === undefined ? candidate : undefined
			try {
				for (const parent of parents) parent.check()
				scope.check()
				if (stop !== undefined) {
					control.fail({
						cause: 'capacity',
						message: 'Study product exceeded its output allowance',
						role: undefined,
						stop,
					})
				} else for (const budget of outputs) budget.consume(bytes)
			} catch (error) {
				control.fail(readStudyFailure(error))
			}
			return product
		} catch (error) {
			control.fail(readStudyFailure(error))
			return undefined
		} finally {
			meter.close()
			scope.close()
		}
	}

	#observeMeter(
		trial: StudyTrial,
		goal: string,
		event: StudyMeterEvent,
		scopes: readonly StudyScopeInterface[],
	): void {
		if (event.event === 'admit') {
			this.#emit({
				event: 'exchange',
				trial,
				goal,
				role: event.charge.role,
				state: 'start',
				tokens: event.charge.tokens,
				bytes: event.charge.bytes,
				duration: undefined,
				replayed: undefined,
				failure: undefined,
			})
			return
		}
		this.#emit({
			event: 'exchange',
			trial,
			goal,
			role: event.usage.role,
			state: 'finish',
			tokens: event.usage.tokens,
			bytes: event.usage.bytes,
			duration: event.usage.duration,
			replayed: event.usage.replayed,
			failure: event.failure,
		})
		for (const scope of scopes) {
			const remaining = scope.remaining
			this.#emit({
				event: 'budget',
				trial,
				goal,
				label: scope.label,
				calls: remaining.calls,
				tokens: remaining.tokens,
				bytes: remaining.bytes,
				duration: remaining.duration,
			})
		}
	}

	#emit(event: StudySeriesEvent): void {
		try {
			this.#options.observer?.(event)
		} catch {
			/* Observer faults never alter execution custody. */
		}
	}
}
