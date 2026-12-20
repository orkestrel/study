import type { TLACase } from '@orkestrel/test'
import { fileURLToPath } from 'node:url'
import * as tla from 'tla'
import {
	appendMatrixConflict,
	buildMatrixSubjects,
	collectMatrixOwed,
	dropMatrixRow,
	executeScenarios,
	filterMatrixDistinct,
	renderTLAFindings,
	replaceMatrixOutcome,
	replaceMatrixWhy,
	resolveRoot,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import {
	listMatrices,
	listTLASpecs,
	readMatrix,
	readTLASpec,
	scanTLA,
	scanTLACitations,
} from '@orkestrel/test/server'
import { describe, expect, it } from 'vitest'
import {
	STUDY_CUSTODY_TRANSITIONS,
	STUDY_MATRIX_DIR,
	STUDY_MATRIX_SCOPES,
	STUDY_MATRIX_SPOKEN,
	STUDY_REQUEST_TRANSITIONS,
	TLA_CASES,
	TLA_DIRECTORY,
	buildCustodyLifecycleScenarios,
	buildRequestSettlementScenarios,
	buildStudyCustodyMatrixContext,
	buildStudyRequestMatrixContext,
	observeCustodyLifecycleCases,
	observeKeyedReplayCases,
	observeRequestSettlementCase,
	observeRequestSettlementCases,
} from './setupServer.js'

describe('matrix structural soundness and catalogs', () => {
	it('lists every proved matrix scope in the fixtures directory', () => {
		expect(listMatrices(STUDY_MATRIX_DIR)).toEqual([...STUDY_MATRIX_SCOPES].sort())
	})

	it.each(STUDY_MATRIX_SCOPES)('passes structural and pairwise conflict checks for %s', (scope) => {
		const matrix = readMatrix(STUDY_MATRIX_DIR, scope)

		expect(matrix.rows.length).toBeGreaterThan(0)
		expect(scanMatrix(matrix)).toEqual([])
	})

	it.each(STUDY_MATRIX_SCOPES)('carries zero owed rows in %s', (scope) => {
		const matrix = readMatrix(STUDY_MATRIX_DIR, scope)

		expect(collectMatrixOwed([matrix])).toEqual([])
	})

	it('keeps rationale prose tied to checked condition axes across all scopes', () => {
		expect(
			scanMatrixSpoken(
				readMatrix(STUDY_MATRIX_DIR, 'custody-lifecycle'),
				STUDY_MATRIX_SPOKEN['custody-lifecycle'],
			),
		).toEqual([])
		expect(
			scanMatrixSpoken(
				readMatrix(STUDY_MATRIX_DIR, 'request-settlement'),
				STUDY_MATRIX_SPOKEN['request-settlement'],
			),
		).toEqual([])
		expect(
			scanMatrixSpoken(
				readMatrix(STUDY_MATRIX_DIR, 'keyed-replay-routing'),
				STUDY_MATRIX_SPOKEN['keyed-replay-routing'],
			),
		).toEqual([])
	})
})

describe('custody-lifecycle transition matrix', () => {
	const matrix = readMatrix(STUDY_MATRIX_DIR, 'custody-lifecycle')
	const subjects = buildMatrixSubjects({
		from: ['new', 'ready', 'sealed', 'failed'],
		event: ['create', 'start', 'finish', 'seal'],
		readiness: ['incomplete', 'complete'],
		fault: ['clear', 'conflict'],
	})

	it('passes finite-state transition completeness, determinism, reachability, and sink checks', () => {
		expect(scanMatrixTransitions(matrix, STUDY_CUSTODY_TRANSITIONS)).toEqual([])
	})

	it('covers every declared phase, event, readiness, and fault value', () => {
		expect(scanMatrixUnlisted(matrix, 'from', ['new', 'ready', 'sealed', 'failed'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'event', ['create', 'start', 'finish', 'seal'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'readiness', ['incomplete', 'complete'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'fault', ['clear', 'conflict'])).toEqual([])
	})

	it('leaves zero idle rows and zero silent subjects across custody cases', () => {
		expect(scanMatrixIdle(matrix, subjects, 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'outcome', 'today')).toEqual([])
	})

	it('matches real StudyResultStore behavior across 64 cases', async () => {
		const cases = filterMatrixDistinct(await observeCustodyLifecycleCases(subjects))

		expect(cases).toHaveLength(64)
		expect(scanMatrixCases(matrix, cases, 'today')).toEqual([])
	}, 60_000)

	it('drives all 21 statechart scenarios sequentially via executeScenarios', async () => {
		await expect(
			executeScenarios(buildCustodyLifecycleScenarios(), () => buildStudyCustodyMatrixContext()),
		).resolves.toBeUndefined()
	}, 60_000)
})

describe('request-settlement transition matrix', () => {
	const matrix = readMatrix(STUDY_MATRIX_DIR, 'request-settlement')
	const subjects = buildMatrixSubjects({
		from: ['open', 'settled'],
		event: ['finish', 'fail', 'abort'],
		usage: ['valid', 'invalid'],
		budget: ['within', 'over', 'expired'],
	})

	it('passes finite-state transition completeness, determinism, reachability, and sink checks', () => {
		expect(scanMatrixTransitions(matrix, STUDY_REQUEST_TRANSITIONS)).toEqual([])
	})

	it('covers every declared state, event, usage, and budget value', () => {
		expect(scanMatrixUnlisted(matrix, 'from', ['open', 'settled'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'event', ['finish', 'fail', 'abort'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'usage', ['valid', 'invalid'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'budget', ['within', 'over', 'expired'])).toEqual([])
	})

	it('leaves zero idle rows, zero silent subjects, and matches real StudyRequest behavior across 36 cases', () => {
		const cases = filterMatrixDistinct(observeRequestSettlementCases(subjects))

		expect(cases).toHaveLength(36)
		expect(scanMatrixIdle(matrix, subjects, 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'cause', 'today')).toEqual([])
		expect(scanMatrixCases(matrix, cases, 'today')).toEqual([])
	})

	it('drives all 9 statechart scenarios sequentially via executeScenarios', async () => {
		await expect(
			executeScenarios(buildRequestSettlementScenarios(), () => buildStudyRequestMatrixContext()),
		).resolves.toBeUndefined()
	})
})

describe('keyed-replay-routing decision matrix', () => {
	const matrix = readMatrix(STUDY_MATRIX_DIR, 'keyed-replay-routing')
	const subjects = buildMatrixSubjects({
		closed: ['open', 'closed'],
		fault: ['clear', 'latched'],
		role: ['listed', 'unlisted'],
		origin: ['match', 'foreign'],
		hit: ['recorded', 'absent'],
		live: ['present', 'absent'],
	})

	it('covers every declared close state, fault, role, origin, lookup hit, and live sender value', () => {
		expect(scanMatrixUnlisted(matrix, 'closed', ['open', 'closed'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'fault', ['clear', 'latched'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'role', ['listed', 'unlisted'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'origin', ['match', 'foreign'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'hit', ['recorded', 'absent'])).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'live', ['present', 'absent'])).toEqual([])
	})

	it('leaves zero idle rows, zero silent subjects, and matches StudyOllamaKeyedReplay across 64 cases', async () => {
		const cases = filterMatrixDistinct(await observeKeyedReplayCases(subjects))

		expect(cases).toHaveLength(64)
		expect(scanMatrixIdle(matrix, subjects, 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'disposition', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'source', 'today')).toEqual([])
		expect(scanMatrixCases(matrix, cases, 'today')).toEqual([])
	})
})

describe('planted negative controls for matrix checks', () => {
	it('reports missing transitions when a lifecycle row is dropped', () => {
		const matrix = readMatrix(STUDY_MATRIX_DIR, 'custody-lifecycle')
		const mutated = dropMatrixRow(matrix, 'custody-lifecycle-11')

		expect(scanMatrixTransitions(mutated, STUDY_CUSTODY_TRANSITIONS).length).toBeGreaterThan(0)
	})

	it('reports conflicts when a conflicting duplicate row is appended', () => {
		const matrix = readMatrix(STUDY_MATRIX_DIR, 'keyed-replay-routing')
		const mutated = appendMatrixConflict(matrix, 'keyed-replay-routing-4', 'disposition', 'refuse')

		expect(scanMatrix(mutated).length).toBeGreaterThan(0)
	})

	it('reports case mismatches when a row conclusion is mutated away from live behavior', () => {
		const matrix = readMatrix(STUDY_MATRIX_DIR, 'request-settlement')
		const mutated = replaceMatrixOutcome(matrix, 'request-settlement-1', 'cause', 'capacity')
		const cases = [
			observeRequestSettlementCase({
				from: 'open',
				event: 'finish',
				usage: 'valid',
				budget: 'within',
			}),
		]

		expect(scanMatrixCases(mutated, cases, 'today').length).toBeGreaterThan(0)
	})

	it('reports ungrounded prose when why mentions an unchecked axis', () => {
		const matrix = readMatrix(STUDY_MATRIX_DIR, 'keyed-replay-routing')
		const mutated = replaceMatrixWhy(
			matrix,
			'keyed-replay-routing-1',
			'A live sender or recorded entry is refused.',
		)

		expect(
			scanMatrixSpoken(mutated, STUDY_MATRIX_SPOKEN['keyed-replay-routing']).length,
		).toBeGreaterThan(0)
	})

	it('reports idle rows, silent subjects, and unlisted axis values when gaps are planted', () => {
		const matrix = readMatrix(STUDY_MATRIX_DIR, 'keyed-replay-routing')
		const subject = {
			closed: 'closed',
			fault: 'clear',
			role: 'listed',
			origin: 'match',
			hit: 'recorded',
			live: 'present',
		}

		expect(scanMatrixIdle(matrix, [], 'today').length).toBeGreaterThan(0)
		expect(scanMatrixSilent(matrix, [subject], 'missingOutcome', 'today').length).toBeGreaterThan(0)
		expect(
			scanMatrixUnlisted(matrix, 'closed', ['open', 'closed', 'extra']).length,
		).toBeGreaterThan(0)
	})
})

const PACKAGE_ROOT = fileURLToPath(resolveRoot(import.meta))

describe('TLA-ts concurrency models', () => {
	it('lists every tracked TLA-ts specification 1:1 with TLA_CASES', () => {
		const names = TLA_CASES.map((entry: TLACase) => entry.name)
		expect(listTLASpecs(TLA_DIRECTORY)).toStrictEqual(
			names.toSorted((left, right) => left.localeCompare(right, 'en')),
		)
	})

	it.for(TLA_CASES)(
		'verifies $name TLA-ts model and negative controls',
		{ timeout: 60_000 },
		async (entry) => {
			const source = readTLASpec(TLA_DIRECTORY, entry.name)
			expect(renderTLAFindings(scanTLACitations(PACKAGE_ROOT, entry, source))).toBe('')
			const result = await scanTLA(tla, entry, source)
			expect(renderTLAFindings(result.findings)).toBe('')
			expect(result.distinct).toBeGreaterThan(0)
		},
	)
})
