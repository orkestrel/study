import { createRecorder } from '@orkestrel/test'
import {
	STUDY_INVALID_STOPS,
	STUDY_FINITE_MEASUREMENTS,
	buildStudyStop,
	STUDY_RECORD_FIELDS,
	STUDY_RECORD_INVALID_LIMITS,
} from '../../setupStudy.js'
import {
	STUDY_CLUSTER_UNITS,
	STUDY_LAYERS,
	STUDY_WAGER_START,
} from '../../../src/core/constants.js'
import {
	isStudyBootstrapOptions,
	isStudyClusterUnit,
	isStudyConfidence,
	isStudyDraws,
	isStudyGroups,
	isStudyLayer,
	isStudyPermutationOptions,
	isStudyResamples,
	isStudySeed,
	isStudySeriesBudget,
	isStudyStop,
	isStudyWager,
	isStudyWagerOptions,
} from '../../../src/core/validators.js'
import { describe, expect, it } from 'vitest'
import { STUDY_CAUSES, STUDY_ROLES } from '../../../src/core/constants.js'
import {
	isStudyAllowance,
	isStudyCause,
	isStudyCriterion,
	isStudyDefinition,
	isStudyDigest,
	isStudyErrorCode,
	isStudyGoal,
	isStudyAssessment,
	isStudyJudgment,
	isStudyLabelSheet,
	isStudyLabelTally,
	isStudyLimit,
	isStudyName,
	isStudyProduct,
	isStudyProfile,
	isStudyRecord,
	isStudyDaemon,
	isStudyProvider,
	isStudyRole,
	isStudyRoom,
	isStudyRubric,
	isStudyScenario,
	isStudyTimestamp,
	isStudyUsage,
} from '../../../src/core/validators.js'
import {
	buildStudyDefinition,
	buildStudyDaemonProvider,
	buildStudyDaemonRefusals,
	buildStudyAssessment,
	buildStudyJudgment,
	buildStudyManifest,
	buildStudyProfile,
	buildStudyRubric,
	buildStudyScenario,
	buildStudySettingsProfile,
	STUDY_PROFILE_INVALID_SETTINGS,
	STUDY_PROFILE_SETTINGS,
} from '../../setupStudy.js'

describe('Study validators', () => {
	it('pairs the triage pin and requires the same identity in daemon maintenance', () => {
		const provider = buildStudyDaemonProvider()
		const daemon = provider.daemon
		if (daemon === undefined) throw new Error('Missing daemon fixture')
		const digest = { ...provider.digest, triage: 'c'.repeat(64) }
		const pinned = {
			...provider,
			triage: 'decision',
			digest,
			daemon: {
				...daemon,
				models: [...daemon.models, { name: 'decision', digest: digest.triage }],
			},
		}
		expect(isStudyRole('triage')).toBe(true)
		expect(isStudyProvider(pinned)).toBe(true)
		expect(isStudyProvider({ ...pinned, triage: undefined })).toBe(false)
		expect(isStudyProvider({ ...pinned, digest: provider.digest })).toBe(false)
		expect(isStudyProvider({ ...pinned, daemon })).toBe(false)
		expect(isStudyProvider({ ...pinned, digest: { ...digest, triage: 'd'.repeat(64) } })).toBe(
			false,
		)
	})

	it('loads a declared daemon that names no digest and refuses malformed declarations and a stale version or digest key', () => {
		const provider = buildStudyDaemonProvider()
		const daemon = provider.daemon
		if (daemon === undefined) throw new Error('Missing daemon fixture')
		expect(isStudyProvider(provider)).toBe(true)
		expect(isStudyDaemon(daemon)).toBe(true)
		expect(isStudyDaemon({ ...daemon, digest: 'b'.repeat(64) })).toBe(false)
		expect(isStudyProfile({ ...buildStudyProfile(), provider })).toBe(true)
		expect(
			isStudyProvider({
				...provider,
				judge: provider.model,
				digest: { ...provider.digest, judge: provider.digest.model },
			}),
		).toBe(true)
		for (const candidate of buildStudyDaemonRefusals(provider))
			expect(isStudyProvider(candidate)).toBe(false)
		expect(isStudyProvider({ ...provider, daemon: undefined, url: 'http://example.com' })).toBe(
			true,
		)
	})

	it('accepts only portable bounded names, digest identities and valid canonical timestamps', () => {
		expect(isStudyName('read-memory')).toBe(true)
		expect(isStudyName('')).toBe(false)
		expect(isStudyName('../read')).toBe(false)
		expect(isStudyName('a'.repeat(129))).toBe(false)
		expect(isStudyDigest('a'.repeat(64))).toBe(true)
		expect(isStudyDigest('A'.repeat(64))).toBe(false)
		expect(isStudyDigest('a'.repeat(63))).toBe(false)
		expect(isStudyTimestamp('2026-10-14T12:00:00.000Z')).toBe(true)
		expect(isStudyTimestamp('2026-02-30T12:00:00.000Z')).toBe(false)
		expect(isStudyTimestamp('invalid')).toBe(false)
	})

	it('admits explicit recording allowances and refuses unsafe, zero and misspelled declarations', () => {
		expect(isStudyRecord({ bytes: 4096, calls: 256, duration: 15000 })).toBe(true)
		expect(
			isStudyProfile({
				...buildStudyProfile(),
				record: { bytes: 4096, calls: 256, duration: 15000 },
			}),
		).toBe(true)
		for (const record of [
			{ bytes: 0, calls: 256, duration: 15000 },
			{ bytes: -1, calls: 256, duration: 15000 },
			{ bytes: 1.5, calls: 256, duration: 15000 },
			{ bytes: Number.NaN, calls: 256, duration: 15000 },
			{ bytes: Number.POSITIVE_INFINITY, calls: 256, duration: 15000 },
			{ bytes: Number.MAX_SAFE_INTEGER + 1, calls: 256, duration: 15000 },
			{ bytes: 4096, calls: 256, duration: 15000, extra: true },
		]) {
			expect(isStudyRecord(record)).toBe(false)
			expect(isStudyProfile({ ...buildStudyProfile(), record })).toBe(false)
		}
		for (const field of STUDY_RECORD_FIELDS) {
			const valid = { bytes: 4096, calls: 8, duration: 15000 }
			expect(
				isStudyRecord(Object.fromEntries(Object.entries(valid).filter(([key]) => key !== field))),
			).toBe(false)
			for (const value of STUDY_RECORD_INVALID_LIMITS)
				expect(isStudyRecord({ ...valid, [field]: value })).toBe(false)
		}
	})

	it('rejects unsafe, fractional, nonfinite, negative, unordered and misspelled limits', () => {
		const profile = buildStudyProfile()
		const limit = profile.bounds.request
		expect(isStudyLimit(limit)).toBe(true)
		expect(isStudyAllowance(profile.bounds)).toBe(true)
		expect(isStudyLimit({ ...limit, tokens: Number.MAX_SAFE_INTEGER + 1 })).toBe(false)
		expect(isStudyLimit({ ...limit, duration: 2147483648 })).toBe(false)
		expect(isStudyLimit({ ...limit, duration: 2147483647 })).toBe(true)
		expect(isStudyLimit({ ...limit, duration: -0 })).toBe(false)
		expect(isStudyLimit({ ...limit, calls: 0 })).toBe(false)
		expect(isStudyLimit({ ...limit, bytes: -1 })).toBe(false)
		expect(isStudyLimit({ ...limit, tokens: 1.5 })).toBe(false)
		expect(isStudyLimit({ ...limit, tokens: Infinity })).toBe(false)
		expect(isStudyLimit({ ...limit, tokens: NaN })).toBe(false)
		expect(isStudyLimit({ ...limit, tokens: '100' })).toBe(false)
		expect(isStudyLimit({ ...limit, timeout: 100 })).toBe(false)
		expect(isStudyAllowance({ ...profile.bounds, request: { ...limit, calls: 2 } })).toBe(false)
		expect(isStudyAllowance({ ...profile.bounds, goal: { ...limit, tokens: 99 } })).toBe(false)
		expect(isStudyAllowance({ ...profile.bounds, typo: true })).toBe(false)
	})

	it('requires dense bounded unique goals and exact configuration keys', () => {
		const scenario = buildStudyScenario()
		expect(isStudyScenario(scenario)).toBe(true)
		expect(isStudyGoal({ id: 'write', input: { n: 1 } })).toBe(true)
		expect(isStudyGoal({ id: 'write', input: NaN })).toBe(false)
		expect(isStudyGoal({ id: 'write', input: {}, oracle: true })).toBe(false)
		expect(isStudyScenario({ ...scenario, goals: [] })).toBe(false)
		expect(isStudyScenario({ ...scenario, goals: Array(1) })).toBe(false)
		expect(isStudyScenario({ ...scenario, goals: [scenario.goals[0], scenario.goals[0]] })).toBe(
			false,
		)
		expect(
			isStudyScenario({
				...scenario,
				goals: Array.from({ length: 4097 }, (_value, id) => ({ id: `goal-${id}`, input: {} })),
			}),
		).toBe(false)
		expect(isStudyScenario({ ...scenario, typo: true })).toBe(false)
	})

	it('requires exact explicit repetition permutations with a bounded product', () => {
		const definition = buildStudyDefinition()
		expect(isStudyDefinition(definition)).toBe(true)
		expect(isStudyDefinition({ ...definition, order: [] })).toBe(false)
		expect(isStudyDefinition({ ...definition, order: [['small', 'small']] })).toBe(false)
		expect(isStudyDefinition({ ...definition, order: [['small']] })).toBe(false)
		expect(isStudyDefinition({ ...definition, order: [['small', 'foreign']] })).toBe(false)
		expect(isStudyDefinition({ ...definition, order: Array(1) })).toBe(false)
		expect(isStudyDefinition({ ...definition, arms: Array(2) })).toBe(false)
		expect(isStudyDefinition({ ...definition, retries: 1 })).toBe(false)
		expect(
			isStudyDefinition({
				...definition,
				order: Array.from({ length: 1024 }, () => ['small', 'large']),
			}),
		).toBe(true)
		expect(
			isStudyDefinition({
				...definition,
				order: Array.from({ length: 1025 }, () => ['small', 'large']),
			}),
		).toBe(false)
		expect(isStudyDefinition({ ...definition, repetitions: 2 })).toBe(false)
	})

	it('requires positive room, finite bounds and credential-free HTTP origins', () => {
		const profile = buildStudyProfile()
		const provider = {
			entry: 'dist/index.js',
			url: 'http://127.0.0.1:11435',
			model: 'subject',
			judge: 'judge',
			digest: { model: 'a'.repeat(64), judge: 'b'.repeat(64) },
		}
		expect(isStudyProfile(profile)).toBe(true)
		expect(isStudyRoom(profile.room)).toBe(true)
		expect(isStudyProvider(provider)).toBe(true)
		expect(isStudyProvider({ ...provider, digest: undefined })).toBe(false)
		expect(isStudyProvider({ ...provider, digest: { model: 'a'.repeat(64) } })).toBe(false)
		expect(isStudyProvider({ ...provider, digest: { ...provider.digest, judge: 'mutable' } })).toBe(
			false,
		)
		expect(
			isStudyProvider({ ...provider, digest: { ...provider.digest, extra: 'c'.repeat(64) } }),
		).toBe(false)
		expect(isStudyProvider({ ...provider, url: 'http://user:secret@localhost' })).toBe(false)
		expect(isStudyProvider({ ...provider, url: 'file:///models' })).toBe(false)
		expect(isStudyProvider({ ...provider, url: 'http://localhost/model?key=value' })).toBe(false)
		expect(isStudyProvider({ ...provider, typo: true })).toBe(false)
		expect(isStudyRoom({ ...profile.room, output: 500 })).toBe(false)
		expect(isStudyRoom({ ...profile.room, context: Number.MAX_SAFE_INTEGER + 1 })).toBe(false)
		expect(isStudyRoom({ ...profile.room, output: 0 })).toBe(false)
		expect(isStudyRoom({ ...profile.room, typo: true })).toBe(false)
		expect(isStudyProfile({ ...profile, typo: true })).toBe(false)
		expect(isStudyProfile({ ...profile, agent: '' })).toBe(false)
		expect(isStudyProfile({ ...profile, agent: undefined })).toBe(false)
		expect(isStudyProfile({ ...profile, qualification: '' })).toBe(false)
		expect(isStudyProfile({ ...profile, provider })).toBe(true)
		expect(isStudyProfile({ ...profile, roots: [] })).toBe(false)
		expect(isStudyProfile({ ...profile, roots: ['dist', 'dist'] })).toBe(false)
		expect(isStudyProfile({ ...profile, roots: [' '] })).toBe(false)
	})

	it('admits an omitted judge and refuses a half-declared judge in either direction', () => {
		const provider = {
			entry: 'dist/index.js',
			url: 'http://127.0.0.1:11435',
			model: 'subject',
			digest: { model: 'a'.repeat(64) },
		}
		const profile = buildStudyProfile()
		const pinned = { ...provider.digest, judge: 'b'.repeat(64) }
		expect(isStudyProvider(provider)).toBe(true)
		expect(isStudyProvider({ ...provider, judge: undefined })).toBe(true)
		expect(isStudyProfile({ ...profile, provider })).toBe(true)
		expect(isStudyProvider({ ...provider, judge: 'judge', digest: pinned })).toBe(true)
		expect(isStudyProvider({ ...provider, judge: 'judge' })).toBe(false)
		expect(isStudyProvider({ ...provider, digest: pinned })).toBe(false)
		expect(isStudyProvider({ ...provider, judge: '', digest: pinned })).toBe(false)
		expect(
			isStudyProvider({
				...provider,
				judge: 'judge',
				digest: { ...provider.digest, judge: 'mutable' },
			}),
		).toBe(false)
		expect(isStudyProfile({ ...profile, provider: { ...provider, judge: 'judge' } })).toBe(false)
	})

	it('admits absent or JSON-object driver settings and refuses every other shape', () => {
		const profile = buildStudyProfile()
		const omitted = { ...profile }
		Reflect.deleteProperty(omitted, 'settings')
		expect(Object.hasOwn(omitted, 'settings')).toBe(false)
		expect(isStudyProfile(omitted)).toBe(true)
		expect(isStudyProfile({ ...profile, settings: undefined })).toBe(true)
		for (const settings of STUDY_PROFILE_SETTINGS)
			expect(isStudyProfile(buildStudySettingsProfile(settings))).toBe(true)
		for (const settings of STUDY_PROFILE_INVALID_SETTINGS)
			expect(isStudyProfile({ ...profile, settings })).toBe(false)
		const cycle: Record<string, unknown> = {}
		cycle.self = cycle
		const hostile = Object.defineProperty({}, 'flag', {
			enumerable: true,
			get: () => {
				throw new Error('read')
			},
		})
		const foreign = new Proxy(
			{},
			{
				getPrototypeOf: () => {
					throw new Error('prototype')
				},
			},
		)
		expect(isStudyProfile({ ...profile, settings: cycle })).toBe(false)
		expect(isStudyProfile({ ...profile, settings: hostile })).toBe(false)
		expect(isStudyProfile({ ...profile, settings: foreign })).toBe(false)
		expect(isStudyProfile({ ...profile, setting: {} })).toBe(false)
		expect(isStudyProfile({ ...profile, settings: {}, typo: true })).toBe(false)
	})

	it('requires unique rubric criteria and attributable evidence-supported judgments', () => {
		const rubric = buildStudyRubric()
		const criterion = rubric.criteria[0]
		const judgment = buildStudyJudgment('r1-s1-a1')
		expect(isStudyRubric(rubric)).toBe(true)
		expect(isStudyCriterion(criterion)).toBe(true)
		expect(isStudyCriterion({ ...criterion, method: 'human' })).toBe(false)
		expect(isStudyRubric({ ...rubric, criteria: [...rubric.criteria, criterion] })).toBe(false)
		expect(isStudyRubric({ ...rubric, criteria: Array(1) })).toBe(false)
		expect(isStudyJudgment(judgment)).toBe(true)
		expect(isStudyJudgment({ ...judgment, references: [] })).toBe(false)
		expect(isStudyJudgment({ ...judgment, verdict: 'unknown', references: [] })).toBe(true)
		expect(isStudyJudgment({ ...judgment, references: [' '] })).toBe(false)
		expect(isStudyJudgment({ ...judgment, references: ['same', 'same'] })).toBe(false)
		expect(isStudyJudgment({ ...judgment, reason: ' ' })).toBe(false)
		expect(isStudyJudgment({ ...judgment, verdict: 'invalid' })).toBe(false)
		expect(isStudyJudgment({ ...judgment, typo: true })).toBe(false)
	})

	it('requires nonnegative known usage and honest semantic-label provenance', () => {
		const usage = { role: 'judge', calls: 0, bytes: 0, duration: 0, tokens: undefined }
		const labels = {
			packet: 'a'.repeat(64),
			labeler: 'reviewer',
			version: '1',
			created: '2026-10-14T12:00:00.000Z',
			usage: [usage],
			judgments: [buildStudyJudgment('r1-s1-a1', 'first-read', 'achieved', 'human')],
		}
		expect(isStudyUsage(usage)).toBe(true)
		expect(isStudyUsage({ ...usage, tokens: 0 })).toBe(true)
		expect(isStudyUsage({ ...usage, tokens: -1 })).toBe(false)
		expect(isStudyUsage({ ...usage, bytes: Number.MAX_SAFE_INTEGER + 1 })).toBe(false)
		expect(isStudyUsage({ ...usage, duration: 0.5 })).toBe(false)
		expect(isStudyUsage({ ...usage, calls: -0, duration: -0, tokens: -0, bytes: -0 })).toBe(true)
		expect(isStudyUsage({ ...usage, role: 'foreign' })).toBe(false)
		expect(isStudyUsage({ ...usage, typo: true })).toBe(false)
		expect(isStudyLabelSheet(labels)).toBe(true)
		expect(isStudyLabelSheet({ ...labels, labeler: ' ' })).toBe(false)
		expect(isStudyLabelSheet({ ...labels, packet: '' })).toBe(false)
		expect(isStudyLabelSheet({ ...labels, judgments: [buildStudyJudgment('r1-s1-a1')] })).toBe(
			false,
		)
		expect(
			isStudyLabelSheet({ ...labels, judgments: [...labels.judgments, ...labels.judgments] }),
		).toBe(false)
		expect(isStudyLabelSheet({ ...labels, usage: Array(1) })).toBe(false)
		expect(isStudyLabelSheet({ ...labels, usage: Object.assign([usage], { typo: true }) })).toBe(
			false,
		)
		expect(isStudyLabelSheet({ ...labels, typo: true })).toBe(false)
		const tally = { labeler: 'haiku', answered: 4, missed: 1 }
		expect(isStudyLabelTally(tally)).toBe(true)
		expect(isStudyLabelTally({ ...tally, answered: 0, missed: 0 })).toBe(true)
		expect(isStudyLabelTally({ ...tally, labeler: ' ' })).toBe(false)
		expect(isStudyLabelTally({ ...tally, missed: -1 })).toBe(false)
		expect(isStudyLabelTally({ ...tally, answered: 0.5 })).toBe(false)
		expect(isStudyLabelTally({ ...tally, typo: true })).toBe(false)
		expect(isStudyLabelTally(null)).toBe(false)
		expect(isStudyLabelSheet({ ...labels, controls: [tally] })).toBe(true)
		expect(isStudyLabelSheet({ ...labels, controls: Array(1) })).toBe(false)
		expect(isStudyLabelSheet({ ...labels, controls: Object.assign([tally], { typo: true }) })).toBe(
			false,
		)
	})

	it('accepts JSON products with partial status and refuses non-JSON or hostile output', () => {
		expect(isStudyProduct({ value: { answer: 1 }, partial: true })).toBe(true)
		expect(isStudyProduct({ value: null, partial: false })).toBe(true)
		expect(isStudyProduct({ value: 'retained', partial: false, extra: true })).toBe(true)
		expect(isStudyProduct({ value: undefined, partial: false })).toBe(false)
		expect(isStudyProduct({ value: 'retained' })).toBe(false)
		expect(isStudyProduct({ value: 'retained', partial: 'false' })).toBe(false)
		expect(isStudyProduct({ value: NaN, partial: false })).toBe(false)
		expect(isStudyProduct([])).toBe(false)
		expect(isStudyProduct(null)).toBe(false)
		const cycle: Record<string, unknown> = {}
		cycle.self = cycle
		expect(isStudyProduct({ value: cycle, partial: false })).toBe(false)
		const hostile = new Proxy(
			{ partial: false },
			{
				get() {
					throw new Error('Hostile property read')
				},
			},
		)
		expect(isStudyProduct(hostile)).toBe(false)
		const revoked = Proxy.revocable({}, {})
		revoked.revoke()
		expect(isStudyProduct(revoked.proxy)).toBe(false)
	})

	it('accepts exactly the declared roles and operational causes in their frozen report order', () => {
		expect(STUDY_ROLES).toEqual(['agent', 'judge', 'triage', 'metadata', 'maintenance', 'tool'])
		expect(STUDY_CAUSES).toEqual([
			'capacity',
			'infrastructure',
			'deadline',
			'interrupted',
			'content',
		])
		expect(Object.isFrozen(STUDY_ROLES) && Object.isFrozen(STUDY_CAUSES)).toBe(true)
		for (const role of ['agent', 'judge', 'triage', 'metadata', 'maintenance', 'tool'])
			expect(isStudyRole(role)).toBe(true)
		for (const cause of ['capacity', 'infrastructure', 'deadline', 'interrupted', 'content'])
			expect(isStudyCause(cause)).toBe(true)
		for (const value of ['Agent', 'success', '', undefined, null, 0, ['tool'], { role: 'tool' }]) {
			expect(isStudyRole(value)).toBe(false)
			expect(isStudyCause(value)).toBe(false)
		}
		expect(isStudyRole('capacity')).toBe(false)
		expect(isStudyCause('tool')).toBe(false)
		expect(isStudyCause('Content')).toBe(false)
		expect(isStudyCause('decoder')).toBe(false)
	})

	it('refuses a summary role', () => {
		expect(isStudyRole('summary')).toBe(false)
		expect(STUDY_ROLES).not.toContain('summary')
	})

	it('refuses a room that declares a recap allowance', () => {
		const profile = buildStudyProfile()
		for (const recap of [32, undefined]) {
			const room = { ...profile.room, recap }
			expect(isStudyRoom(room)).toBe(false)
			expect(isStudyProfile({ ...profile, room })).toBe(false)
		}
	})

	it('carries no format counter in a grading identity', () => {
		const assessment = buildStudyAssessment([])
		expect(isStudyAssessment(assessment)).toBe(true)
		expect(Object.hasOwn(assessment, 'version')).toBe(false)
		expect(isStudyAssessment({ ...assessment, version: 1 })).toBe(false)
	})

	it('accepts only declared error codes, never a foreign or case-folded code', () => {
		for (const code of ['CONFIG', 'EVIDENCE', 'CUSTODY', 'CAPACITY', 'FAULT', 'DEADLINE'])
			expect(isStudyErrorCode(code)).toBe(true)
		expect(isStudyErrorCode('ARTIFACT')).toBe(false)
		expect(isStudyErrorCode('ENOENT')).toBe(false)
		expect(isStudyErrorCode('config')).toBe(false)
		expect(isStudyErrorCode('')).toBe(false)
		expect(isStudyErrorCode(undefined)).toBe(false)
		expect(isStudyErrorCode({ code: 'CONFIG' })).toBe(false)
	})

	it('requires SHA bindings, unique attempts and exact grading keys', () => {
		const assessment = buildStudyAssessment(buildStudyManifest().schedule, [
			buildStudyJudgment('r1-s1-a1'),
		])
		expect(isStudyAssessment(assessment)).toBe(true)
		expect(isStudyAssessment({ ...assessment, result: 'result-name' })).toBe(false)
		expect(isStudyAssessment({ ...assessment, labels: 'labels-name' })).toBe(false)
		expect(
			isStudyAssessment({
				...assessment,
				attempts: [...assessment.attempts, ...assessment.attempts],
			}),
		).toBe(false)
		expect(
			isStudyAssessment({
				...assessment,
				judgments: [...assessment.judgments, ...assessment.judgments],
			}),
		).toBe(false)
		expect(isStudyAssessment({ ...assessment, typo: true })).toBe(false)
	})

	it('admits a unique unselected criterion list on a grading and refuses a malformed one', () => {
		const assessment = buildStudyAssessment(buildStudyManifest().schedule)
		expect(isStudyAssessment(assessment)).toBe(true)
		expect(isStudyAssessment({ ...assessment, unselected: ['first-read', 'second-read'] })).toBe(
			true,
		)
		expect(isStudyAssessment({ ...assessment, unselected: [] })).toBe(true)
		expect(isStudyAssessment({ ...assessment, unselected: ['first-read', 'first-read'] })).toBe(
			false,
		)
		expect(isStudyAssessment({ ...assessment, unselected: ['First-read'] })).toBe(false)
		expect(isStudyAssessment({ ...assessment, unselected: 'first-read' })).toBe(false)
		expect(isStudyAssessment({ ...assessment, unselected: [1] })).toBe(false)
		expect(isStudyAssessment({ ...assessment, unselected: undefined })).toBe(true)
	})

	it('contains hostile property reads and cyclic unknown data in total guards', () => {
		const hostile = new Proxy(
			{},
			{
				getPrototypeOf: () => {
					throw new Error('prototype')
				},
			},
		)
		expect(isStudyProfile(hostile)).toBe(false)
		expect(isStudyRubric(hostile)).toBe(false)
		expect(isStudyLabelSheet(hostile)).toBe(false)
		expect(isStudyAssessment(hostile)).toBe(false)
		const cycle: Record<string, unknown> = {}
		cycle.self = cycle
		expect(isStudyGoal({ id: 'cycle', input: cycle })).toBe(false)
		expect(isStudyDefinition(null)).toBe(false)
	})
})

describe('Study stop contracts', () => {
	it('admits every declared layer and refuses off-shape owned stops', () => {
		expect(STUDY_LAYERS).toEqual(['scope', 'window', 'custody', 'meter', 'budget', 'model'])
		expect(Object.isFrozen(STUDY_LAYERS)).toBe(true)
		for (const layer of STUDY_LAYERS) {
			expect(isStudyLayer(layer)).toBe(true)
			expect(isStudyStop(buildStudyStop({ layer }))).toBe(true)
		}
		expect(isStudyLayer('deadline')).toBe(false)
		for (const stop of STUDY_INVALID_STOPS) expect(isStudyStop(stop)).toBe(false)
		expect(isStudyStop({ layer: 'model', id: 'cap' })).toBe(true)
		expect(isStudyStop(buildStudyStop({ max: 0, consumed: -0 }))).toBe(true)
		expect(isStudyStop(buildStudyStop({ max: 0.5, consumed: 1.5 }))).toBe(true)
		for (const measurement of STUDY_FINITE_MEASUREMENTS)
			expect(isStudyStop(buildStudyStop({ max: measurement, consumed: measurement }))).toBe(true)
	})
})

describe('Study wager and series budget validators', () => {
	it('admits valid wager options inside (0, 1) and refuses boundaries, nonfinite values, and throwing reads', () => {
		const valid = [
			{},
			{ rate: undefined, alpha: undefined },
			{ rate: 0.25 },
			{ alpha: 0.05 },
			{ rate: 0.5, alpha: 0.01 },
		]
		for (const candidate of valid) expect(isStudyWagerOptions(candidate)).toBe(true)
		const throwing = Object.defineProperty({}, 'rate', {
			enumerable: true,
			get: () => {
				throw new Error('getter throws')
			},
		})
		const invalid = [
			null,
			42,
			'0.5',
			[],
			{ rate: 0 },
			{ rate: 1 },
			{ rate: -0.1 },
			{ rate: Number.NaN },
			{ rate: Number.POSITIVE_INFINITY },
			{ alpha: 0 },
			{ alpha: 1 },
			{ alpha: -0.05 },
			{ alpha: Number.NaN },
			{ rate: 0.5, extra: true },
			throwing,
		]
		for (const candidate of invalid) expect(isStudyWagerOptions(candidate)).toBe(false)
	})

	it('admits consistent e-process wager states and refuses domain violations or extra properties', () => {
		expect(isStudyWager(STUDY_WAGER_START)).toBe(true)
		expect(
			isStudyWager({
				observations: 4,
				events: 2.5,
				wealth: 3.2,
				evidence: Math.log(3.2),
				stopped: true,
			}),
		).toBe(true)
		const invalid = [
			null,
			{},
			{ ...STUDY_WAGER_START, extra: true },
			{ ...STUDY_WAGER_START, observations: -1 },
			{ ...STUDY_WAGER_START, observations: 1.5 },
			{ ...STUDY_WAGER_START, observations: Number.MAX_SAFE_INTEGER + 1 },
			{ ...STUDY_WAGER_START, events: -0.1 },
			{ ...STUDY_WAGER_START, observations: 2, events: 3 },
			{ ...STUDY_WAGER_START, wealth: 0 },
			{ ...STUDY_WAGER_START, wealth: -1 },
			{ ...STUDY_WAGER_START, wealth: Number.POSITIVE_INFINITY },
			{ ...STUDY_WAGER_START, evidence: Number.NaN },
			{ ...STUDY_WAGER_START, stopped: true },
			{ observations: 0, events: 0, wealth: 2, evidence: Math.log(2), stopped: false },
			{ observations: 2, events: 1, wealth: 2, evidence: 0, stopped: false },
			{ observations: 2, events: 1, wealth: 2, evidence: Math.log(2) + 1e-3, stopped: false },
			{ ...STUDY_WAGER_START, stopped: 'true' },
		]
		for (const candidate of invalid) expect(isStudyWager(candidate)).toBe(false)
	})

	it('admits finite positive series group budgets and refuses zero, fractional trials, and unknown keys', () => {
		const valid = [
			{},
			{ duration: undefined, trials: undefined },
			{ duration: 0.5 },
			{ duration: 5000 },
			{ trials: 1 },
			{ duration: 1000, trials: 4 },
		]
		for (const candidate of valid) expect(isStudySeriesBudget(candidate)).toBe(true)
		const invalid = [
			null,
			[],
			{ duration: 0 },
			{ duration: -1 },
			{ duration: Number.NaN },
			{ duration: Number.POSITIVE_INFINITY },
			{ trials: 0 },
			{ trials: -1 },
			{ trials: 1.5 },
			{ trials: Number.MAX_SAFE_INTEGER + 1 },
			{ extra: 1 },
		]
		for (const candidate of invalid) expect(isStudySeriesBudget(candidate)).toBe(false)
	})

	it('validates cluster units, dense groups, and bootstrap/permutation option shapes without throwing', () => {
		for (const unit of STUDY_CLUSTER_UNITS) expect(isStudyClusterUnit(unit)).toBe(true)
		expect(isStudyClusterUnit('invalid')).toBe(false)
		expect(isStudyResamples(2)).toBe(true)
		expect(isStudyResamples(1)).toBe(false)
		expect(isStudyResamples(2.5)).toBe(false)
		expect(isStudyDraws(1)).toBe(true)
		expect(isStudyDraws(0)).toBe(false)
		expect(isStudyDraws(1.5)).toBe(false)
		expect(isStudyConfidence(0.95)).toBe(true)
		expect(isStudyConfidence(0)).toBe(false)
		expect(isStudyConfidence(1)).toBe(false)
		expect(isStudySeed(0)).toBe(true)
		expect(isStudySeed(0xffffffff)).toBe(true)
		expect(isStudySeed(-1)).toBe(false)
		expect(isStudySeed(0x1_0000_0000)).toBe(false)
		expect(isStudyGroups([])).toBe(true)
		expect(isStudyGroups(['g1', undefined, 'g2'])).toBe(true)
		expect(isStudyGroups([''])).toBe(false)
		const sparse: Array<string | undefined> = []
		sparse.length = 2
		expect(isStudyGroups(sparse)).toBe(false)
		const groupReads = createRecorder<readonly []>()
		const countedGroups: Array<string | undefined> = []
		Object.defineProperty(countedGroups, 0, {
			enumerable: true,
			get() {
				groupReads.handler()
				return 'g1'
			},
		})
		expect(isStudyGroups(countedGroups)).toBe(true)
		expect(groupReads.calls).toHaveLength(1)
		const throwingGroups: Array<string | undefined> = []
		Object.defineProperty(throwingGroups, 0, {
			enumerable: true,
			get() {
				throw new Error('throwing group')
			},
		})
		expect(isStudyGroups(throwingGroups)).toBe(false)
		expect(isStudyBootstrapOptions({})).toBe(true)
		expect(
			isStudyBootstrapOptions({
				groups: ['a', undefined],
				resamples: 2,
				confidence: 0.9,
				seed: 0,
				unit: 'observation',
			}),
		).toBe(true)
		for (const bad of [
			null,
			[],
			{ resamples: 1 },
			{ confidence: 0 },
			{ confidence: 1 },
			{ seed: -1 },
			{ seed: 0x1_0000_0000 },
			{ unit: 'other' },
			{ groups: [''] },
			{ extra: 1 },
		])
			expect(isStudyBootstrapOptions(bad)).toBe(false)
		expect(isStudyPermutationOptions({})).toBe(true)
		expect(
			isStudyPermutationOptions({
				groups: ['a', 'b'],
				draws: 1,
				seed: 0xffffffff,
				unit: 'cluster',
			}),
		).toBe(true)
		for (const bad of [null, [], { draws: 0 }, { seed: -1 }, { unit: 'other' }, { extra: 1 }])
			expect(isStudyPermutationOptions(bad)).toBe(false)
		const hostile = new Proxy(
			{},
			{
				ownKeys() {
					throw new Error('hostile')
				},
			},
		)
		expect(isStudyBootstrapOptions(hostile)).toBe(false)
		expect(isStudyPermutationOptions(hostile)).toBe(false)
		expect(isStudyGroups(hostile)).toBe(false)
	})
})
