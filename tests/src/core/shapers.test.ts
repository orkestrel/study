import { captureError } from '@orkestrel/test'
import { StudyError } from '../../../src/core/errors.js'
import { describe, expect, it } from 'vitest'
import {
	studyJudgmentContract,
	studyLabelSheetContract,
	studyRubricContract,
} from '../../../src/core/contracts.js'
import {
	scanStudyJudgmentFaults,
	scanStudyLabelSheetFaults,
	scanStudyRubricFaults,
} from '../../../src/core/helpers.js'
import {
	parseStudyJudgments,
	parseStudyLabelSheet,
	parseStudyRubric,
} from '../../../src/core/parsers.js'
import { isStudyJudgment, isStudyLabelSheet, isStudyRubric } from '../../../src/core/validators.js'
import {
	STUDY_JUDGMENT_LOCKSTEP,
	STUDY_LABELS_LOCKSTEP,
	STUDY_RUBRIC_LOCKSTEP,
	buildStudyLockstepLabels,
} from '../../setupStudy.js'

describe('study filled shapes in lockstep with their hand guards', () => {
	it.each(STUDY_RUBRIC_LOCKSTEP)('`rubric` matches hand guard on $name', ({ value, accepted }) => {
		expect(isStudyRubric(value)).toBe(accepted)
		expect(studyRubricContract.is(value) && scanStudyRubricFaults(value).length === 0).toBe(
			accepted,
		)
		expect(captureError(() => parseStudyRubric(value)) === undefined).toBe(accepted)
	})

	it.each(STUDY_JUDGMENT_LOCKSTEP)(
		'`judgment` matches hand guard on $name',
		({ value, accepted }) => {
			expect(isStudyJudgment(value)).toBe(accepted)
			expect(
				studyJudgmentContract.is(value) && scanStudyJudgmentFaults(value, 'value').length === 0,
			).toBe(accepted)
			expect(captureError(() => parseStudyJudgments([value])) === undefined).toBe(accepted)
		},
	)

	it.each(STUDY_LABELS_LOCKSTEP)('`labels` matches hand guard on $name', ({ value, accepted }) => {
		expect(isStudyLabelSheet(value)).toBe(accepted)
		expect(studyLabelSheetContract.is(value) && scanStudyLabelSheetFaults(value).length === 0).toBe(
			accepted,
		)
		expect(captureError(() => parseStudyLabelSheet(value)) === undefined).toBe(accepted)
	})
})

describe('study filled refusals name the field', () => {
	it.each([
		[{}, 'version: missing; expected string'],
		[{ version: ' ', criteria: [] }, 'version: constraint; expected string'],
		[{ version: '1', criteria: [] }, 'criteria: constraint; expected array'],
		[
			{
				version: '1',
				criteria: [
					{ id: 'one', scenario: 's', goal: 'g', method: 'read', critical: true, assertion: 1 },
				],
			},
			'criteria.0.method',
		],
		[
			{
				version: '1',
				criteria: [
					{
						id: 'one',
						scenario: 's',
						goal: 'g',
						method: 'state',
						critical: true,
						assertion: 1,
						weight: 2,
					},
				],
			},
			'criteria.0.weight: extra; this key is not declared',
		],
		[
			{
				version: '1',
				criteria: [
					{ id: 'one', scenario: 's', goal: 'g', method: 'state', critical: true, assertion: 1 },
					{ id: 'one', scenario: 's', goal: 'h', method: 'state', critical: true, assertion: 1 },
				],
			},
			'criteria.1.id: repeats one',
		],
	])('`rubric` refuses invalid input %#', (value, path) => {
		expect(() => parseStudyRubric(value)).toThrow(
			expect.objectContaining({ code: 'CONFIG', message: expect.stringContaining(path) }),
		)
	})

	it.each([
		[{ ...buildStudyLockstepLabels(), packet: 'short' }, 'packet: constraint; expected string'],
		[
			{ ...buildStudyLockstepLabels(), created: '2026-02-30T00:00:00.000Z' },
			'created: names no real instant',
		],
		[
			{ ...buildStudyLockstepLabels(), usage: [{ role: 'nobody', calls: 0, duration: 0 }] },
			'usage.0.role',
		],
		[
			{ ...buildStudyLockstepLabels(), usage: [{ role: 'tool', calls: 1.5, duration: 0 }] },
			'usage.0.calls',
		],
		[
			{
				...buildStudyLockstepLabels(),
				judgments: [{ ...buildStudyLockstepLabels().judgments[0], method: 'state' }],
			},
			'judgments.0.method',
		],
		[
			{
				...buildStudyLockstepLabels(),
				judgments: [{ ...buildStudyLockstepLabels().judgments[0], references: [] }],
			},
			'judgments.0.references: a verdict needs evidence',
		],
		[
			{
				...buildStudyLockstepLabels(),
				judgments: [
					buildStudyLockstepLabels().judgments[0],
					buildStudyLockstepLabels().judgments[0],
				],
			},
			'judgments.1: repeats its trial and criterion',
		],
	])('labels %#', (value, path) => {
		expect(() => parseStudyLabelSheet(value)).toThrow(
			expect.objectContaining({ code: 'EVIDENCE', message: expect.stringContaining(path) }),
		)
	})

	it('names a refused judgment by its index and keeps a plain list refusal', () => {
		const judgment = buildStudyLockstepLabels().judgments[0]
		expect(() => parseStudyJudgments('none')).toThrow(/expected array/)
		expect(() => parseStudyJudgments([judgment, { ...judgment, verdict: 'maybe' }])).toThrow(
			expect.objectContaining({ code: 'FAULT', message: expect.stringContaining('1: verdict') }),
		)
		expect(() => parseStudyJudgments([{ ...judgment, references: [] }])).toThrow(
			/0\.references: a verdict needs evidence/,
		)
	})

	it('refuses an accessor as unreadable without running it', () => {
		const labels = buildStudyLockstepLabels()
		const reads: string[] = []
		const hostile = Object.defineProperty({ ...labels }, 'packet', {
			enumerable: true,
			get: () => {
				reads.push('packet')
				return labels.packet
			},
		})
		expect(() => parseStudyLabelSheet(hostile)).toThrow(/unreadable/)
		expect(reads).toEqual([])
	})
})

describe('study published JSON Schemas', () => {
	it('publishes the closed labels schema a labeler fills', () => {
		expect(studyLabelSheetContract.schema).toMatchObject({
			type: 'object',
			additionalProperties: false,
			required: ['packet', 'labeler', 'version', 'created', 'usage', 'judgments'],
			properties: {
				packet: { type: 'string', pattern: '^[a-f0-9]{64}$' },
				judgments: {
					type: 'array',
					items: {
						additionalProperties: false,
						required: ['trial', 'criterion', 'verdict', 'method', 'reason', 'references'],
						properties: {
							verdict: { enum: ['achieved', 'unsuccessful', 'unknown'] },
							method: { enum: ['human', 'model'] },
						},
					},
				},
			},
		})
	})

	it('publishes the rubric and judgment schemas', () => {
		expect(studyRubricContract.schema).toMatchObject({
			required: ['version', 'criteria'],
			properties: { criteria: { minItems: 1 } },
		})
		expect(studyJudgmentContract.schema).toMatchObject({
			properties: { method: { enum: ['state', 'trace', 'human', 'model'] } },
		})
	})
})

describe('study filled refusals without a JSON form', () => {
	it('names an undefined member', () => {
		expect(() => parseStudyRubric({ version: undefined, criteria: [] })).toThrow(
			/version: holds no JSON value/,
		)
		expect(() =>
			parseStudyLabelSheet({ ...buildStudyLockstepLabels(), judgments: [{ trial: undefined }] }),
		).toThrow(/judgments\.0\.trial: holds no JSON value/)
	})

	it('lists the values a refused literal allows', () => {
		expect(() =>
			parseStudyRubric({
				version: '1',
				criteria: [
					{ id: 'a', scenario: 's', goal: 'g', method: 'x', critical: true, assertion: 1 },
				],
			}),
		).toThrow(
			/criteria\.0\.method: type; expected literal;.*send one of "state", "trace", "semantic"/,
		)
	})

	it('refuses a hostile proxy as a coded failure at every door', () => {
		const hostile = new Proxy(
			{},
			{
				ownKeys: () => {
					throw new Error('Hostile keys')
				},
				get: () => {
					throw new Error('Hostile read')
				},
			},
		)
		for (const parse of [parseStudyRubric, parseStudyLabelSheet])
			expect(() => parse(hostile)).toThrow(StudyError)
		expect(() => parseStudyJudgments([hostile])).toThrow(
			expect.objectContaining({ code: 'FAULT', message: expect.stringContaining('0: unreadable') }),
		)
		const array = new Proxy([], {
			get: () => {
				throw new Error('Hostile read')
			},
		})
		expect(() => parseStudyJudgments(array)).toThrow(expect.objectContaining({ code: 'FAULT' }))
	})
})
