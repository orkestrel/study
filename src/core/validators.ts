import type {
	StudyAllowance,
	StudyBootstrapOptions,
	StudyDaemon,
	StudyCause,
	StudyClusterUnit,
	StudyDefinition,
	StudyCriterion,
	StudyErrorCode,
	StudyAssessment,
	StudyJudgment,
	StudyLabelSheet,
	StudyLabelTally,
	StudyGoal,
	StudyLimit,
	StudyPermutationOptions,
	StudyProduct,
	StudyProfile,
	StudyRecord,
	StudyProvider,
	StudyLayer,
	StudyRole,
	StudyRoom,
	StudyScenario,
	StudySeriesBudget,
	StudyRubric,
	StudyStop,
	StudyUsage,
	StudyWager,
	StudyWagerOptions,
} from './types.js'
import type { Guard } from '@orkestrel/contract'
import {
	arrayOf,
	holds,
	canonicalStringify,
	isArray,
	isBoolean,
	isFiniteNumber,
	isJSONValue,
	isNonEmptyString,
	isNumber,
	isRecord,
	isSafeInteger,
	isString,
	literalOf,
	optionalOf,
	whereOf,
} from '@orkestrel/contract'
import { MAX_TIMEOUT_MS } from '@orkestrel/timeout'
import {
	STUDY_CAUSES,
	STUDY_CLUSTER_UNITS,
	STUDY_GOALS,
	STUDY_LAYERS,
	STUDY_NAME,
	STUDY_ROLES,
	STUDY_TRIALS,
	STUDY_WAGER_TOLERANCE,
} from './constants.js'
import { matchesStudyKeys } from './helpers.js'

/** Checks whether a value names a measured request role. */
export const isStudyRole: Guard<StudyRole> = literalOf(STUDY_ROLES)

/** Checks whether a value names an operational ending. */
export const isStudyCause: Guard<StudyCause> = literalOf(STUDY_CAUSES)

/** Checks whether a value names a ceiling a run can stop at. */
export const isStudyLayer: Guard<StudyLayer> = literalOf(STUDY_LAYERS)

/**
 * Checks whether a value is the exact record of a ceiling that stopped a run.
 * @remarks
 * The guard accepts exact own data keys: `layer` and `id` are required and `max` and `consumed` are
 * optional. `max` and `consumed` are each undefined or a finite number. Finite foreign readings,
 * including negative and fractional values, retain the source's measurement unchanged.
 * @param value - The candidate stop
 * @returns True if the layer is known, the id is nonempty, and every reading is absent or finite; false otherwise
 * @example
 * ```ts
 * isStudyStop({ layer: 'scope', id: 'Goal tokens', max: 100, consumed: 120 }) // true
 * ```
 */
export function isStudyStop(value: unknown): value is StudyStop {
	return holds(
		() =>
			isRecord(value) &&
			matchesStudyKeys(value, ['layer', 'id'], ['max', 'consumed']) &&
			isStudyLayer(value.layer) &&
			isNonEmptyString(value.id) &&
			['max', 'consumed'].every((key) => value[key] === undefined || isFiniteNumber(value[key])),
	)
}

/**
 * Checks whether an identifier is portable and bounded.
 * @param value - The candidate identifier
 * @returns True if it is a portable study identifier; false otherwise
 * @example
 * ```ts
 * isStudyName('memory') // true
 * ```
 */
export function isStudyName(value: unknown): value is string {
	return isString(value) && value.length <= 128 && STUDY_NAME.test(value)
}

/**
 * Checks whether all allowances are positive safe integers within timer bounds.
 * @param value - The candidate limit
 * @returns True if it defines finite positive allowances; false otherwise
 * @example
 * ```ts
 * isStudyLimit({ duration: 1000, calls: 1, tokens: 100, bytes: 1024 }) // true
 * ```
 */
export function isStudyLimit(value: unknown): value is StudyLimit {
	return holds(() => {
		if (!isRecord(value) || !matchesStudyKeys(value, ['duration', 'calls', 'tokens', 'bytes']))
			return false
		return (
			['duration', 'calls', 'tokens', 'bytes'].every(
				(key) => isNumber(value[key]) && Number.isSafeInteger(value[key]) && value[key] > 0,
			) &&
			isNumber(value.duration) &&
			value.duration <= MAX_TIMEOUT_MS
		)
	})
}

/**
 * Checks whether nested scopes admit no larger allowance than their parent.
 * @param value - The candidate bounds
 * @returns True if every nested allowance is ordered; false otherwise
 * @example
 * ```ts
 * isStudyAllowance({}) // false
 * ```
 */
export function isStudyAllowance(value: unknown): value is StudyAllowance {
	return holds(() => {
		if (
			!isRecord(value) ||
			!matchesStudyKeys(value, ['request', 'goal', 'trial', 'series']) ||
			!isStudyLimit(value.request) ||
			!isStudyLimit(value.goal) ||
			!isStudyLimit(value.trial) ||
			!isStudyLimit(value.series)
		)
			return false
		const limits = [value.request, value.goal, value.trial, value.series]
		for (const [index, limit] of limits.entries()) {
			const next = limits[index + 1]
			if (next === undefined) continue
			if (
				limit.duration > next.duration ||
				limit.calls > next.calls ||
				limit.tokens > next.tokens ||
				limit.bytes > next.bytes
			)
				return false
		}
		return value.request.calls === 1
	})
}

/**
 * Checks whether a goal has a bounded identifier and exact JSON input.
 * @param value - The candidate goal
 * @returns True if the goal is valid; false otherwise
 * @example
 * ```ts
 * isStudyGoal({ id: 'write', input: { text: 'hello' } }) // true
 * ```
 */
export function isStudyGoal(value: unknown): value is StudyGoal {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(value, ['id', 'input']) &&
			isStudyName(value.id) &&
			isJSONValue(value.input)
		)
	})
}

/**
 * Checks whether a scenario declares a nonempty horizon with unique goal ids.
 * @param value - The candidate scenario
 * @returns True if the scenario has a valid horizon; false otherwise
 * @example
 * ```ts
 * isStudyScenario({ id: 'shift', goals: [{ id: 'handoff', input: 'Prepare handoff' }] }) // true
 * ```
 */
export function isStudyScenario(value: unknown): value is StudyScenario {
	return holds(() => {
		if (
			!isRecord(value) ||
			!matchesStudyKeys(value, ['id', 'goals']) ||
			!isStudyName(value.id) ||
			!isArray(value.goals)
		)
			return false
		return (
			value.goals.length > 0 &&
			value.goals.length <= STUDY_GOALS &&
			value.goals.every(isStudyGoal) &&
			new Set(value.goals.map((goal) => goal.id)).size === value.goals.length &&
			isJSONValue(value.goals)
		)
	})
}

/**
 * Checks whether a study freezes a complete arm order for every repetition.
 * @param value - The candidate definition
 * @returns True if its population and repetition orders are valid; false otherwise
 * @example
 * ```ts
 * isStudyDefinition({ name: 'tools' }) // false
 * ```
 */
export function isStudyDefinition(value: unknown): value is StudyDefinition {
	return holds(() => {
		if (
			!isRecord(value) ||
			!isJSONValue(value) ||
			!matchesStudyKeys(value, [
				'name',
				'version',
				'question',
				'purpose',
				'driver',
				'arms',
				'scenarios',
				'order',
				'retries',
				'rubric',
			]) ||
			!isStudyName(value.name) ||
			!isStudyName(value.driver) ||
			!isNonEmptyString(value.version) ||
			!isNonEmptyString(value.question) ||
			(value.purpose !== 'mechanism' &&
				value.purpose !== 'quality' &&
				value.purpose !== 'capacity') ||
			!isArray(value.arms) ||
			value.arms.length === 0 ||
			!value.arms.every(isStudyName) ||
			new Set(value.arms).size !== value.arms.length ||
			!isArray(value.scenarios) ||
			value.scenarios.length === 0 ||
			!value.scenarios.every(isStudyName) ||
			new Set(value.scenarios).size !== value.scenarios.length ||
			!isArray(value.order) ||
			!isJSONValue(value.order) ||
			value.order.length === 0 ||
			value.retries !== 0 ||
			!isNonEmptyString(value.rubric)
		)
			return false
		const arms = value.arms
		if (arms.length * value.scenarios.length * value.order.length > STUDY_TRIALS) return false
		return value.order.every(
			(order) =>
				isArray(order) &&
				order.length === arms.length &&
				new Set(order).size === arms.length &&
				order.every((arm) => isString(arm) && arms.includes(arm)),
		)
	})
}

/**
 * Checks whether generation room leaves positive context for input.
 * @param value - The candidate room
 * @returns True if input, output and safety allowances fit; false otherwise
 * @example
 * ```ts
 * isStudyRoom({ context: 20480, output: 8192, safety: 512, think: true }) // true
 * ```
 */
export function isStudyRoom(value: unknown): value is StudyRoom {
	return holds(() => {
		if (
			!isRecord(value) ||
			!matchesStudyKeys(value, ['context', 'output', 'safety', 'think']) ||
			!isBoolean(value.think)
		)
			return false
		if (
			!['context', 'output', 'safety'].every(
				(key) => isNumber(value[key]) && Number.isSafeInteger(value[key]) && value[key] > 0,
			)
		)
			return false
		return (
			isNumber(value.context) &&
			isNumber(value.output) &&
			isNumber(value.safety) &&
			value.output + value.safety < value.context
		)
	})
}

/**
 * Checks whether a provider declaration names artifacts, an HTTP origin and models.
 * @param value - The candidate provider declaration
 * @returns True if the declaration has a supported origin, nonempty names, and a judge declared with its digest or not at all; false otherwise
 * @example
 * ```ts
 * isStudyProvider({ entry: 'dist/index.js' }) // false
 * ```
 */
export function isStudyProvider(value: unknown): value is StudyProvider {
	return holds(() => {
		if (
			!isRecord(value) ||
			!matchesStudyKeys(
				value,
				['entry', 'url', 'model', 'digest'],
				['judge', 'triage', 'daemon'],
			) ||
			!['entry', 'url', 'model'].every((key) => isNonEmptyString(value[key])) ||
			!isString(value.url) ||
			!isRecord(value.digest) ||
			!matchesStudyKeys(value.digest, ['model'], ['judge', 'triage']) ||
			(value.triage === undefined) !== (value.digest.triage === undefined) ||
			(value.triage !== undefined &&
				(!isNonEmptyString(value.triage) || !isStudyDigest(value.digest.triage))) ||
			!isStudyDigest(value.digest.model) ||
			(value.judge === undefined) !== (value.digest.judge === undefined) ||
			(value.judge !== undefined &&
				(!isNonEmptyString(value.judge) || !isStudyDigest(value.digest.judge)))
		)
			return false
		const url = new URL(value.url)
		if (value.daemon !== undefined) {
			if (
				!isStudyDaemon(value.daemon) ||
				!/^http:\/\/127\.0\.0\.1:[0-9]+\/?$/.test(value.url) ||
				Number(url.port) <= 0 ||
				Number(url.port) === 11434
			)
				return false
			const daemon = value.daemon
			const digest = value.digest
			if (
				!daemon.models.every(
					(model) =>
						(model.name === value.model && model.digest === digest.model) ||
						(value.judge !== undefined &&
							model.name === value.judge &&
							model.digest === digest.judge) ||
						(value.triage !== undefined &&
							model.name === value.triage &&
							model.digest === digest.triage),
				) ||
				!daemon.models.some(
					(model) => model.name === value.model && model.digest === digest.model,
				) ||
				(value.judge !== undefined &&
					!daemon.models.some(
						(model) => model.name === value.judge && model.digest === digest.judge,
					)) ||
				(value.triage !== undefined &&
					!daemon.models.some(
						(model) => model.name === value.triage && model.digest === digest.triage,
					))
			)
				return false
		}
		return (
			['http:', 'https:'].includes(url.protocol) &&
			url.username === '' &&
			url.password === '' &&
			url.search === '' &&
			url.hash === '' &&
			url.pathname === '/'
		)
	})
}

/** Checks whether an owned daemon declaration pins an absolute executable and distinct models.
 * @param value - The candidate declaration.
 * @returns True if executable, environment, and model identities are valid and no other key is present; false otherwise.
 * @example
 * ```ts
 * isStudyDaemon({ executable: 'ollama' }) // false
 * ```
 */
export function isStudyDaemon(value: unknown): value is StudyDaemon {
	return holds(() => {
		if (
			!isRecord(value) ||
			!matchesStudyKeys(value, ['executable', 'models'], ['environment']) ||
			!isString(value.executable) ||
			!/^(?:[A-Za-z]:[\\/]|\/(?!\/)|\\\\[^\\]+\\[^\\]+\\)/.test(value.executable) ||
			value.executable.includes('\0') ||
			value.executable.split(/[\\/]/).some((part) => part === '.' || part === '..') ||
			!isArray(value.models) ||
			value.models.length === 0 ||
			!value.models.every(
				(model) =>
					isRecord(model) &&
					matchesStudyKeys(model, ['name', 'digest']) &&
					isNonEmptyString(model.name) &&
					model.name.trim().length > 0 &&
					!model.name.includes('\0') &&
					isStudyDigest(model.digest),
			)
		)
			return false
		if (
			new Set(value.models.map((model) => (isRecord(model) ? model.name : undefined))).size !==
			value.models.length
		)
			return false
		if (value.environment !== undefined) {
			if (
				!isRecord(value.environment) ||
				!matchesStudyKeys(value.environment, [], Object.keys(value.environment))
			)
				return false
			const entries = Object.entries(value.environment)
			if (
				new Set(entries.map(([name]) => name.toLowerCase())).size !== entries.length ||
				entries.some(
					([name, entry]) =>
						name.length === 0 || /[=\0]/.test(name) || !isString(entry) || entry.includes('\0'),
				)
			)
				return false
		}
		return true
	})
}

/**
 * Checks whether a profile carries finite bounds and an optional explicit provider.
 * @param value - The candidate profile
 * @returns True if the profile is structurally valid; false otherwise
 * @example
 * ```ts
 * isStudyProfile({ name: 'local' }) // false
 * ```
 */
export function isStudyProfile(value: unknown): value is StudyProfile {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(
				value,
				['name', 'agent', 'subject', 'roots', 'bounds', 'room'],
				['provider', 'qualification', 'settings', 'record'],
			) &&
			isStudyName(value.name) &&
			isNonEmptyString(value.agent) &&
			isArray(value.roots) &&
			isJSONValue(value.roots) &&
			value.roots.length > 0 &&
			value.roots.every((root) => isString(root) && root.trim().length > 0) &&
			new Set(value.roots).size === value.roots.length &&
			isNonEmptyString(value.subject) &&
			isStudyAllowance(value.bounds) &&
			isStudyRoom(value.room) &&
			(value.provider === undefined || isStudyProvider(value.provider)) &&
			(value.record === undefined || isStudyRecord(value.record)) &&
			(value.qualification === undefined || isNonEmptyString(value.qualification)) &&
			(value.settings === undefined || (isRecord(value.settings) && isJSONValue(value.settings)))
		)
	})
}

/** Checks whether recording bytes, calls and model milliseconds have positive safe bounds.
 * @param value - The candidate declaration.
 * @returns True if every allowance is a positive safe integer; false otherwise.
 * @example
 * ```ts
 * isStudyRecord({ bytes: 65536, calls: 8, duration: 60000 }) // true
 * ```
 */
export function isStudyRecord(value: unknown): value is StudyRecord {
	return holds(
		() =>
			isRecord(value) &&
			matchesStudyKeys(value, ['bytes', 'calls', 'duration']) &&
			isNumber(value.bytes) &&
			Number.isSafeInteger(value.bytes) &&
			value.bytes > 0 &&
			isNumber(value.calls) &&
			Number.isSafeInteger(value.calls) &&
			value.calls > 0 &&
			isNumber(value.duration) &&
			Number.isSafeInteger(value.duration) &&
			value.duration > 0,
	)
}

/**
 * Checks whether a byte identity is a lowercase SHA-256 digest.
 * @param value - The candidate identity
 * @returns True if it has exactly 64 hexadecimal digits; false otherwise
 * @example
 * ```ts
 * isStudyDigest('a'.repeat(64)) // true
 * ```
 */
export function isStudyDigest(value: unknown): value is string {
	return isString(value) && /^[a-f0-9]{64}$/.test(value)
}

/**
 * Checks whether a timestamp is a canonical UTC millisecond instant.
 * @param value - The candidate timestamp
 * @returns True if it is a valid canonical timestamp; false otherwise
 * @example
 * ```ts
 * isStudyTimestamp('2026-10-14T12:00:00.000Z') // true
 * ```
 */
export function isStudyTimestamp(value: unknown): value is string {
	return holds(() => {
		return (
			isString(value) &&
			/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
			new Date(value).toISOString() === value
		)
	})
}

/**
 * Checks whether request usage contains nonnegative safe measurements.
 * @param value - The candidate usage
 * @returns True if the role and every known measurement are valid; false otherwise
 * @example
 * ```ts
 * isStudyUsage({ role: 'tool', calls: 0, bytes: 0, duration: 0 }) // true
 * ```
 */
export function isStudyUsage(value: unknown): value is StudyUsage {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(value, ['role', 'calls', 'duration'], ['tokens', 'bytes', 'replayed']) &&
			(value.replayed === undefined || value.replayed === true) &&
			isStudyRole(value.role) &&
			['calls', 'duration'].every(
				(key) => isNumber(value[key]) && Number.isSafeInteger(value[key]) && value[key] >= 0,
			) &&
			(value.bytes === undefined ||
				(isNumber(value.bytes) && Number.isSafeInteger(value.bytes) && value.bytes >= 0)) &&
			(value.tokens === undefined ||
				(isNumber(value.tokens) && Number.isSafeInteger(value.tokens) && value.tokens >= 0))
		)
	})
}

/**
 * Checks a retained public product without awarding task achievement.
 * @param value - The candidate product
 * @returns True if the product carries JSON output and partial status; false otherwise
 * @example
 * ```ts
 * isStudyProduct({ value: { answer: 1 }, partial: true }) // true
 * ```
 */
export function isStudyProduct(value: unknown): value is StudyProduct {
	return holds(() => isRecord(value) && isBoolean(value.partial) && isJSONValue(value.value))
}

/**
 * Checks whether a criterion declares exact grading inputs and references.
 * @param value - The candidate criterion
 * @returns True if its structural grading declaration is valid; false otherwise
 * @example
 * ```ts
 * isStudyCriterion({ id: 'saved', scenario: 'shift', goal: 'write', method: 'state', critical: true, assertion: true }) // true
 * ```
 */
export function isStudyCriterion(value: unknown): value is StudyCriterion {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(value, ['id', 'scenario', 'goal', 'method', 'critical', 'assertion']) &&
			isStudyName(value.id) &&
			isStudyName(value.scenario) &&
			isStudyName(value.goal) &&
			(value.method === 'state' || value.method === 'trace' || value.method === 'semantic') &&
			isBoolean(value.critical) &&
			isJSONValue(value.assertion)
		)
	})
}

/**
 * Checks whether a rubric declares nonempty criteria with unique identities.
 * @param value - The candidate rubric
 * @returns True if its version and criteria are valid; false otherwise
 * @example
 * ```ts
 * isStudyRubric({ version: '1', criteria: [] }) // false
 * ```
 */
export function isStudyRubric(value: unknown): value is StudyRubric {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(value, ['version', 'criteria']) &&
			isString(value.version) &&
			value.version.trim().length > 0 &&
			isArray(value.criteria) &&
			value.criteria.length > 0 &&
			value.criteria.every(isStudyCriterion) &&
			new Set(value.criteria.map((criterion) => criterion.id)).size === value.criteria.length &&
			isJSONValue(value.criteria)
		)
	})
}

/**
 * Checks whether a judgment carries a supported verdict and evidence references.
 * @param value - The candidate judgment
 * @returns True if the judgment is attributable and structurally valid; false otherwise
 * @example
 * ```ts
 * isStudyJudgment({ trial: 'r1-s1-a1', criterion: 'saved', verdict: 'unknown', method: 'state', reason: 'No evidence', references: [] }) // true
 * ```
 */
export function isStudyJudgment(value: unknown): value is StudyJudgment {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(value, [
				'trial',
				'criterion',
				'verdict',
				'method',
				'reason',
				'references',
			]) &&
			isStudyName(value.trial) &&
			isStudyName(value.criterion) &&
			(value.verdict === 'achieved' ||
				value.verdict === 'unsuccessful' ||
				value.verdict === 'unknown') &&
			(value.method === 'state' ||
				value.method === 'trace' ||
				value.method === 'human' ||
				value.method === 'model') &&
			isString(value.reason) &&
			value.reason.trim().length > 0 &&
			isArray(value.references) &&
			isJSONValue(value.references) &&
			value.references.every((reference) => isString(reference) && reference.trim().length > 0) &&
			new Set(value.references).size === value.references.length &&
			(value.verdict === 'unknown' || value.references.length > 0)
		)
	})
}

/**
 * Checks whether a labeling lane's control tally names its labeler and two safe counts.
 * @param value - The candidate tally
 * @returns True if the labeler is nonblank and `answered` and `missed` are nonnegative safe integers; false otherwise
 * @example
 * ```ts
 * isStudyLabelTally({ labeler: 'haiku', answered: 4, missed: 1 }) // true
 * ```
 */
export function isStudyLabelTally(value: unknown): value is StudyLabelTally {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(value, ['labeler', 'answered', 'missed']) &&
			isString(value.labeler) &&
			value.labeler.trim().length > 0 &&
			['answered', 'missed'].every(
				(key) => isNumber(value[key]) && Number.isSafeInteger(value[key]) && value[key] >= 0,
			)
		)
	})
}

/**
 * Checks whether imported semantic labels have accountable packet provenance.
 * @param value - The candidate labels
 * @returns True if provenance, usage, semantic judgments, and any control tallies are valid; false otherwise
 * @example
 * ```ts
 * isStudyLabelSheet({}) // false
 * ```
 */
export function isStudyLabelSheet(value: unknown): value is StudyLabelSheet {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(
				value,
				['packet', 'labeler', 'version', 'created', 'usage', 'judgments'],
				['controls'],
			) &&
			(value.controls === undefined ||
				(isArray(value.controls) &&
					value.controls.length > 0 &&
					Reflect.ownKeys(value.controls).length === value.controls.length + 1 &&
					Array.from(value.controls).every(isStudyLabelTally))) &&
			isStudyDigest(value.packet) &&
			isString(value.labeler) &&
			value.labeler.trim().length > 0 &&
			isString(value.version) &&
			value.version.trim().length > 0 &&
			isStudyTimestamp(value.created) &&
			isArray(value.usage) &&
			Reflect.ownKeys(value.usage).length === value.usage.length + 1 &&
			Array.from(value.usage).every(isStudyUsage) &&
			isArray(value.judgments) &&
			value.judgments.every(isStudyJudgment) &&
			value.judgments.every(
				(judgment) => judgment.method === 'human' || judgment.method === 'model',
			) &&
			new Set(
				value.judgments.map((judgment) => canonicalStringify([judgment.trial, judgment.criterion])),
			).size === value.judgments.length &&
			isJSONValue(value.judgments)
		)
	})
}

/**
 * Checks whether a value names a supported study error code.
 * @param value - The candidate code
 * @returns True if it is a declared study error code; false otherwise
 * @example
 * ```ts
 * isStudyErrorCode('CONFIG') // true
 * ```
 */
export function isStudyErrorCode(value: unknown): value is StudyErrorCode {
	return (
		value === 'CONFIG' ||
		value === 'EVIDENCE' ||
		value === 'CUSTODY' ||
		value === 'CAPACITY' ||
		value === 'FAULT' ||
		value === 'DEADLINE'
	)
}

/**
 * Checks whether grading binds accountable judgments to unique attempt identities.
 * @param value - The candidate assessment
 * @returns True if its identities, attempts and judgments are valid; false otherwise
 * @example
 * ```ts
 * isStudyAssessment({}) // false
 * ```
 */
export function isStudyAssessment(value: unknown): value is StudyAssessment {
	return holds(() => {
		return (
			isRecord(value) &&
			matchesStudyKeys(
				value,
				['result', 'rubric', 'grader', 'instrument', 'attempts', 'judgments'],
				['labels', 'packet', 'unselected'],
			) &&
			isStudyDigest(value.result) &&
			isStudyDigest(value.rubric) &&
			isStudyDigest(value.instrument) &&
			isString(value.grader) &&
			value.grader.trim().length > 0 &&
			(value.labels === undefined || isStudyDigest(value.labels)) &&
			(value.packet === undefined || isStudyDigest(value.packet)) &&
			(value.unselected === undefined ||
				(isArray(value.unselected) &&
					isJSONValue(value.unselected) &&
					value.unselected.every(isStudyName) &&
					new Set(value.unselected).size === value.unselected.length)) &&
			isArray(value.attempts) &&
			isJSONValue(value.attempts) &&
			value.attempts.every(isStudyName) &&
			new Set(value.attempts).size === value.attempts.length &&
			isArray(value.judgments) &&
			value.judgments.every(isStudyJudgment) &&
			new Set(
				value.judgments.map((judgment) => canonicalStringify([judgment.trial, judgment.criterion])),
			).size === value.judgments.length &&
			isJSONValue(value.judgments)
		)
	})
}

/** Checks whether a value configures an opt-in sequential wager null rate and Type-I stop bound.
 * @param value - The candidate wager configuration.
 * @returns True if optional `rate` and `alpha` lie strictly inside `(0, 1)`; false otherwise.
 * @example
 * ```ts
 * isStudyWagerOptions({ rate: 0.25, alpha: 0.05 }) // true
 * ```
 */
export function isStudyWagerOptions(value: unknown): value is StudyWagerOptions {
	return holds(() => {
		if (!isRecord(value) || !matchesStudyKeys(value, [], ['rate', 'alpha'])) return false
		const { rate, alpha } = value
		return (
			(rate === undefined || (isFiniteNumber(rate) && rate > 0 && rate < 1)) &&
			(alpha === undefined || (isFiniteNumber(alpha) && alpha > 0 && alpha < 1))
		)
	})
}

/** Checks whether a value holds a valid sequential betting e-process state.
 * @param value - The candidate wager state.
 * @returns True if all counts, positive finite wealth, finite log-wealth, and stop flag satisfy invariants; false otherwise.
 * @example
 * ```ts
 * isStudyWager({ observations: 2, events: 1, wealth: 1, evidence: 0, stopped: false }) // true
 * ```
 */
export function isStudyWager(value: unknown): value is StudyWager {
	return holds(() => {
		if (
			!isRecord(value) ||
			!matchesStudyKeys(value, ['observations', 'events', 'wealth', 'evidence', 'stopped'])
		)
			return false
		const { observations, events, wealth, evidence, stopped } = value
		return (
			isNumber(observations) &&
			Number.isSafeInteger(observations) &&
			observations >= 0 &&
			isFiniteNumber(events) &&
			events >= 0 &&
			events <= observations &&
			isFiniteNumber(wealth) &&
			wealth > 0 &&
			isFiniteNumber(evidence) &&
			Math.abs(Math.log(wealth) - evidence) <= STUDY_WAGER_TOLERANCE &&
			(observations > 0 || (events === 0 && wealth === 1 && evidence === 0 && !stopped)) &&
			isBoolean(stopped)
		)
	})
}

/** Checks whether a value names a cluster aggregation unit (`'observation'` or `'cluster'`). */
export const isStudyClusterUnit: Guard<StudyClusterUnit> = literalOf(STUDY_CLUSTER_UNITS)

/**
 * Checks whether a value is a dense array of optional non-empty cluster group identifiers without sparse holes.
 * @param value - The candidate groups array.
 * @returns True if every index `0..length-1` is an own property holding `undefined` or a non-empty string; false otherwise.
 * @example
 * ```ts
 * isStudyGroups(['g1', undefined, 'g2']) // true
 * ```
 */
export const isStudyGroups: Guard<ReadonlyArray<string | undefined>> = arrayOf(
	optionalOf(isNonEmptyString),
)

/**
 * Checks whether a value names a valid bootstrap resample count (safe integer at least `2`).
 * @param value - The candidate resample count.
 * @returns True if `value` is a safe integer greater than or equal to `2`; false otherwise.
 * @example
 * ```ts
 * isStudyResamples(200) // true
 * ```
 */
export const isStudyResamples: Guard<number> = whereOf(isSafeInteger, (value) => value >= 2)

/**
 * Checks whether a value names a valid permutation draw count (safe integer at least `1`).
 * @param value - The candidate draw count.
 * @returns True if `value` is a safe integer greater than or equal to `1`; false otherwise.
 * @example
 * ```ts
 * isStudyDraws(500) // true
 * ```
 */
export const isStudyDraws: Guard<number> = whereOf(isSafeInteger, (value) => value >= 1)

/**
 * Checks whether a value names a valid bootstrap confidence level strictly inside `(0, 1)`.
 * @param value - The candidate confidence level.
 * @returns True if `value` is a finite number strictly between `0` and `1`; false otherwise.
 * @example
 * ```ts
 * isStudyConfidence(0.95) // true
 * ```
 */
export const isStudyConfidence: Guard<number> = whereOf(
	isFiniteNumber,
	(value) => value > 0 && value < 1,
)

/**
 * Checks whether a value names an unsigned 32-bit PRNG seed (`0..0xffffffff`).
 * @param value - The candidate seed.
 * @returns True if `value` is a safe integer from `0` to `0xffffffff`; false otherwise.
 * @example
 * ```ts
 * isStudySeed(1) // true
 * ```
 */
export const isStudySeed: Guard<number> = whereOf(
	isSafeInteger,
	(value) => value >= 0 && value <= 0xffffffff,
)

/**
 * Checks whether a value configures paired cluster-aware bootstrap intervals.
 * @param value - The candidate bootstrap configuration.
 * @returns True if all present keys carry valid groups, resample count (`>= 2`), confidence in `(0, 1)`, 32-bit unsigned seed, and unit; false otherwise.
 * @example
 * ```ts
 * isStudyBootstrapOptions({ resamples: 200, confidence: 0.95, unit: 'cluster' }) // true
 * ```
 */
export function isStudyBootstrapOptions(value: unknown): value is StudyBootstrapOptions {
	return holds(() => {
		if (
			!isRecord(value) ||
			!matchesStudyKeys(value, [], ['groups', 'resamples', 'confidence', 'seed', 'unit'])
		)
			return false
		const { groups, resamples, confidence, seed, unit } = value
		return (
			(groups === undefined || isStudyGroups(groups)) &&
			(resamples === undefined || isStudyResamples(resamples)) &&
			(confidence === undefined || isStudyConfidence(confidence)) &&
			(seed === undefined || isStudySeed(seed)) &&
			(unit === undefined || isStudyClusterUnit(unit))
		)
	})
}

/**
 * Checks whether a value configures a paired sign-flip cluster permutation test.
 * @param value - The candidate permutation configuration.
 * @returns True if all present keys carry valid groups, positive draw count, 32-bit unsigned seed, and unit; false otherwise.
 * @example
 * ```ts
 * isStudyPermutationOptions({ draws: 1000, seed: 1, unit: 'cluster' }) // true
 * ```
 */
export function isStudyPermutationOptions(value: unknown): value is StudyPermutationOptions {
	return holds(() => {
		if (!isRecord(value) || !matchesStudyKeys(value, [], ['groups', 'draws', 'seed', 'unit']))
			return false
		const { groups, draws, seed, unit } = value
		return (
			(groups === undefined || isStudyGroups(groups)) &&
			(draws === undefined || isStudyDraws(draws)) &&
			(seed === undefined || isStudySeed(seed)) &&
			(unit === undefined || isStudyClusterUnit(unit))
		)
	})
}

/** Checks whether a value declares positive cooperative time or trial limits for a series group.
 * @param value - The candidate series group budget.
 * @returns True if optional duration and trials are positive finite ceilings; false otherwise.
 * @example
 * ```ts
 * isStudySeriesBudget({ duration: 5000, trials: 4 }) // true
 * ```
 */
export function isStudySeriesBudget(value: unknown): value is StudySeriesBudget {
	return holds(() => {
		if (!isRecord(value) || !matchesStudyKeys(value, [], ['duration', 'trials'])) return false
		const { duration, trials } = value
		return (
			(duration === undefined || (isFiniteNumber(duration) && duration > 0)) &&
			(trials === undefined || (isNumber(trials) && Number.isSafeInteger(trials) && trials > 0))
		)
	})
}
