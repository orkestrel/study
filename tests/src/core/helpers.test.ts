import type { StudyLabelSheet, StudyWager } from '../../../src/core/types.js'
import { createRecorder, requireValue } from '@orkestrel/test'
import { studyStopToJSON } from '../../../src/core/helpers.js'
import {
	STUDY_MEDIAN_SAMPLES,
	STUDY_QUANTILE_CASES,
	STUDY_QUANTILE_INVALID,
	STUDY_QUANTILE_INVALID_VALUES,
	buildStudyStop,
} from '../../setupStudy.js'
import { describe, expect, it } from 'vitest'
import {
	scanStudyJSONFaults,
	aggregateStudyClusters,
	buildStudySchedule,
	computeStudyBootstrap,
	computeStudyPermutation,
	computeStudyQuantile,
	computeStudyScores,
	filterStudyCriteria,
	filterStudyGoals,
	filterStudySchedule,
	indexStudyFirsts,
	matchesStudyKeys,
	normalizeStudyProfile,
	omitStudyAbsent,
	refuseStudyOption,
	scanStudyLabelSheetFaults,
	validateStudyInputs,
} from '../../../src/core/helpers.js'
import { StudyError } from '../../../src/core/errors.js'
import {
	STUDY_UNQUALIFIED_PURPOSES,
	buildStudyDefinition,
	buildStudyDaemonProvider,
	buildStudyHole,
	buildStudyAssessment,
	buildStudyJudgment,
	buildStudyManifest,
	buildStudyProfile,
	buildStudyRubric,
	buildStudyScenario,
} from '../../setupStudy.js'
import {
	STUDY_WAGER_ALPHA,
	STUDY_WAGER_RATE,
	STUDY_WAGER_START,
	STUDY_WAGER_TOLERANCE,
} from '../../../src/core/constants.js'
import { advanceStudyWager, snapshotStudyRecord } from '../../../src/core/helpers.js'
import { isStudyWagerOptions } from '../../../src/core/validators.js'

describe('Study core helpers', () => {
	it('omits undefined entries in order and keeps falsy declared values', () => {
		expect(
			Object.keys(omitStudyAbsent({ a: 1, b: undefined, c: 0, d: false, e: null, f: '' })),
		).toEqual(['a', 'c', 'd', 'e', 'f'])
		expect(omitStudyAbsent({})).toEqual({})
		expect(omitStudyAbsent({ b: undefined })).toEqual({})
	})

	it('normalizes a profile so every undeclared optional role is absent and the declared order holds', () => {
		const base = buildStudyProfile()
		expect(normalizeStudyProfile({ ...base, record: undefined })).not.toHaveProperty('record')
		expect(
			normalizeStudyProfile({ ...base, record: { bytes: 4096, calls: 256, duration: 15000 } }),
		).toHaveProperty('record', {
			bytes: 4096,
			calls: 256,
			duration: 15000,
		})
		const absent = normalizeStudyProfile(base)
		expect(Object.keys(absent)).toEqual(['name', 'agent', 'subject', 'roots', 'bounds', 'room'])
		const provider = {
			entry: 'dist/index.js',
			url: 'http://127.0.0.1:11435',
			model: 'subject',
			judge: undefined,
			digest: { model: 'a'.repeat(64), judge: undefined },
		}
		const plain = normalizeStudyProfile({ ...base, provider })
		expect(JSON.stringify(plain)).not.toMatch(/judge/)
		expect(plain).toEqual({
			...absent,
			room: { context: 512, output: 32, safety: 16, think: false },
			provider: {
				entry: provider.entry,
				url: provider.url,
				model: 'subject',
				digest: { model: 'a'.repeat(64) },
			},
		})
		const declared = normalizeStudyProfile({
			...base,
			provider: {
				...provider,
				judge: 'judge',
				digest: { model: 'a'.repeat(64), judge: 'b'.repeat(64) },
			},
		})
		expect(JSON.stringify(declared)).toContain('"judge":"judge"')
		expect(JSON.stringify(declared)).toContain(`"judge":"${'b'.repeat(64)}"`)
	})

	it('normalizes an absent daemon environment while retaining declared daemon identities', () => {
		const provider = buildStudyDaemonProvider()
		const daemon = provider.daemon
		if (daemon === undefined) throw new Error('Missing daemon fixture')
		expect(
			normalizeStudyProfile({
				...buildStudyProfile(),
				provider: { ...provider, daemon: { ...daemon, environment: undefined } },
			}),
		).toHaveProperty('provider.daemon', {
			executable: daemon.executable,
			models: daemon.models,
		})
		expect(normalizeStudyProfile({ ...buildStudyProfile(), provider })).toHaveProperty(
			'provider.daemon.environment',
			{ OLLAMA_MODELS: '/models' },
		)
	})

	it('requires own exact enumerable data fields without invoking accessors', () => {
		expect(matchesStudyKeys({ id: 'one' }, ['id'])).toBe(true)
		expect(matchesStudyKeys({ id: 'one', optional: undefined }, ['id'], ['optional'])).toBe(true)
		expect(matchesStudyKeys({ id: 'one', typo: true }, ['id'])).toBe(false)
		expect(matchesStudyKeys(Object.create({ id: 'one' }), ['id'])).toBe(false)
		expect(
			matchesStudyKeys(
				Object.defineProperty({}, 'id', {
					get: () => {
						throw new Error('read')
					},
					enumerable: true,
				}),
				['id'],
			),
		).toBe(false)
		expect(matchesStudyKeys({ id: 'one', [Symbol('extra')]: true }, ['id'])).toBe(false)
		expect(matchesStudyKeys(Object.defineProperty({}, 'id', { value: 'one' }), ['id'])).toBe(false)
		const revoked = Proxy.revocable({}, {})
		revoked.revoke()
		expect(matchesStudyKeys(revoked.proxy, [])).toBe(false)
		expect(
			matchesStudyKeys(
				new Proxy(
					{},
					{
						ownKeys: () => {
							throw new Error('keys')
						},
					},
				),
				[],
			),
		).toBe(false)
	})

	it('preserves row order and keeps every repetition distinct with portable unique ids', () => {
		const schedule = buildStudySchedule(buildStudyDefinition(), [
			buildStudyScenario('second'),
			buildStudyScenario(),
		])
		expect(schedule).toEqual([
			{ id: 'r1-s1-a2', scenario: 'first', arm: 'large', repetition: 0 },
			{ id: 'r1-s1-a1', scenario: 'first', arm: 'small', repetition: 0 },
			{ id: 'r1-s2-a2', scenario: 'second', arm: 'large', repetition: 0 },
			{ id: 'r1-s2-a1', scenario: 'second', arm: 'small', repetition: 0 },
			{ id: 'r2-s1-a1', scenario: 'first', arm: 'small', repetition: 1 },
			{ id: 'r2-s1-a2', scenario: 'first', arm: 'large', repetition: 1 },
			{ id: 'r2-s2-a1', scenario: 'second', arm: 'small', repetition: 1 },
			{ id: 'r2-s2-a2', scenario: 'second', arm: 'large', repetition: 1 },
		])
		expect(new Set(schedule.map((trial) => trial.id)).size).toBe(8)
		expect(Object.isFrozen(schedule)).toBe(true)
		expect(schedule.every(Object.isFrozen)).toBe(true)
	})

	it('rejects duplicate, missing, foreign and oversized scenario populations', () => {
		const definition = buildStudyDefinition()
		const scenarios = [buildStudyScenario(), buildStudyScenario('second')]
		expect(() =>
			buildStudySchedule(definition, [...scenarios, scenarios[0] ?? buildStudyScenario()]),
		).toThrow(StudyError)
		expect(() => buildStudySchedule(definition, [buildStudyScenario()])).toThrow(StudyError)
		expect(() =>
			buildStudySchedule(definition, [buildStudyScenario(), buildStudyScenario('foreign')]),
		).toThrow(StudyError)
		expect(() =>
			buildStudySchedule(
				buildStudyDefinition({ order: Array.from({ length: 1025 }, () => ['small', 'large']) }),
				scenarios,
			),
		).toThrow(StudyError)
	})

	it('enforces a valid profile, all criterion references, complete goal coverage, purpose and room allowances', () => {
		const manifest = buildStudyManifest()
		const rubric = buildStudyRubric()
		const profile = { ...buildStudyProfile(), qualification: 'tmp/studies/capacity' }
		expect(() =>
			validateStudyInputs(manifest.definition, manifest.scenarios, rubric, profile),
		).not.toThrow()
		// A profile that fails its own guard is refused even when every cross-reference and allowance holds.
		expect(() =>
			validateStudyInputs(manifest.definition, manifest.scenarios, rubric, {
				...profile,
				roots: [],
			}),
		).toThrow('Invalid rubric or profile')
		expect(() =>
			validateStudyInputs(
				manifest.definition,
				manifest.scenarios,
				{ ...rubric, criteria: rubric.criteria.slice(1) },
				profile,
			),
		).toThrow(StudyError)
		expect(() =>
			validateStudyInputs(
				manifest.definition,
				manifest.scenarios,
				{
					...rubric,
					criteria: rubric.criteria.map((criterion) => ({ ...criterion, goal: 'foreign' })),
				},
				profile,
			),
		).toThrow(StudyError)
		expect(() =>
			validateStudyInputs(
				{ ...manifest.definition, purpose: 'mechanism' },
				manifest.scenarios,
				rubric,
				profile,
			),
		).toThrow(StudyError)
		expect(() =>
			validateStudyInputs(manifest.definition, manifest.scenarios, rubric, {
				...profile,
				room: { ...profile.room, output: 101 },
			}),
		).toThrow(StudyError)
		expect(() =>
			validateStudyInputs(manifest.definition, manifest.scenarios, rubric, {
				...profile,
				room: { ...profile.room, context: 110 },
			}),
		).toThrow(StudyError)
		expect(() =>
			validateStudyInputs(
				manifest.definition,
				manifest.scenarios,
				{ ...rubric, version: '2' },
				profile,
			),
		).not.toThrow()
	})

	it('binds rubric paths independently of versioned regrading over the same execution', () => {
		const original = buildStudyManifest()
		const manifest = { ...original, definition: { ...original.definition, rubric: 'rubric.json' } }
		const rubric = buildStudyRubric()
		const assessment = buildStudyAssessment(manifest.schedule)
		expect(() =>
			validateStudyInputs(manifest.definition, manifest.scenarios, rubric, {
				...buildStudyProfile(),
				qualification: 'tmp/studies/capacity',
			}),
		).not.toThrow()
		const first = computeStudyScores(manifest, rubric, assessment)
		const revised = { ...rubric, version: '2' }
		expect(
			computeStudyScores(manifest, revised, { ...assessment, rubric: 'd'.repeat(64) }),
		).toEqual(first)
		expect(manifest.definition.rubric).toBe('rubric.json')
		expect(manifest.schedule).toBe(original.schedule)
		expect(() =>
			computeStudyScores(manifest, { ...revised, criteria: revised.criteria.slice(1) }, assessment),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(
				manifest,
				{
					...revised,
					criteria: revised.criteria.map((criterion) => ({ ...criterion, goal: 'foreign' })),
				},
				assessment,
			),
		).toThrow(StudyError)
	})

	it('requires a capacity qualification for quality after existing room and coverage checks', () => {
		const manifest = buildStudyManifest()
		const definition = { ...manifest.definition, purpose: 'quality' as const }
		const profile = buildStudyProfile()
		const rubric = buildStudyRubric()
		expect(() => validateStudyInputs(definition, manifest.scenarios, rubric, profile)).toThrow(
			expect.objectContaining({
				code: 'CONFIG',
				message: 'Quality studies require a capacity qualification',
			}),
		)
		expect(() =>
			validateStudyInputs(definition, manifest.scenarios, rubric, {
				...profile,
				room: { ...profile.room, context: 110 },
			}),
		).toThrow('Request allowance does not fit the model room')
		expect(() =>
			validateStudyInputs(
				definition,
				manifest.scenarios,
				{ ...rubric, criteria: rubric.criteria.slice(1) },
				profile,
			),
		).toThrow('Every declared goal needs a criterion')
		expect(() =>
			validateStudyInputs(definition, manifest.scenarios, rubric, {
				...profile,
				qualification: 'tmp/studies/capacity',
			}),
		).not.toThrow()
		const mechanical = {
			...rubric,
			criteria: rubric.criteria.map((criterion) => ({ ...criterion, method: 'state' as const })),
		}
		for (const purpose of STUDY_UNQUALIFIED_PURPOSES)
			expect(() =>
				validateStudyInputs({ ...definition, purpose }, manifest.scenarios, mechanical, profile),
			).not.toThrow()
	})

	it('retains unserved and missing judgments in each complete horizon', () => {
		const manifest = buildStudyManifest()
		const rubric = buildStudyRubric()
		const assessment = buildStudyAssessment(manifest.schedule)
		expect(computeStudyScores(manifest, rubric, assessment)).toEqual(
			['small', 'large'].map((arm) => ({
				arm,
				total: 8,
				achieved: 0,
				unsuccessful: 0,
				unknown: 8,
				critical: 0,
				lower: 0,
				upper: 1,
				coverage: 0,
			})),
		)
		const judged = {
			...assessment,
			judgments: [
				buildStudyJudgment('r1-s1-a1'),
				buildStudyJudgment('r2-s1-a1', 'first-write', 'unsuccessful'),
				buildStudyJudgment('r1-s1-a1', 'first-read', 'unknown', 'human'),
			],
		}
		expect(computeStudyScores(manifest, rubric, judged)).toEqual([
			{
				arm: 'small',
				total: 8,
				achieved: 1,
				unsuccessful: 1,
				unknown: 6,
				critical: 1,
				lower: 0.125,
				upper: 0.875,
				coverage: 0.25,
			},
			{
				arm: 'large',
				total: 8,
				achieved: 0,
				unsuccessful: 0,
				unknown: 8,
				critical: 0,
				lower: 0,
				upper: 1,
				coverage: 0,
			},
		])
	})

	it('rejects incomplete schedules, mismatched attempts, foreign or duplicate judgments and methods', () => {
		const manifest = buildStudyManifest()
		const rubric = buildStudyRubric()
		const assessment = buildStudyAssessment(manifest.schedule)
		const judgment = buildStudyJudgment('r1-s1-a1')
		expect(() =>
			computeStudyScores({ ...manifest, schedule: manifest.schedule.slice(1) }, rubric, assessment),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(
				{ ...manifest, schedule: [...manifest.schedule].reverse() },
				rubric,
				assessment,
			),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(manifest, rubric, {
				...assessment,
				attempts: assessment.attempts.slice(1),
			}),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(manifest, rubric, {
				...assessment,
				attempts: [...assessment.attempts.slice(1), 'foreign'],
			}),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(manifest, rubric, { ...assessment, judgments: [judgment, judgment] }),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(manifest, rubric, {
				...assessment,
				judgments: [buildStudyJudgment('foreign')],
			}),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(manifest, rubric, {
				...assessment,
				judgments: [buildStudyJudgment('r1-s1-a1', 'second-write')],
			}),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(manifest, rubric, {
				...assessment,
				judgments: [buildStudyJudgment('r1-s1-a1', 'first-write', 'achieved', 'human')],
			}),
		).toThrow(StudyError)
		expect(() =>
			computeStudyScores(manifest, rubric, {
				...assessment,
				judgments: [buildStudyJudgment('r1-s1-a1', 'first-read', 'achieved', 'state')],
			}),
		).toThrow(StudyError)
	})

	it('projects each unknown stop reading to null and preserves distinct known readings', () => {
		expect(studyStopToJSON(buildStudyStop())).toEqual({
			layer: 'model',
			id: 'num_predict',
			max: 8,
			consumed: 9,
		})
		expect(studyStopToJSON(buildStudyStop({ max: undefined, consumed: undefined }))).toEqual({
			layer: 'model',
			id: 'num_predict',
			max: null,
			consumed: null,
		})
	})

	it('filters a schedule to the trial a selection names and keeps every trial without one', () => {
		const schedule = buildStudyManifest().schedule
		expect(filterStudySchedule(schedule, undefined)).toEqual(schedule)
		expect(filterStudySchedule(schedule, 'r2-s1-a2')).toEqual([
			{ id: 'r2-s1-a2', scenario: 'first', arm: 'large', repetition: 1 },
		])
		expect(filterStudySchedule(schedule, 'r9-s9-a9')).toEqual([])
		expect(filterStudySchedule([], 'r1-s1-a1')).toEqual([])
		expect(schedule).toHaveLength(8)
	})

	it('projects goals to an inclusive declared range and refuses an absent or reversed range as empty', () => {
		const goals = ['g1', 'g2', 'g3', 'g4'].map((id) => ({ id, input: id }))
		expect(filterStudyGoals(goals, undefined)).toEqual(goals)
		expect(filterStudyGoals(goals, { first: 'g2', last: 'g3' })).toEqual([goals[1], goals[2]])
		expect(filterStudyGoals(goals, { first: 'g3', last: 'g3' })).toEqual([goals[2]])
		expect(filterStudyGoals(goals, { first: 'g1', last: 'g4' })).toEqual(goals)
		expect(filterStudyGoals(goals, { first: 'g3', last: 'g2' })).toEqual([])
		expect(filterStudyGoals(goals, { first: 'g0', last: 'g2' })).toEqual([])
		expect(filterStudyGoals(goals, { first: 'g2', last: 'g9' })).toEqual([])
		expect(filterStudyGoals([], { first: 'g1', last: 'g1' })).toEqual([])
		expect(goals.map((goal) => goal.id)).toEqual(['g1', 'g2', 'g3', 'g4'])
	})

	it('keeps the criteria whose scenario and goal the scenarios declare, in rubric order', () => {
		const criteria = buildStudyRubric().criteria
		const scenarios = [buildStudyScenario('second'), buildStudyScenario()]
		expect(filterStudyCriteria(criteria, scenarios)).toEqual(criteria)
		const projected = [{ id: 'second', goals: [{ id: 'read', input: [] }] }, buildStudyScenario()]
		expect(filterStudyCriteria(criteria, projected).map((criterion) => criterion.id)).toEqual([
			'first-write',
			'first-read',
			'second-read',
		])
		expect(filterStudyCriteria(criteria, [])).toEqual([])
		expect(filterStudyCriteria([], scenarios)).toEqual([])
	})

	it('scores a selected manifest over its scheduled arms and leaves an unselected manifest unchanged', () => {
		const manifest = buildStudyManifest()
		const rubric = buildStudyRubric()
		const unselected = computeStudyScores(manifest, rubric, buildStudyAssessment(manifest.schedule))
		expect(unselected.map((score) => score.arm)).toEqual(['small', 'large'])
		const schedule = manifest.schedule.filter((trial) => trial.id === 'r2-s1-a2')
		const selection = { trial: 'r2-s1-a2', goals: undefined, seed: undefined }
		const selected = { ...manifest, schedule, selection }
		const scores = computeStudyScores(
			selected,
			rubric,
			buildStudyAssessment(schedule, [buildStudyJudgment('r2-s1-a2')]),
		)
		expect(scores).toEqual([
			{
				arm: 'large',
				total: 2,
				achieved: 1,
				unsuccessful: 0,
				unknown: 1,
				critical: 0,
				lower: 0.5,
				upper: 1,
				coverage: 0.5,
			},
		])
		expect(
			scores.flatMap((score) => [score.lower, score.upper, score.coverage]).every(Number.isFinite),
		).toBe(true)
		expect(() =>
			computeStudyScores(
				{ ...manifest, selection },
				rubric,
				buildStudyAssessment(manifest.schedule),
			),
		).toThrow(/Manifest schedule differs/)
		expect(() =>
			computeStudyScores({ ...manifest, schedule }, rubric, buildStudyAssessment(schedule)),
		).toThrow(/Manifest schedule differs/)
	})
})

describe('scanStudyJSONFaults', () => {
	it('names each member that is not plain JSON data, without reading an accessor', () => {
		const reads = createRecorder<readonly []>()
		const accessor = Object.defineProperty({}, 'held', {
			enumerable: true,
			get: () => reads.handler(),
		})
		expect(
			scanStudyJSONFaults({
				kept: [1, 'two', true, null, { deep: 3 }],
				absent: undefined,
				list: [undefined],
				nested: { number: Number.NaN },
				accessor,
			}),
		).toEqual([
			'absent: holds no JSON value',
			'list.0: holds no JSON value',
			'nested.number: holds no JSON value',
			'accessor.held: is not a data property',
		])
		expect(reads.calls).toEqual([])
		expect(scanStudyJSONFaults(undefined)).toEqual(['value: holds no JSON value'])
		expect(scanStudyJSONFaults({ [Symbol.iterator]: 1 })).toEqual(['value: holds a symbol key'])
	})
})

describe('computeStudyQuantile', () => {
	it('interpolates linearly between the closest ranks of the sorted values', () => {
		for (const { values, quantile, expected } of STUDY_QUANTILE_CASES)
			expect(computeStudyQuantile(values, quantile)).toBeCloseTo(expected, 12)
	})

	it('equals the middle value or the mean of the middle pair at the median', () => {
		for (const values of STUDY_MEDIAN_SAMPLES) {
			const sorted = values.toSorted((left, right) => left - right)
			const middle = Math.floor(sorted.length / 2)
			const desk =
				sorted.length % 2 === 0
					? (requireValue(sorted[middle - 1]) + requireValue(sorted[middle])) / 2
					: requireValue(sorted[middle])
			expect(computeStudyQuantile(values, 0.5)).toBe(desk)
		}
	})

	it('differs from a floor-rank quantile on an even count', () => {
		const values = [4, 1, 3, 2]
		const sorted = values.toSorted((left, right) => left - right)
		const ranks = [
			sorted[Math.floor(0.5 * sorted.length)],
			sorted[Math.floor(0.5 * (sorted.length - 1))],
		]
		expect(ranks).toEqual([3, 2])
		expect(ranks).not.toContain(computeStudyQuantile(values, 0.5))
	})

	it('returns undefined for no values and leaves the caller order unchanged', () => {
		expect(computeStudyQuantile([], 0.5)).toBeUndefined()
		const values = Object.freeze([9, 1, 5])
		expect(computeStudyQuantile(values, 0)).toBe(1)
		expect(values).toEqual([9, 1, 5])
	})

	it('refuses a quantile outside 0 to 1 and a value that is not finite', () => {
		for (const quantile of STUDY_QUANTILE_INVALID)
			expect(() => computeStudyQuantile([1, 2], quantile)).toThrow(
				expect.objectContaining({ code: 'CONFIG', message: expect.stringContaining('quantile') }),
			)
		for (const values of STUDY_QUANTILE_INVALID_VALUES)
			expect(() => computeStudyQuantile(values, 0.5)).toThrow(
				expect.objectContaining({ code: 'CONFIG', message: expect.stringContaining('values') }),
			)
	})
})

describe('indexStudyFirsts', () => {
	it('maps each value to its lowest index when the repeats sit first, in the middle, and last', () => {
		const firsts = indexStudyFirsts(['saved', 'read', 'write', 'read', 'saved', 'write'])
		expect(firsts.size).toBe(3)
		expect(firsts.get('saved')).toBe(0)
		expect(firsts.get('read')).toBe(1)
		expect(firsts.get('write')).toBe(2)
		expect(indexStudyFirsts(['saved', 'read', 'read']).get('read')).toBe(1)
	})

	it('gives a leading, middle, or trailing hole no index', () => {
		const leading = indexStudyFirsts(buildStudyHole(['saved', 'saved', 'read'], 0))
		expect([leading.get('saved'), leading.get('read'), leading.has(undefined)]).toEqual([
			1,
			2,
			false,
		])
		const middle = indexStudyFirsts(buildStudyHole(['saved', 'read', 'read', 'saved'], 1))
		expect([middle.get('saved'), middle.get('read'), middle.has(undefined)]).toEqual([0, 2, false])
		const trailing = indexStudyFirsts(buildStudyHole(['saved', 'saved', 'read'], 2))
		expect([trailing.size, trailing.get('saved'), trailing.has(undefined)]).toEqual([1, 0, false])
	})

	it('keeps an undefined value and an inherited name as data', () => {
		const firsts = indexStudyFirsts([undefined, '__proto__', undefined, 'constructor', '__proto__'])
		expect([
			firsts.size,
			firsts.get(undefined),
			firsts.get('__proto__'),
			firsts.get('constructor'),
		]).toEqual([3, 0, 1, 3])
		expect(firsts.get('toString')).toBeUndefined()
	})

	it('agrees with indexOf at every index of a sparse list, each hole and the end included', () => {
		const lists = [
			buildStudyHole(['saved', 'read', 'saved', 'read'], 0),
			buildStudyHole(['saved', undefined, 'saved', undefined, 'read'], 2),
			buildStudyHole(['saved', 'saved', 'read', 'saved'], 3),
		]
		for (const list of lists) {
			const firsts = indexStudyFirsts(list)
			const indices = Array.from({ length: list.length + 1 }, (_, index) => index)
			expect(indices.map((index) => firsts.get(list[index]) === index)).toEqual(
				indices.map((index) => list.indexOf(list[index]) === index),
			)
		}
	})
})

describe('scanStudyLabelSheetFaults', () => {
	it('names each later repeat of a trial and criterion pair when the repeats sit first, in the middle, and last', () => {
		const trials = ['first', 'second', 'first', 'third', 'second', 'third']
		const labels: StudyLabelSheet = {
			packet: 'a'.repeat(64),
			labeler: 'first',
			version: '1',
			created: '2026-11-02T00:00:00.000Z',
			usage: [],
			judgments: trials.map((trial) => buildStudyJudgment(trial)),
		}
		expect(scanStudyLabelSheetFaults(labels)).toEqual([
			'judgments.2: repeats its trial and criterion',
			'judgments.4: repeats its trial and criterion',
			'judgments.5: repeats its trial and criterion',
		])
	})

	it('passes over a leading, middle, or trailing hole and names only the later repeats around it', () => {
		const sheets = [
			[buildStudyHole(['first', 'first', 'second', 'first'], 0), ['judgments.3']],
			[buildStudyHole(['first', 'second', 'first', 'second'], 1), ['judgments.2']],
			[buildStudyHole(['first', 'first', 'second'], 2), ['judgments.1']],
		] as const
		for (const [trials, paths] of sheets) {
			const labels: StudyLabelSheet = {
				packet: 'a'.repeat(64),
				labeler: 'first',
				version: '1',
				created: '2026-11-02T00:00:00.000Z',
				usage: [],
				judgments: trials.map((trial) => buildStudyJudgment(trial)),
			}
			expect(scanStudyLabelSheetFaults(labels)).toEqual(
				paths.map((path) => `${path}: repeats its trial and criterion`),
			)
		}
	})
})

describe('advanceStudyWager', () => {
	it('exposes frozen default sequential e-process constants matching alpha = 0.05 and rate = 0.5', () => {
		expect(STUDY_WAGER_ALPHA).toBe(0.05)
		expect(STUDY_WAGER_RATE).toBe(0.5)
		expect(Object.isFrozen(STUDY_WAGER_START)).toBe(true)
		expect(STUDY_WAGER_START).toEqual({
			observations: 0,
			events: 0,
			wealth: 1,
			evidence: 0,
			stopped: false,
		})
	})

	it('updates wealth through Krichevsky-Trofimov plug-in Kelly sizing for booleans and [0, 1] scalars', () => {
		const step1 = advanceStudyWager(STUDY_WAGER_START, true)
		expect(Object.isFrozen(step1)).toBe(true)
		expect(step1).toEqual({
			observations: 1,
			events: 1,
			wealth: 1,
			evidence: 0,
			stopped: false,
		})
		const step2 = advanceStudyWager(step1, true)
		expect(step2.observations).toBe(2)
		expect(step2.events).toBe(2)
		expect(step2.wealth).toBeCloseTo(1.5, 12)
		expect(step2.evidence).toBeCloseTo(Math.log(1.5), 12)
		expect(step2.stopped).toBe(false)

		const fractional = advanceStudyWager(STUDY_WAGER_START, 0.75, { rate: 0.25, alpha: 0.1 })
		expect(fractional.observations).toBe(1)
		expect(fractional.events).toBe(0.75)
		expect(fractional.wealth).toBeGreaterThan(1)
		expect(fractional.evidence).toBeCloseTo(Math.log(fractional.wealth), 12)
		expect(fractional.stopped).toBe(false)
	})

	it('stops after wealth crosses 1 / alpha and freezes subsequent updates', () => {
		const steps = Array.from({ length: 12 }, () => true)
		const terminal = steps.reduce(
			(wager, observation) => advanceStudyWager(wager, observation, { rate: 0.1, alpha: 0.05 }),
			STUDY_WAGER_START,
		)
		expect(terminal.stopped).toBe(true)
		expect(terminal.wealth).toBeGreaterThanOrEqual(20)
		expect(terminal.observations).toBeLessThan(12)
		const afterStop = advanceStudyWager(terminal, false, { rate: 0.1, alpha: 0.05 })
		expect(afterStop).toEqual(terminal)
	})

	it('controls anytime false stops on null-rate alternation while keeping positive finite wealth', () => {
		const draws = Array.from({ length: 200 }, (_, index) => index % 2 === 0)
		const finalWager = draws.reduce(
			(wager, observation) => advanceStudyWager(wager, observation),
			STUDY_WAGER_START,
		)
		expect(finalWager.observations).toBe(200)
		expect(finalWager.events).toBe(100)
		expect(finalWager.wealth).toBeGreaterThan(0)
		expect(Number.isFinite(finalWager.evidence)).toBe(true)
		expect(finalWager.stopped).toBe(false)
	})

	it('refuses invalid wager states, out-of-range observations, malformed options, and throwing accessors with CONFIG', () => {
		const throwing: StudyWager = { ...STUDY_WAGER_START }
		Object.defineProperty(throwing, 'wealth', {
			enumerable: true,
			get: () => {
				throw new Error('boom')
			},
		})
		const badCases = [
			[{ ...STUDY_WAGER_START, wealth: 0 }, true, undefined],
			[STUDY_WAGER_START, -0.01, undefined],
			[STUDY_WAGER_START, 1.01, undefined],
			[STUDY_WAGER_START, Number.NaN, undefined],
			[STUDY_WAGER_START, Number.POSITIVE_INFINITY, undefined],
			[STUDY_WAGER_START, true, { rate: 0 }],
			[STUDY_WAGER_START, true, { alpha: 1 }],
			[throwing, true, undefined],
		] as const
		expect(STUDY_WAGER_TOLERANCE).toBe(0.000001)
		expect(snapshotStudyRecord(undefined, isStudyWagerOptions, 'bad options')).toBeUndefined()
		expect(
			snapshotStudyRecord({ rate: 0.5, alpha: 0.05 }, isStudyWagerOptions, 'bad options'),
		).toEqual({
			rate: 0.5,
			alpha: 0.05,
		})
		for (const bad of [null, 'bad', [], throwing, { alpha: 1 }]) {
			expect(() => snapshotStudyRecord(bad, isStudyWagerOptions, 'bad options')).toThrow(StudyError)
			expect(() => snapshotStudyRecord(bad, isStudyWagerOptions, 'bad options')).toThrow(
				'bad options',
			)
		}
		for (const [wager, observation, options] of badCases) {
			expect(() => advanceStudyWager(wager, observation, options)).toThrow(StudyError)
			expect(() => advanceStudyWager(wager, observation, options)).toThrow(
				expect.objectContaining({ code: 'CONFIG' }),
			)
		}
	})
})

describe('refuseStudyOption', () => {
	it('maps a missing option to a CONFIG error naming its path', () => {
		const error = refuseStudyOption({ reason: 'missing', path: ['latch'], key: 'latch' })
		expect(error).toBeInstanceOf(StudyError)
		expect(error.code).toBe('CONFIG')
		expect(error.message).toContain('latch')
	})

	it('maps an invalid option to a CONFIG error naming its key', () => {
		const error = refuseStudyOption({
			reason: 'invalid',
			path: ['bytes'],
			key: 'bytes',
			limit: 'a nonnegative safe integer',
			received: -1,
		})
		expect(error.code).toBe('CONFIG')
		expect(error.message).toContain('bytes')
	})
})

describe('cluster bootstrap and permutation helpers', () => {
	it('aggregates clusters in first-appearance order without colliding undefined singletons against string ids', () => {
		const clusters = aggregateStudyClusters(
			[1, 2, 3, 4],
			[2, 4, 6, 8],
			[undefined, '0', 'r:0', '0'],
		)
		expect(clusters).toHaveLength(3)
		expect(clusters[0]).toEqual({ observations: 1, baseline: 1, candidate: 2, delta: 1 })
		expect(clusters[1]).toEqual({ observations: 2, baseline: 6, candidate: 12, delta: 6 })
		expect(clusters[2]).toEqual({ observations: 1, baseline: 3, candidate: 6, delta: 3 })
		expect(Object.isFrozen(clusters)).toBe(true)
		expect(Object.isFrozen(clusters[0])).toBe(true)
	})

	it('distinguishes observation and cluster weighting on unbalanced clusters deterministically', () => {
		const baseline = [0, 0, 0, 0, 1]
		const candidate = [1, 1, 1, 1, 1]
		const groups = ['a', 'a', 'a', 'a', 'b']
		const obs = computeStudyBootstrap(baseline, candidate, {
			groups,
			resamples: 200,
			confidence: 0.9,
			seed: 7,
			unit: 'observation',
		})
		const cluster = computeStudyBootstrap(baseline, candidate, {
			groups,
			resamples: 200,
			confidence: 0.9,
			seed: 7,
			unit: 'cluster',
		})
		expect(obs).toEqual(
			computeStudyBootstrap(baseline, candidate, {
				groups,
				resamples: 200,
				confidence: 0.9,
				seed: 7,
			}),
		)
		expect(obs.observations).toBe(5)
		expect(obs.clusters).toBe(2)
		expect(obs.baseline).toBeCloseTo(0.2, 12)
		expect(obs.candidate).toBeCloseTo(1, 12)
		expect(obs.delta).toBeCloseTo(0.8, 12)
		expect(obs.lower).toBe(0)
		expect(obs.upper).toBe(1)
		expect(obs.deviation).toBeCloseTo(0.4075653907518315, 12)
		expect(cluster.baseline).toBeCloseTo(0.5, 12)
		expect(cluster.candidate).toBeCloseTo(1, 12)
		expect(cluster.delta).toBeCloseTo(0.5, 12)
		expect(cluster.lower).toBe(0)
		expect(cluster.upper).toBe(1)
		expect(cluster.deviation).toBeCloseTo(0.35722970946805843, 12)
		const four = computeStudyBootstrap(baseline, candidate, {
			groups,
			resamples: 4,
			confidence: 0.5,
			seed: 7,
			unit: 'observation',
		})
		expect(four.lower).toBeCloseTo(0.6, 12)
		expect(four.upper).toBe(1)
		expect(four.deviation).toBeCloseTo(Math.sqrt(0.68 / 3), 12)
		expect(Object.isFrozen(obs)).toBe(true)
		expect(Object.isFrozen(baseline)).toBe(false)
	})

	it('evaluates paired sign-flip cluster permutations and keeps delta === 0 at probability 1', () => {
		const flat = computeStudyPermutation([1, 2, 3], [1, 2, 3], { draws: 50, seed: 3 })
		expect(flat).toEqual({
			observations: 3,
			clusters: 3,
			delta: 0,
			probability: 1,
			draws: 50,
			seed: 3,
			unit: 'observation',
		})
		const singleCluster = computeStudyPermutation([0, 0], [3, 5], {
			groups: ['only', 'only'],
			draws: 50,
			seed: 1,
		})
		expect(singleCluster.clusters).toBe(1)
		expect(singleCluster.delta).toBe(4)
		expect(singleCluster.probability).toBe(1)
		const groups = ['c1', 'c1', 'c1', 'c2', 'c3', 'c4']
		const permObs = computeStudyPermutation([0, 0, 0, 0, 0, 0], [1, 1, 1, 0.2, 0.2, 0.2], {
			groups,
			draws: 500,
			seed: 11,
			unit: 'observation',
		})
		const permCluster = computeStudyPermutation([0, 0, 0, 0, 0, 0], [1, 1, 1, 0.2, 0.2, 0.2], {
			groups,
			draws: 500,
			seed: 11,
			unit: 'cluster',
		})
		expect(permObs.clusters).toBe(4)
		expect(permObs.delta).toBeCloseTo(0.6, 12)
		expect(permCluster.delta).toBeCloseTo(0.4, 12)
		expect(permObs.probability).toBeCloseTo(67 / 501, 12)
		expect(permCluster.probability).toBeCloseTo(67 / 501, 12)
		expect(Object.isFrozen(permCluster)).toBe(true)
	})

	it('snapshots each groups element strictly once inside CONFIG error boundary', () => {
		const getterReads = createRecorder<readonly []>()
		const flippingGroups: Array<string | undefined> = []
		Object.defineProperty(flippingGroups, 0, {
			enumerable: true,
			get() {
				getterReads.handler()
				return getterReads.calls.length === 1 ? 'a' : 'other'
			},
		})
		Object.defineProperty(flippingGroups, 1, {
			enumerable: true,
			get() {
				return 'a'
			},
		})
		const clusters = aggregateStudyClusters([0, 2], [2, 4], flippingGroups)
		expect(getterReads.calls).toHaveLength(1)
		expect(clusters).toHaveLength(1)
		const bootReads = createRecorder<readonly []>()
		const bootGroups: Array<string | undefined> = ['only', undefined]
		Object.defineProperty(bootGroups, 1, {
			enumerable: true,
			get() {
				bootReads.handler()
				return 'only'
			},
		})
		const boot = computeStudyBootstrap([0, 2], [2, 4], {
			groups: bootGroups,
			resamples: 4,
			seed: 1,
		})
		expect(bootReads.calls).toHaveLength(1)
		expect(boot.clusters).toBe(1)
		const permReads = createRecorder<readonly []>()
		const permGroups: Array<string | undefined> = ['only', undefined]
		Object.defineProperty(permGroups, 1, {
			enumerable: true,
			get() {
				permReads.handler()
				return 'only'
			},
		})
		const perm = computeStudyPermutation([0, 2], [2, 4], {
			groups: permGroups,
			draws: 4,
			seed: 1,
		})
		expect(permReads.calls).toHaveLength(1)
		expect(perm.clusters).toBe(1)
		const throwingGroups: Array<string | undefined> = []
		Object.defineProperty(throwingGroups, 0, {
			enumerable: true,
			get() {
				throw new Error('hostile group')
			},
		})
		expect(() => aggregateStudyClusters([0], [1], throwingGroups)).toThrow(StudyError)
		expect(() => aggregateStudyClusters([0], [1], throwingGroups)).toThrow(
			expect.objectContaining({ code: 'CONFIG' }),
		)
		const throwingLength = new Proxy([0, 1], {
			get(target, prop, receiver) {
				if (prop === 'length') throw new Error('hostile length')
				return Reflect.get(target, prop, receiver)
			},
		})
		const throwingDescriptor = new Proxy([0, 1], {
			getOwnPropertyDescriptor() {
				throw new Error('hostile descriptor')
			},
		})
		for (const hostilePair of [
			[throwingLength, [1, 2]],
			[[0, 1], throwingLength],
			[throwingDescriptor, [1, 2]],
			[[0, 1], throwingDescriptor],
		] as const) {
			expect(() => aggregateStudyClusters(hostilePair[0], hostilePair[1])).toThrow(StudyError)
			expect(() => aggregateStudyClusters(hostilePair[0], hostilePair[1])).toThrow(
				expect.objectContaining({ code: 'CONFIG' }),
			)
		}
		expect(() =>
			Reflect.apply(aggregateStudyClusters, undefined, [[0, 1], [1, 2], throwingLength]),
		).toThrow(expect.objectContaining({ code: 'CONFIG' }))
		const lengthReads = createRecorder<readonly []>()
		const driftingLength = new Proxy([0, 1], {
			get(target, prop, receiver) {
				if (prop === 'length') {
					lengthReads.handler()
					return lengthReads.calls.length === 1 ? 2 : 99
				}
				return Reflect.get(target, prop, receiver)
			},
		})
		expect(
			computeStudyBootstrap(driftingLength, [1, 3], { resamples: 4, seed: 1 }).observations,
		).toBe(2)
		expect(lengthReads.calls).toHaveLength(1)
		const candLengthReads = createRecorder<readonly []>()
		const driftingCandidate = new Proxy([1, 3], {
			get(target, prop, receiver) {
				if (prop === 'length') {
					candLengthReads.handler()
					return candLengthReads.calls.length === 1 ? 2 : 99
				}
				return Reflect.get(target, prop, receiver)
			},
		})
		const groupLengthReads = createRecorder<readonly []>()
		const driftingGroups = new Proxy(['g', 'g'], {
			get(target, prop, receiver) {
				if (prop === 'length') {
					groupLengthReads.handler()
					return groupLengthReads.calls.length === 1 ? 2 : 99
				}
				return Reflect.get(target, prop, receiver)
			},
		})
		const driftedBootstrap = computeStudyBootstrap([0, 1], driftingCandidate, {
			groups: driftingGroups,
			resamples: 4,
			seed: 1,
		})
		expect(driftedBootstrap.observations).toBe(2)
		expect(driftedBootstrap.clusters).toBe(1)
		expect(candLengthReads.calls).toHaveLength(1)
		expect(groupLengthReads.calls).toHaveLength(1)
		const permLengthReads = createRecorder<readonly []>()
		const driftingPermLength = new Proxy([0, 1], {
			get(target, prop, receiver) {
				if (prop === 'length') {
					permLengthReads.handler()
					return permLengthReads.calls.length === 1 ? 2 : 99
				}
				return Reflect.get(target, prop, receiver)
			},
		})
		expect(
			computeStudyPermutation(driftingPermLength, [1, 3], { draws: 4, seed: 1 }).observations,
		).toBe(2)
		expect(permLengthReads.calls).toHaveLength(1)
		const permCandLengthReads = createRecorder<readonly []>()
		const driftingPermCandidate = new Proxy([1, 3], {
			get(target, prop, receiver) {
				if (prop === 'length') {
					permCandLengthReads.handler()
					return permCandLengthReads.calls.length === 1 ? 2 : 99
				}
				return Reflect.get(target, prop, receiver)
			},
		})
		const permGroupLengthReads = createRecorder<readonly []>()
		const driftingPermGroups = new Proxy(['g', 'g'], {
			get(target, prop, receiver) {
				if (prop === 'length') {
					permGroupLengthReads.handler()
					return permGroupLengthReads.calls.length === 1 ? 2 : 99
				}
				return Reflect.get(target, prop, receiver)
			},
		})
		const driftedPerm = computeStudyPermutation([0, 1], driftingPermCandidate, {
			groups: driftingPermGroups,
			draws: 4,
			seed: 1,
		})
		expect(driftedPerm.observations).toBe(2)
		expect(driftedPerm.clusters).toBe(1)
		expect(permCandLengthReads.calls).toHaveLength(1)
		expect(permGroupLengthReads.calls).toHaveLength(1)
	})

	it('refuses invalid score vectors, holes, mismatched groups, and invalid options with CONFIG', () => {
		const sparse: number[] = []
		sparse[1] = 1
		const sparseGroups: Array<string | undefined> = []
		sparseGroups[1] = 'g'
		const badAggregates: Array<
			[readonly number[], readonly number[], ReadonlyArray<string | undefined>?]
		> = [
			[[], []],
			[[1], [1, 2]],
			[sparse, [1, 2]],
			[
				[1, Number.NaN],
				[1, 2],
			],
			[
				[1, 2],
				[1, Number.POSITIVE_INFINITY],
			],
			[[1, 2], [1, 2], ['a']],
			[
				[1, 2],
				[1, 2],
				['a', ''],
			],
			[[1, 2], [1, 2], sparseGroups],
		]
		for (const [b, c, g] of badAggregates) {
			expect(() => aggregateStudyClusters(b, c, g)).toThrow(StudyError)
			expect(() => aggregateStudyClusters(b, c, g)).toThrow(
				expect.objectContaining({ code: 'CONFIG' }),
			)
		}
		for (const badOpts of [
			{ resamples: 1 },
			{ resamples: 2.5 },
			{ resamples: 2 ** 40 },
			{ confidence: 0 },
			{ confidence: 1 },
			{ seed: -1 },
			{ seed: 0x1_0000_0000 },
			{ unit: 'invalid' },
			{ extra: true },
		]) {
			expect(() =>
				Reflect.apply(computeStudyBootstrap, undefined, [[1, 2], [2, 3], badOpts]),
			).toThrow(expect.objectContaining({ code: 'CONFIG' }))
		}
		for (const badOpts of [
			{ draws: 0 },
			{ draws: 1.5 },
			{ seed: -1 },
			{ seed: 0x1_0000_0000 },
			{ unit: 'invalid' },
			{ extra: true },
		]) {
			expect(() =>
				Reflect.apply(computeStudyPermutation, undefined, [[1, 2], [2, 3], badOpts]),
			).toThrow(expect.objectContaining({ code: 'CONFIG' }))
		}
	})
})
