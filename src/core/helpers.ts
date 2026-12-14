import type {
	StudyBootstrap,
	StudyBootstrapOptions,
	StudyCluster,
	StudyDefinition,
	StudyAssessment,
	StudyCriterion,
	StudyGoal,
	StudyJudgment,
	StudyLabelSheet,
	StudyManifest,
	StudyPermutation,
	StudyPermutationOptions,
	StudyProfile,
	StudyRange,
	StudyRubric,
	StudyScenario,
	StudyScore,
	StudyStop,
	StudyTrial,
	StudyWager,
	StudyWagerOptions,
} from './types.js'
import type { JSONValue, OptionFault } from '@orkestrel/contract'
import {
	attempt,
	defaultOption,
	holds,
	canonicalStringify,
	isArray,
	isBoolean,
	isFiniteNumber,
	isNonEmptyString,
	isNumber,
	isObject,
	isRecord,
	isSafeInteger,
	isString,
	optionalOption,
	optionFaultToError,
	resolveOptions,
	seededRandom,
} from '@orkestrel/contract'
import {
	STUDY_BOOTSTRAP_CONFIDENCE,
	STUDY_BOOTSTRAP_RESAMPLES,
	STUDY_BOOTSTRAP_SEED,
	STUDY_CLUSTER_UNIT,
	STUDY_PERMUTATION_DRAWS,
	STUDY_PERMUTATION_SEED,
	STUDY_WAGER_ALPHA,
	STUDY_WAGER_RATE,
} from './constants.js'
import { StudyError } from './errors.js'
import {
	isStudyClusterUnit,
	isStudyConfidence,
	isStudyDefinition,
	isStudyDraws,
	isStudyAssessment,
	isStudyProfile,
	isStudyResamples,
	isStudyRubric,
	isStudyScenario,
	isStudySeed,
	isStudyTimestamp,
	isStudyWager,
	isStudyWagerOptions,
} from './validators.js'

/**
 * Maps one refused constructor option to the study `CONFIG` error.
 * @remarks
 * Pass it as the `refuse` handler of `resolveOptions` so every option bag refuses with a
 * `StudyError` whose message names the failing option path and its limit.
 * @param fault - The option fault the resolver reports
 * @returns A `StudyError` with code `CONFIG` carrying the fault's description
 * @example
 * ```ts
 * refuseStudyOption({ reason: 'missing', path: ['latch'], key: 'latch' }).code // 'CONFIG'
 * ```
 */
export function refuseStudyOption(fault: OptionFault): StudyError {
	return new StudyError('CONFIG', optionFaultToError(fault).message)
}

/**
 * Copies the own entries of a record that hold a value, in their original order.
 * @param value - The record whose undefined entries are absent declarations
 * @returns A fresh record without the undefined entries
 * @example
 * ```ts
 * omitStudyAbsent({ model: 'subject', judge: undefined }) // { model: 'subject' }
 * ```
 */
export function omitStudyAbsent(value: object): Readonly<Record<string, unknown>> {
	return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined))
}

/**
 * Lists what a judgment's shape cannot express: unique references and evidence behind a verdict.
 * @param judgment - A judgment its contract accepted
 * @param path - The judgment's dotted path in its document
 * @returns One line per fault, each naming its path
 * @example
 * ```ts
 * scanStudyJudgmentFaults({ trial: 't', criterion: 'c', verdict: 'achieved', method: 'state', reason: 'Saw it', references: [] }, 'judgments.0')
 * // ['judgments.0.references: a verdict needs evidence']
 * ```
 */
export function scanStudyJudgmentFaults(judgment: StudyJudgment, path: string): readonly string[] {
	return [
		...(new Set(judgment.references).size === judgment.references.length
			? []
			: [`${path}.references: repeats a reference`]),
		...(judgment.verdict === 'unknown' || judgment.references.length > 0
			? []
			: [`${path}.references: a verdict needs evidence`]),
	]
}

/**
 * Lists what a rubric's shape cannot express: unique criterion ids.
 * @param rubric - A rubric its contract accepted
 * @returns One line per repeated id, naming its path
 * @example
 * ```ts
 * scanStudyRubricFaults({ version: '1', criteria: [] }) // []
 * ```
 */
export function scanStudyRubricFaults(rubric: StudyRubric): readonly string[] {
	return rubric.criteria.flatMap((criterion, index) =>
		rubric.criteria.findIndex((entry) => entry.id === criterion.id) === index
			? []
			: [`criteria.${String(index)}.id: repeats ${criterion.id}`],
	)
}

/**
 * Maps each value a list holds to the lowest index that holds it, as `indexOf` finds it.
 * @param values - The list, whose holes hold no index
 * @returns Each distinct value with the index of its first present entry
 * @example
 * ```ts
 * indexStudyFirsts(['saved', 'read', 'saved']).get('saved') // 0
 * ```
 */
export function indexStudyFirsts(
	values: ReadonlyArray<string | undefined>,
): ReadonlyMap<string | undefined, number> {
	// `flatMap` skips a hole, and the reversal leaves each value's lowest index as the Map's last write.
	return new Map(
		values
			.flatMap((value, index): ReadonlyArray<readonly [string | undefined, number]> => [
				[value, index],
			])
			.toReversed(),
	)
}

/**
 * Lists what a labels file's shape cannot express: a real instant, one judgment per pair, and each judgment's own faults.
 * @param labels - Labels their contract accepted
 * @returns One line per fault, each naming its path
 * @example
 * ```ts
 * scanStudyLabelSheetFaults({ packet: 'a'.repeat(64), labeler: 'first', version: '1', created: '2026-02-30T00:00:00.000Z', usage: [], judgments: [] })
 * // ['created: names no real instant']
 * ```
 */
export function scanStudyLabelSheetFaults(labels: StudyLabelSheet): readonly string[] {
	const pairs = labels.judgments.map((judgment) =>
		canonicalStringify([judgment.trial, judgment.criterion]),
	)
	const firsts = indexStudyFirsts(pairs)
	return [
		...(isStudyTimestamp(labels.created) ? [] : ['created: names no real instant']),
		...labels.judgments.flatMap((judgment, index) => [
			...(firsts.get(pairs[index]) === index
				? []
				: [`judgments.${String(index)}: repeats its trial and criterion`]),
			...scanStudyJudgmentFaults(judgment, `judgments.${String(index)}`),
		]),
	]
}

/**
 * Lists the members of a value that are not plain JSON data, by path, without reading an accessor.
 * @param value - The unknown value
 * @param path - The value's dotted path; the root names `value`
 * @returns One line per member, in key order
 * @example
 * ```ts
 * scanStudyJSONFaults({ version: undefined }) // ['version: holds no JSON value']
 * ```
 */
export function scanStudyJSONFaults(value: unknown, path = ''): readonly string[] {
	if (
		value === null ||
		isString(value) ||
		isBoolean(value) ||
		(isNumber(value) && Number.isFinite(value))
	)
		return []
	// The null exit above leaves `isObject` refusing exactly the non-object values.
	if (!isObject(value)) return [`${path || 'value'}: holds no JSON value`]
	return Reflect.ownKeys(value).flatMap((key) => {
		if (!isString(key)) return [`${path || 'value'}: holds a symbol key`]
		if (key === 'length' && isArray(value)) return []
		const child = path === '' ? key : `${path}.${key}`
		const descriptor = Reflect.getOwnPropertyDescriptor(value, key)
		return descriptor === undefined || !Object.hasOwn(descriptor, 'value')
			? [`${child}: is not a data property`]
			: scanStudyJSONFaults(descriptor.value, child)
	})
}

/**
 * Omits every undefined optional declaration so the profile has one JSON form.
 * @param profile - The validated profile whose optional leaves may be undefined
 * @returns The profile fields with absent qualification, settings, provider and judge removed
 * @example
 * ```ts
 * normalizeStudyProfile(profile) // no `judge` key when the provider declares none
 * ```
 */
export function normalizeStudyProfile(profile: StudyProfile): Readonly<Record<string, unknown>> {
	const { provider, qualification, settings, record, room, ...required } = profile
	return {
		...required,
		room,
		...(provider === undefined
			? {}
			: {
					provider: {
						...omitStudyAbsent(provider),
						digest: omitStudyAbsent(provider.digest),
						...(provider.daemon === undefined ? {} : { daemon: omitStudyAbsent(provider.daemon) }),
					},
				}),
		...(qualification === undefined ? {} : { qualification }),
		...(settings === undefined ? {} : { settings }),
		...(record === undefined ? {} : { record }),
	}
}

/**
 * Projects a stop onto JSON with every unreported reading as null.
 * @param stop - The ceiling that stopped a run
 * @returns The stop's layer, id, and readings, with an undefined `max` or `consumed` as null
 * @example
 * ```ts
 * studyStopToJSON({ layer: 'model', id: 'num_predict', max: 2048, consumed: undefined })
 * // { layer: 'model', id: 'num_predict', max: 2048, consumed: null }
 * ```
 */
export function studyStopToJSON(stop: StudyStop): JSONValue {
	return {
		layer: stop.layer,
		id: stop.id,
		max: stop.max ?? null,
		consumed: stop.consumed ?? null,
	}
}

/**
 * Matches exact own enumerable data keys without evaluating accessors.
 * @param value - The candidate record
 * @param required - Required keys
 * @param optional - Allowed optional keys
 * @returns True if the record has exactly the allowed data keys; false otherwise
 * @example Check exact keys
 * ```ts
 * import { matchesStudyKeys } from '@orkestrel/study'
 *
 * matchesStudyKeys({ id: 'one' }, ['id']) // true
 * ```
 */
export function matchesStudyKeys(
	value: unknown,
	required: readonly string[],
	optional: readonly string[] = [],
): boolean {
	return holds(() => {
		if (!isRecord(value)) return false
		const keys = Reflect.ownKeys(value)
		return (
			required.every((key) => Object.hasOwn(value, key)) &&
			keys.every((key) => {
				if (!isString(key) || (!required.includes(key) && !optional.includes(key))) return false
				const descriptor = Object.getOwnPropertyDescriptor(value, key)
				return (
					descriptor !== undefined &&
					descriptor.enumerable === true &&
					Object.hasOwn(descriptor, 'value')
				)
			})
		)
	})
}

/**
 * Builds a bounded schedule from explicit repetition rows and declared scenarios.
 * @param definition - The frozen population declaration
 * @param scenarios - The complete scenario declarations
 * @returns Owned trials in repetition, scenario and row-arm order
 * @throws StudyError - Thrown when the population or scenario set is invalid
 * @example
 * ```ts
 * buildStudySchedule(definition, scenarios)
 * ```
 */
export function buildStudySchedule(
	definition: StudyDefinition,
	scenarios: readonly StudyScenario[],
): readonly StudyTrial[] {
	if (!isStudyDefinition(definition) || !scenarios.every(isStudyScenario))
		throw new StudyError('CONFIG', 'Invalid study population')
	const ids = new Set(scenarios.map((scenario) => scenario.id))
	if (
		ids.size !== scenarios.length ||
		ids.size !== definition.scenarios.length ||
		!definition.scenarios.every((id) => ids.has(id))
	)
		throw new StudyError('CONFIG', 'Scenario declarations must match the population exactly')
	return Object.freeze(
		[...definition.order.entries()].flatMap(([repetition, row]) =>
			[...definition.scenarios.entries()].flatMap(([scenario, id]) =>
				row.map((arm): StudyTrial =>
					Object.freeze({
						id: `r${repetition + 1}-s${scenario + 1}-a${definition.arms.indexOf(arm) + 1}`,
						scenario: id,
						arm,
						repetition,
					}),
				),
			),
		),
	)
}

/**
 * Returns the scheduled trials a selection names, or every trial when it names none.
 * @param schedule - The built schedule
 * @param trial - The selected trial id; undefined keeps every trial
 * @returns The trials whose id equals `trial`, in schedule order
 * @example
 * ```ts
 * filterStudySchedule(buildStudySchedule(definition, scenarios), 'r1-s1-a2') // [{ id: 'r1-s1-a2', … }]
 * ```
 */
export function filterStudySchedule(
	schedule: readonly StudyTrial[],
	trial: string | undefined,
): readonly StudyTrial[] {
	return trial === undefined ? schedule : schedule.filter((entry) => entry.id === trial)
}

/**
 * Returns the goals of an inclusive range named by its first and last goal ids, in declared order.
 * @param goals - The declared goals of one scenario
 * @param range - The inclusive range; undefined keeps every goal
 * @returns The goals from `first` through `last`, or none when either id is absent or the range is reversed
 * @example
 * ```ts
 * filterStudyGoals(scenario.goals, { first: 'g3', last: 'g5' }) // the goals g3, g4, and g5
 * ```
 */
export function filterStudyGoals(
	goals: readonly StudyGoal[],
	range: StudyRange | undefined,
): readonly StudyGoal[] {
	if (range === undefined) return goals
	const first = goals.findIndex((goal) => goal.id === range.first)
	const last = goals.findIndex((goal) => goal.id === range.last)
	return first === -1 || last < first ? [] : goals.slice(first, last + 1)
}

/**
 * Returns the criteria whose scenario and goal the scenarios declare, in rubric order.
 * @param criteria - The tracked rubric's criteria
 * @param scenarios - The declared or projected scenarios
 * @returns The criteria that grade a declared scenario goal
 * @example
 * ```ts
 * filterStudyCriteria(rubric.criteria, manifest.scenarios) // the criteria a goal range keeps
 * ```
 */
export function filterStudyCriteria(
	criteria: readonly StudyCriterion[],
	scenarios: readonly StudyScenario[],
): readonly StudyCriterion[] {
	return criteria.filter((criterion) =>
		scenarios.some(
			(scenario) =>
				scenario.id === criterion.scenario &&
				scenario.goals.some((goal) => goal.id === criterion.goal),
		),
	)
}

/**
 * Validates grading coverage and request room against the declared study inputs.
 * @param definition - The population declaration
 * @param scenarios - The complete scenario declarations
 * @param rubric - The independently held grading declaration
 * @param profile - The execution bounds and model room
 * @returns Nothing when every cross-input invariant holds
 * @throws StudyError - Thrown when any input or cross-reference is invalid, or a quality study has no capacity qualification
 * @example
 * ```ts
 * validateStudyInputs(definition, scenarios, rubric, profile)
 * ```
 */
export function validateStudyInputs(
	definition: StudyDefinition,
	scenarios: readonly StudyScenario[],
	rubric: StudyRubric,
	profile: StudyProfile,
): void {
	buildStudySchedule(definition, scenarios)
	if (!isStudyRubric(rubric) || !isStudyProfile(profile))
		throw new StudyError('CONFIG', 'Invalid rubric or profile')
	if (
		profile.bounds.request.tokens > profile.room.context - profile.room.safety ||
		profile.room.output > profile.bounds.request.tokens
	)
		throw new StudyError('CONFIG', 'Request allowance does not fit the model room')
	for (const criterion of rubric.criteria) {
		const scenario = scenarios.find((entry) => entry.id === criterion.scenario)
		if (scenario === undefined || !scenario.goals.some((goal) => goal.id === criterion.goal))
			throw new StudyError('CONFIG', 'Criterion references an undeclared goal')
		if (definition.purpose === 'mechanism' && criterion.method === 'semantic')
			throw new StudyError('CONFIG', 'Mechanism studies cannot establish semantic quality')
	}
	const covered = new Set(
		rubric.criteria.map(
			(criterion) => canonicalStringify([criterion.scenario, criterion.goal]) ?? '',
		),
	)
	for (const scenario of scenarios) {
		for (const goal of scenario.goals) {
			if (!covered.has(canonicalStringify([scenario.id, goal.id]) ?? ''))
				throw new StudyError('CONFIG', 'Every declared goal needs a criterion')
		}
	}
	if (definition.purpose === 'quality' && profile.qualification === undefined)
		throw new StudyError('CONFIG', 'Quality studies require a capacity qualification')
}

/**
 * Interpolates linearly between the closest ranks of finite values at a quantile from 0 to 1.
 * @param values - The readings, in any order
 * @param quantile - The fraction of the sorted readings at or below the result
 * @returns The interpolated reading, or undefined when there are no values
 * @throws StudyError - Thrown with code `CONFIG` when the quantile is not a finite number from 0 to 1 or a value is not finite
 * @example Read a median
 * ```ts
 * import { computeStudyQuantile } from '@orkestrel/study'
 *
 * computeStudyQuantile([4, 1, 3, 2], 0.5) // 2.5
 * computeStudyQuantile([], 0.5) // undefined
 * ```
 */
export function computeStudyQuantile(
	values: readonly number[],
	quantile: number,
): number | undefined {
	if (!Number.isFinite(quantile) || quantile < 0 || quantile > 1)
		throw new StudyError(
			'CONFIG',
			`Study quantile must be a finite number from 0 to 1; received ${String(quantile)}`,
		)
	const index = values.findIndex((value) => !Number.isFinite(value))
	if (index >= 0)
		throw new StudyError(
			'CONFIG',
			`Study quantile values must be finite numbers; values[${index}] is ${String(values[index])}`,
		)
	const sorted = values.toSorted((left, right) => left - right)
	const position = (sorted.length - 1) * quantile
	const rank = Math.floor(position)
	const lower = sorted[rank]
	const upper = sorted[Math.ceil(position)]
	if (lower === undefined || upper === undefined) return undefined
	const weight = position - rank
	return lower * (1 - weight) + upper * weight
}

/**
 * Computes arm intervals over the complete scheduled criterion horizon.
 * @param manifest - The sealed population and schedule, projected by its selection when present
 * @param rubric - The criterion declaration
 * @param assessment - Judgments bound to the complete scheduled attempt set
 * @returns Whole-horizon scores in declared arm order, one per arm that holds a scheduled trial
 * @throws StudyError - Thrown when schedule, attempts or judgments are incompatible
 * @example
 * ```ts
 * computeStudyScores(manifest, rubric, assessment)
 * ```
 */
export function computeStudyScores(
	manifest: StudyManifest,
	rubric: StudyRubric,
	assessment: StudyAssessment,
): readonly StudyScore[] {
	if (!isStudyRubric(rubric) || !isStudyAssessment(assessment))
		throw new StudyError('EVIDENCE', 'Invalid rubric or grading')
	const expected = filterStudySchedule(
		buildStudySchedule(manifest.definition, manifest.scenarios),
		manifest.selection?.trial,
	)
	if (canonicalStringify(expected) !== canonicalStringify(manifest.schedule))
		throw new StudyError('EVIDENCE', 'Manifest schedule differs from the declared population')
	const trials = new Map(expected.map((trial) => [trial.id, trial]))
	if (
		assessment.attempts.length !== expected.length ||
		!assessment.attempts.every((id) => trials.has(id))
	)
		throw new StudyError('EVIDENCE', 'Grading attempts differ from the declared schedule')
	const criteria = new Map(rubric.criteria.map((criterion) => [criterion.id, criterion]))
	for (const scenario of manifest.scenarios) {
		for (const goal of scenario.goals) {
			if (
				!rubric.criteria.some(
					(criterion) => criterion.scenario === scenario.id && criterion.goal === goal.id,
				)
			)
				throw new StudyError('EVIDENCE', 'Rubric omits a declared goal')
		}
	}
	for (const criterion of rubric.criteria) {
		if (
			!manifest.scenarios.some(
				(scenario) =>
					scenario.id === criterion.scenario &&
					scenario.goals.some((goal) => goal.id === criterion.goal),
			) ||
			(manifest.definition.purpose === 'mechanism' && criterion.method === 'semantic')
		)
			throw new StudyError('EVIDENCE', 'Criterion is incompatible with the study')
	}
	const keyed = assessment.judgments.map((judgment) => ({
		judgment,
		key: canonicalStringify([judgment.trial, judgment.criterion]) ?? '',
	}))
	// Reversed so the earliest index of each key is the one the lookup retains.
	const firsts = new Map([...keyed.entries()].reverse().map(([index, { key }]) => [key, index]))
	for (const [index, { judgment, key }] of keyed.entries()) {
		const trial = trials.get(judgment.trial)
		const criterion = criteria.get(judgment.criterion)
		if (
			trial === undefined ||
			criterion === undefined ||
			criterion.scenario !== trial.scenario ||
			firsts.get(key) !== index
		)
			throw new StudyError('EVIDENCE', 'Duplicate or foreign trial criterion judgment')
		if (
			criterion.method === 'semantic'
				? judgment.method !== 'human' && judgment.method !== 'model'
				: judgment.method !== criterion.method
		)
			throw new StudyError('EVIDENCE', 'Judgment method differs from the criterion')
	}
	const judgments = new Map(keyed.map(({ key, judgment }) => [key, judgment]))
	const arms = manifest.definition.arms.filter((arm) => expected.some((trial) => trial.arm === arm))
	return Object.freeze(
		arms.map((arm): StudyScore => {
			const pairs = expected
				.filter((trial) => trial.arm === arm)
				.flatMap((trial) =>
					rubric.criteria
						.filter((criterion) => criterion.scenario === trial.scenario)
						.map((criterion) => ({
							criterion,
							judgment: judgments.get(canonicalStringify([trial.id, criterion.id]) ?? ''),
						})),
				)
			const refuted = pairs.filter(({ judgment }) => judgment?.verdict === 'unsuccessful')
			const total = pairs.length
			const achieved = pairs.filter(({ judgment }) => judgment?.verdict === 'achieved').length
			const unsuccessful = refuted.length
			const critical = refuted.filter(({ criterion }) => criterion.critical).length
			const unknown = total - achieved - unsuccessful
			return Object.freeze({
				arm,
				total,
				achieved,
				unsuccessful,
				unknown,
				critical,
				lower: achieved / total,
				upper: (achieved + unknown) / total,
				coverage: (achieved + unsuccessful) / total,
			})
		}),
	)
}

/**
 * Copies own enumerable properties of an untrusted record once, failing closed on invalid input or throwing accessors.
 * @param value - The untrusted record candidate, or `undefined`.
 * @param guard - Type guard validating the shallow record copy when `value` is defined.
 * @param message - Diagnostic attached to `StudyError('CONFIG', ...)` when a defined value fails reading or validation.
 * @returns The validated shallow object copy, or `undefined` when `value === undefined`.
 * @example
 * ```ts
 * snapshotStudyRecord({ rate: 0.5, alpha: 0.05 }, isStudyWagerOptions, 'invalid') // { rate: 0.5, alpha: 0.05 }
 * ```
 */
export function snapshotStudyRecord<T extends object>(
	value: unknown,
	guard: (candidate: unknown) => candidate is T,
	message: string,
): T | undefined {
	if (value === undefined) return undefined
	const outcome = attempt(() => (isRecord(value) ? { ...value } : undefined))
	const copy = outcome.success ? outcome.value : undefined
	if (!guard(copy)) throw new StudyError('CONFIG', message)
	return copy
}

/**
 * Advances a nonnegative anytime sequential betting e-process using Krichevsky-Trofimov plug-in Kelly sizing and Ville's stop criterion.
 * @param wager - Current e-process state (`STUDY_WAGER_START` initially).
 * @param observation - One newly observed outcome as a boolean or bounded value in `[0, 1]`.
 * @param options - Optional null rate and anytime Type-I error bound `alpha`. Default: `rate` defaults to `STUDY_WAGER_RATE` (`0.5`), `alpha` defaults to `STUDY_WAGER_ALPHA` (`0.05`).
 * @returns The updated frozen wager state, or the held stopped state after `wealth >= 1 / alpha`.
 * @throws StudyError - Thrown when the state, observation, or options are invalid.
 * @example
 * ```ts
 * import { STUDY_WAGER_START, advanceStudyWager } from '@orkestrel/study'
 *
 * advanceStudyWager(STUDY_WAGER_START, true).observations // 1
 * ```
 */
export function advanceStudyWager(
	wager: StudyWager,
	observation: boolean | number,
	options?: StudyWagerOptions,
): StudyWager {
	const wagerSnapshot = snapshotStudyRecord(
		wager,
		isStudyWager,
		'Study wager must be a valid StudyWager state',
	)
	if (wagerSnapshot === undefined)
		throw new StudyError('CONFIG', 'Study wager must be a valid StudyWager state')
	if (
		!isBoolean(observation) &&
		(!isFiniteNumber(observation) || observation < 0 || observation > 1)
	)
		throw new StudyError('CONFIG', 'Study wager observation must be a boolean or number in [0, 1]')
	const optionsSnapshot = snapshotStudyRecord(
		options,
		isStudyWagerOptions,
		'Study wager options require rate and alpha in (0, 1)',
	)
	if (wagerSnapshot.stopped) return Object.freeze(wagerSnapshot)
	const rate = optionsSnapshot?.rate ?? STUDY_WAGER_RATE
	const alpha = optionsSnapshot?.alpha ?? STUDY_WAGER_ALPHA
	const outcome = isBoolean(observation) ? (observation ? 1 : 0) : observation
	const estimate = (wagerSnapshot.events + 0.5) / (wagerSnapshot.observations + 1)
	const kelly = estimate <= rate ? 0 : (estimate - rate) / (rate * (1 - rate))
	const lambda = Math.min(kelly, 0.95 / rate)
	const factor = Math.max(1e-12, 1 + lambda * (outcome - rate))
	const wealth = wagerSnapshot.wealth * factor
	const evidence = wagerSnapshot.evidence + Math.log(factor)
	return Object.freeze({
		observations: wagerSnapshot.observations + 1,
		events: wagerSnapshot.events + outcome,
		wealth,
		evidence,
		stopped: wealth >= 1 / alpha,
	})
}

/**
 * Aggregates paired baseline and candidate observations by cluster in first-appearance order.
 * @remarks
 * Observations carrying matching non-empty group identifiers merge into one cluster, while
 * `undefined` entries form independent singleton clusters without colliding with string identifiers.
 * Refuses empty inputs, sparse holes, non-finite measurements, mismatched lengths, or invalid
 * group entries with `StudyError('CONFIG', ...)`.
 * @param baseline - Paired baseline finite measurements.
 * @param candidate - Paired candidate finite measurements matching `baseline` in length.
 * @param groups - Optional dense group identifier per observation.
 * @returns Frozen cluster records in first-appearance order.
 * @throws StudyError - Thrown with `CONFIG` when inputs or groups are invalid.
 * @example
 * ```ts
 * import { aggregateStudyClusters } from '@orkestrel/study'
 *
 * aggregateStudyClusters([1, 2], [3, 4], ['a', 'a']).length // 1
 * ```
 */
export function aggregateStudyClusters(
	baseline: readonly number[],
	candidate: readonly number[],
	groups?: ReadonlyArray<string | undefined>,
): readonly StudyCluster[] {
	const baseLength = attempt(() => (isArray(baseline) ? baseline.length : undefined))
	if (!baseLength.success || !isSafeInteger(baseLength.value) || baseLength.value <= 0) {
		throw new StudyError('CONFIG', 'Study baseline scores must be a non-empty array')
	}
	const candLength = attempt(() => (isArray(candidate) ? candidate.length : undefined))
	if (!candLength.success || !isSafeInteger(candLength.value) || candLength.value <= 0) {
		throw new StudyError('CONFIG', 'Study candidate scores must be a non-empty array')
	}
	if (baseLength.value !== candLength.value) {
		throw new StudyError(
			'CONFIG',
			`Baseline (${baseLength.value}) and candidate (${candLength.value}) lengths must match`,
		)
	}
	if (groups !== undefined) {
		const groupLength = attempt(() => (isArray(groups) ? groups.length : undefined))
		if (!groupLength.success || groupLength.value !== baseLength.value) {
			throw new StudyError(
				'CONFIG',
				groupLength.success && groupLength.value !== undefined
					? `Study groups (${groupLength.value}) must match score length (${baseLength.value})`
					: 'Study groups must be a dense array of optional non-empty strings',
			)
		}
	}
	const rows = Array.from({ length: baseLength.value }, (_, index) => {
		const baseRead = attempt(() => (Object.hasOwn(baseline, index) ? baseline[index] : undefined))
		const candRead = attempt(() => (Object.hasOwn(candidate, index) ? candidate[index] : undefined))
		if (!baseRead.success || !isFiniteNumber(baseRead.value)) {
			throw new StudyError(
				'CONFIG',
				`Study baseline scores must hold finite numbers at index ${index}`,
			)
		}
		if (!candRead.success || !isFiniteNumber(candRead.value)) {
			throw new StudyError(
				'CONFIG',
				`Study candidate scores must hold finite numbers at index ${index}`,
			)
		}
		const groupRead = attempt(() =>
			groups === undefined ? undefined : Object.hasOwn(groups, index) ? groups[index] : '',
		)
		if (
			!groupRead.success ||
			(groupRead.value !== undefined && !isNonEmptyString(groupRead.value))
		) {
			throw new StudyError(
				'CONFIG',
				'Study groups must be a dense array of optional non-empty strings',
			)
		}
		const key: string | number = groupRead.value === undefined ? index : groupRead.value
		return {
			key,
			baseline: baseRead.value,
			candidate: candRead.value,
		}
	})
	return Object.freeze(
		[...Map.groupBy(rows, (row) => row.key).values()].map((members) =>
			Object.freeze({
				observations: members.length,
				baseline: members.reduce((sum, entry) => sum + entry.baseline, 0),
				candidate: members.reduce((sum, entry) => sum + entry.candidate, 0),
				delta: members.reduce((sum, entry) => sum + (entry.candidate - entry.baseline), 0),
			}),
		),
	)
}

/**
 * Computes paired cluster-aware percentile bootstrap confidence intervals for candidate minus baseline scores.
 * @remarks
 * Observations share one resample when `groups[index]` holds the same non-empty string, while
 * `undefined` entries form independent singleton clusters. When `unit` is `'observation'`, each
 * cluster enters sums with weight equal to its observation count (matching pooled observation means);
 * when `unit` is `'cluster'`, every cluster carries unit weight (equal mean of cluster means).
 * `deviation` reports the sample standard deviation using the `resamples - 1` divisor.
 * @param baseline - Paired baseline finite measurements.
 * @param candidate - Paired candidate finite measurements matching `baseline` in length.
 * @param options - Optional cluster grouping, resample count, confidence level, seed, and weighting unit.
 * @returns The frozen paired bootstrap summary.
 * @throws StudyError - Thrown with `CONFIG` when inputs or options are invalid.
 * @example
 * ```ts
 * import { computeStudyBootstrap } from '@orkestrel/study'
 *
 * computeStudyBootstrap([0, 1, 0, 1], [1, 1, 1, 1], { resamples: 200, seed: 1 }).delta // 0.5
 * ```
 */
export function computeStudyBootstrap(
	baseline: readonly number[],
	candidate: readonly number[],
	options?: StudyBootstrapOptions,
): StudyBootstrap {
	const { groups, resamples, confidence, seed, unit } = resolveOptions(
		options,
		{
			groups: optionalOption<ReadonlyArray<string | undefined>>(isArray),
			resamples: defaultOption(isStudyResamples, STUDY_BOOTSTRAP_RESAMPLES),
			confidence: defaultOption(isStudyConfidence, STUDY_BOOTSTRAP_CONFIDENCE),
			seed: defaultOption(isStudySeed, STUDY_BOOTSTRAP_SEED),
			unit: defaultOption(isStudyClusterUnit, STUDY_CLUSTER_UNIT),
		},
		{
			door: 'computeStudyBootstrap',
			refuse: refuseStudyOption,
		},
	)
	const clusterList = aggregateStudyClusters(baseline, candidate, groups)
	const observations = clusterList.reduce((sum, entry) => sum + entry.observations, 0)
	const clusters = clusterList.length
	const baseWeight = new Float64Array(clusters)
	const candWeight = new Float64Array(clusters)
	const diffWeight = new Float64Array(clusters)
	const weight = new Float64Array(clusters)
	let baseTotal = 0
	let candTotal = 0
	let diffTotal = 0
	let totalWeight = 0
	for (let cluster = 0; cluster < clusters; cluster += 1) {
		const entry = clusterList[cluster]
		if (entry === undefined) continue
		const w = unit === 'observation' ? entry.observations : 1
		const bw = unit === 'observation' ? entry.baseline : entry.baseline / entry.observations
		const cw = unit === 'observation' ? entry.candidate : entry.candidate / entry.observations
		const dw = unit === 'observation' ? entry.delta : entry.delta / entry.observations
		weight[cluster] = w
		baseWeight[cluster] = bw
		candWeight[cluster] = cw
		diffWeight[cluster] = dw
		baseTotal += bw
		candTotal += cw
		diffTotal += dw
		totalWeight += w
	}
	const baselineMean = baseTotal / totalWeight
	const candidateMean = candTotal / totalWeight
	const delta = diffTotal / totalWeight
	const random = seededRandom(seed)
	const allocation = attempt(() => new Float64Array(resamples))
	if (!allocation.success) {
		throw new StudyError(
			'CONFIG',
			`Study bootstrap resamples (${resamples}) exceeds allocatable buffer size`,
		)
	}
	const draws = allocation.value
	let drawSum = 0
	for (let draw = 0; draw < resamples; draw += 1) {
		let sumDifference = 0
		let sumWeight = 0
		for (let pick = 0; pick < clusters; pick += 1) {
			const chosen = Math.floor(random() * clusters)
			sumDifference += diffWeight[chosen] ?? 0
			sumWeight += weight[chosen] ?? 0
		}
		const estimate = sumWeight > 0 ? sumDifference / sumWeight : 0
		draws[draw] = estimate
		drawSum += estimate
	}
	const drawList = Array.from(draws)
	const alpha = 1 - confidence
	const lower = computeStudyQuantile(drawList, alpha / 2) ?? delta
	const upper = computeStudyQuantile(drawList, 1 - alpha / 2) ?? delta
	const drawMean = drawSum / resamples
	let varianceSum = 0
	for (let draw = 0; draw < resamples; draw += 1) {
		const offset = (draws[draw] ?? 0) - drawMean
		varianceSum += offset * offset
	}
	const deviation = Math.sqrt(varianceSum / (resamples - 1))
	return Object.freeze({
		observations,
		clusters,
		baseline: baselineMean,
		candidate: candidateMean,
		delta,
		lower,
		upper,
		deviation,
		confidence,
		resamples,
		seed,
		unit,
	})
}

/**
 * Runs a two-sided paired sign-flip cluster permutation test for candidate minus baseline scores.
 * @remarks
 * Uses `(1 + hits) / (draws + 1)` over paired cluster differences weighted by `unit`. Sign flips
 * accumulate in identical cluster order to the observed `delta`, so an all-positive draw counts as
 * a tie and `delta === 0` yields `probability === 1` directly from the formula.
 * @param baseline - Paired baseline finite measurements.
 * @param candidate - Paired candidate finite measurements matching `baseline` in length.
 * @param options - Optional cluster grouping, draw count, seed, and weighting unit.
 * @returns The frozen paired permutation summary.
 * @throws StudyError - Thrown with `CONFIG` when inputs or options are invalid.
 * @example
 * ```ts
 * import { computeStudyPermutation } from '@orkestrel/study'
 *
 * computeStudyPermutation([1, 2], [1, 2], { draws: 100, seed: 1 }).probability // 1
 * ```
 */
export function computeStudyPermutation(
	baseline: readonly number[],
	candidate: readonly number[],
	options?: StudyPermutationOptions,
): StudyPermutation {
	const { groups, draws, seed, unit } = resolveOptions(
		options,
		{
			groups: optionalOption<ReadonlyArray<string | undefined>>(isArray),
			draws: defaultOption(isStudyDraws, STUDY_PERMUTATION_DRAWS),
			seed: defaultOption(isStudySeed, STUDY_PERMUTATION_SEED),
			unit: defaultOption(isStudyClusterUnit, STUDY_CLUSTER_UNIT),
		},
		{
			door: 'computeStudyPermutation',
			refuse: refuseStudyOption,
		},
	)
	const clusterList = aggregateStudyClusters(baseline, candidate, groups)
	const observations = clusterList.reduce((sum, entry) => sum + entry.observations, 0)
	const clusters = clusterList.length
	const diffWeight = new Float64Array(clusters)
	let diffTotal = 0
	let totalWeight = 0
	for (let cluster = 0; cluster < clusters; cluster += 1) {
		const entry = clusterList[cluster]
		if (entry === undefined) continue
		const w = unit === 'observation' ? entry.observations : 1
		const dw = unit === 'observation' ? entry.delta : entry.delta / entry.observations
		diffWeight[cluster] = dw
		diffTotal += dw
		totalWeight += w
	}
	const delta = diffTotal / totalWeight
	const observedMagnitude = Math.abs(delta)
	const random = seededRandom(seed)
	let extreme = 0
	for (let draw = 0; draw < draws; draw += 1) {
		let signedSum = 0
		for (let cluster = 0; cluster < clusters; cluster += 1) {
			const sign = random() < 0.5 ? -1 : 1
			signedSum += sign * (diffWeight[cluster] ?? 0)
		}
		if (Math.abs(signedSum / totalWeight) >= observedMagnitude) extreme += 1
	}
	const probability = (1 + extreme) / (draws + 1)
	return Object.freeze({
		observations,
		clusters,
		delta,
		probability,
		draws,
		seed,
		unit,
	})
}
