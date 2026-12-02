import type { StudyFailure } from '../../../../src/core/types.js'
import { createScratch, supportsFileLinks } from '@orkestrel/test/server'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isArray, isRecord, parseJSON } from '@orkestrel/contract'
import { requireValue } from '@orkestrel/test'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import {
	buildCompactCustodyManifest,
	buildCustodyAttempt,
	buildCustodyManifest,
	buildStudyAttempt,
	buildStudyFailure,
	buildStudyObservation,
	buildStudyOperationAttempts,
	buildStudyRubric,
	buildStudyDefinition,
	buildStudyScenario,
	buildStudySettingsProfile,
	STUDY_PROFILE_SETTINGS,
	STUDY_LINKED_DECLARATIONS,
	STUDY_STOP_SWITCHES,
} from '../../../setupStudy.js'
import { parseStudyProfile } from '../../../../src/core/parsers.js'
import {
	collectStudyEntries,
	computeStudyProfileDigest,
} from '../../../../src/server/processes/helpers.js'
import {
	buildCustodyAssessment,
	createStudyDaemonFixture,
	createStudyConsumer,
	buildStudyReportResult,
	buildStudyWireRow,
	buildStudyCostFixture,
	buildStudySpreadFixture,
	retainStudyFixture,
	resealStudyFixture,
	STUDY_NONCANONICAL_ROWS,
	ARTIFACT_CLOSURE_FILES,
	buildArtifactClosureOptions,
	STUDY_DAEMON_STARTUP,
	STUDY_SELECTION_NUMBERS,
	STUDY_SELECTION_SEED,
	STUDY_PATH_FORMS,
	STUDY_SOURCE_ROWS,
} from '../../../setupServer.js'
import {
	buildStudyFreezeOptions,
	collectStudyEvidence,
	computeStudyCommandFingerprint,
	computeStudyCost,
	computeStudyDifference,
	computeStudyFixtureDigest,
	computeStudyHistory,
	computeStudyLabelReport,
	computeStudyPartition,
	computeStudyReport,
	computeStudySetup,
	computeStudySpread,
	formatStudyProgressAdvance,
	formatStudyProgressSnapshot,
	formatStudySeriesLine,
	formatStudyTraceLine,
	isStudyContainedPath,
	resolveStudyPhysicalPath,
	computeStudyWireUsage,
	computeStudyAttributions,
	normalizeStudyPath,
	resolveStudyPath,
	resolveStudyProfile,
	readStudyDeclaration,
	readStudyDeclarationBytes,
	readStudyClosure,
	readStudySeed,
	resolveStudyClosurePath,
} from '../../../../src/server/commands/helpers.js'
import { STUDY_CHECKPOINT_EVENT } from '../../../../src/server/commands/constants.js'
import { encodeStudyJSON, hashStudyBytes } from '../../../../src/server/helpers.js'
import { buildStudyProfile } from '../../../setupStudy.js'
import { buildStudyStop } from '../../../setupStudy.js'
import { isStudyCustodyAttempt } from '../../../../src/server/stores/validators.js'
import { readStudyBytes } from '../../../../src/server/stores/helpers.js'
import { STUDY_CAUSES, STUDY_ROLES, STUDY_LAYERS } from '../../../../src/core/constants.js'
import { ArtifactLoader } from '../../../../src/server/artifacts/ArtifactLoader.js'

describe('study command profile, closure, and freeze helpers', () => {
	it('resolves a canonical daemon executable and refuses a relative executable before launch', async () => {
		const fixture = await createStudyDaemonFixture()
		try {
			const provider = fixture.profile.provider
			const daemon = provider?.daemon
			if (provider === undefined || daemon === undefined) throw new Error('Missing daemon fixture')
			expect(resolveStudyProfile(fixture.scratch.path, fixture.profile).provider?.daemon).toEqual(
				daemon,
			)
			expect(() =>
				resolveStudyProfile(fixture.scratch.path, {
					...fixture.profile,
					provider: { ...provider, daemon: { ...daemon, executable: 'ollama' } },
				}),
			).toThrow('Daemon executable must name its canonical absolute path')
			expect(fixture.scratch.has('daemon.pid')).toBe(false)
		} finally {
			await fixture.close()
		}
	})

	it('reads an exact published forest and relocates original and active profile paths', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const closure = await new ArtifactLoader(buildArtifactClosureOptions(scratch)).materialize(
				join(scratch.path, 'copy'),
			)
			const entry = closure.options.entries[0]
			if (entry === undefined) throw new Error('Missing relocated entry')
			const identity = buildCustodyManifest().identity
			const publication = {
				closure,
				root: closure.destination,
				entry,
				target: 'assessment',
				profile: 'local',
				source: identity,
				identity,
				fingerprint: '0'.repeat(64),
			}
			await writeFile(join(closure.destination, 'closure.json'), encodeStudyJSON(publication))
			expect(readStudyClosure(closure.destination)).toEqual(publication)
			expect(resolveStudyClosurePath(closure.destination, 'dist/index.js', closure)).toBe(entry)
			expect(
				resolveStudyClosurePath(
					closure.destination,
					join(scratch.path, 'subject', 'dist', 'index.js'),
					closure,
				),
			).toBe(entry)
			expect(resolveStudyClosurePath(scratch.path, 'plain')).toBe(join(scratch.path, 'plain'))
			await writeFile(join(closure.destination, 'extra.txt'), 'extra')
			expect(() => readStudyClosure(closure.destination)).toThrow(/membership/)
		} finally {
			scratch.destroy()
		}
	})

	it('selects the freeze members of one study and profile and admits the instrument root once', () => {
		const root = resolve('.')
		const instrument = realpathSync(root)
		const entry = join(root, 'src', 'bin', 'main.ts')
		const bundle = join(root, 'studies', 'files')
		const definition = buildStudyDefinition()
		const profile = { ...buildStudyProfile(), roots: [join(root, 'dist'), instrument] }
		expect(
			buildStudyFreezeOptions(
				root,
				entry,
				{ target: 'assessment', profile: 'local' },
				{ bundle, definition, profile },
			),
		).toEqual({
			entries: collectStudyEntries(profile),
			roots: [join(root, 'dist'), instrument],
			source: { root: bundle, entry: join(bundle, 'index.ts') },
			instrument,
			assets: [
				entry,
				join(root, 'studies', 'assessment', 'study.json'),
				join(root, 'studies', 'assessment', 'rubric.json'),
				join(bundle, 'profiles', 'local.json'),
				join(bundle, 'scenarios', 'first.json'),
				join(bundle, 'scenarios', 'second.json'),
			],
		})
		expect(() =>
			buildStudyFreezeOptions(
				root,
				entry,
				{ target: '../outside', profile: 'local' },
				{ bundle, definition, profile },
			),
		).toThrow('Artifact path must be a portable contained relative path')
		const scratch = createScratch()
		try {
			expect(() =>
				buildStudyFreezeOptions(
					root,
					scratch.write('main.js', ''),
					{ target: 'assessment', profile: 'local' },
					{ bundle, definition, profile },
				),
			).toThrow('Cannot locate the study runtime package')
		} finally {
			scratch.destroy()
		}
	})
})

describe('study command helpers', () => {
	// File links require a privilege that directory junctions do not require on Windows.
	it.for(STUDY_LINKED_DECLARATIONS)(
		'refuses a linked declaration as invalid input: $path',
		async ({ path, directory, declaration }, { skip }) => {
			skip(
				!directory && !supportsFileLinks(),
				'File links require a privilege that directory junctions do not require',
			)
			const scratch = createStudyConsumer()
			const outside = createScratch()
			try {
				await expect(readStudyDeclaration(scratch.path, 'assessment')).resolves.toHaveProperty(
					'definition.name',
					'assessment',
				)
				const target = directory
					? outside.ensure('declaration')
					: outside.write('declaration', 'not declaration JSON')
				scratch.remove(path)
				scratch.link(path, target)
				await expect(readStudyDeclaration(scratch.path, 'assessment')).rejects.toMatchObject({
					code: 'CONFIG',
					message: `Declaration path is linked: ${path}`,
				})
				await expect(
					readStudyDeclarationBytes(scratch.path, join(scratch.path, declaration)),
				).rejects.toMatchObject({
					code: 'CONFIG',
					message: `Declaration path is linked: ${path}`,
				})
				await expect(readStudyBytes(join(scratch.path, declaration), 1024)).rejects.toMatchObject({
					code: 'CUSTODY',
				})
				expect(outside.names()).toEqual(['declaration'])
				expect(directory ? outside.names('declaration') : outside.read('declaration')).toEqual(
					directory ? [] : 'not declaration JSON',
				)
				expect(scratch.has('tmp')).toBe(false)
				expect(scratch.has('imports.log')).toBe(false)
			} finally {
				// Remove the link before destroying either owned scratch directory.
				scratch.remove(path)
				scratch.destroy()
				outside.destroy()
			}
		},
	)

	it('refuses a rubric reached through a junction as invalid input', async () => {
		const scratch = createStudyConsumer()
		const outside = createScratch()
		try {
			const original = await readStudyDeclaration(scratch.path, 'assessment')
			scratch.write(
				'studies/assessment/study.json',
				JSON.stringify({ ...original.definition, rubric: 'criteria/rubric.json' }),
			)
			const target = outside.ensure('criteria')
			scratch.link('studies/assessment/criteria', target)
			await expect(readStudyDeclaration(scratch.path, 'assessment')).rejects.toMatchObject({
				code: 'CONFIG',
				message: 'Declaration path is linked: studies/assessment/criteria',
			})
			expect(outside.names('criteria')).toEqual([])
			expect(scratch.has('tmp')).toBe(false)
		} finally {
			scratch.remove('studies/assessment/criteria')
			scratch.destroy()
			outside.destroy()
		}
	})

	it('reads the declared rubric and ordered scenario bytes with bundle-relative fixture identities', async () => {
		const scratch = createScratch()
		try {
			const definition = buildStudyDefinition({
				rubric: 'criteria.json',
				scenarios: ['second', 'first'],
			})
			const rubric = buildStudyRubric()
			scratch.write('studies/study/study.json', JSON.stringify(definition))
			scratch.write('studies/study/criteria.json', JSON.stringify(rubric))
			scratch.write('studies/study/rubric.json', JSON.stringify({ ...rubric, version: 'decoy' }))
			const scenarios = definition.scenarios.map((id) => buildStudyScenario(id))
			const fixtures = scenarios.map((scenario) => {
				const text = ` ${JSON.stringify(scenario)}\n`
				scratch.write(`studies/memory/scenarios/${scenario.id}.json`, text)
				return { path: `scenarios/${scenario.id}.json`, digest: hashStudyBytes(text) }
			})
			const declaration = await readStudyDeclaration(scratch.path, 'study')
			expect(declaration).toEqual({
				definition,
				scenarios,
				fixtures,
				rubric,
				bundle: join(scratch.path, 'studies', 'memory'),
			})
			expect(
				Buffer.from(
					await readStudyDeclarationBytes(
						scratch.path,
						join(scratch.path, 'studies/study/criteria.json'),
					),
				).toString(),
			).toBe(JSON.stringify(rubric))
			expect(scratch.has('studies/memory/profiles')).toBe(false)
		} finally {
			scratch.destroy()
		}
	})

	it('refuses a declaration whose name differs from the selected directory', async () => {
		const scratch = createScratch()
		try {
			scratch.write(
				'studies/study/study.json',
				JSON.stringify(buildStudyDefinition({ name: 'different' })),
			)
			await expect(readStudyDeclaration(scratch.path, 'study')).rejects.toMatchObject({
				code: 'CONFIG',
				message: 'Study name differs from its selected directory',
			})
		} finally {
			scratch.destroy()
		}
	})

	it('refuses a scenario whose id differs from the declared selector', async () => {
		const scratch = createScratch()
		try {
			scratch.write('studies/study/study.json', JSON.stringify(buildStudyDefinition()))
			scratch.write(
				'studies/memory/scenarios/first.json',
				JSON.stringify(buildStudyScenario('different')),
			)
			await expect(readStudyDeclaration(scratch.path, 'study')).rejects.toMatchObject({
				code: 'CONFIG',
				message: 'Scenario identity is incompatible',
			})
		} finally {
			scratch.destroy()
		}
	})

	it('refuses an aborted declaration read before admitting a scenario', async () => {
		const scratch = createScratch()
		try {
			scratch.write('studies/study/study.json', JSON.stringify(buildStudyDefinition()))
			const controller = new AbortController()
			const reason = new Error('Declaration cancelled')
			controller.abort(reason)
			await expect(readStudyDeclaration(scratch.path, 'study', controller.signal)).rejects.toBe(
				reason,
			)
		} finally {
			scratch.destroy()
		}
	})

	it('retains custody refusals for existing declaration directories', async () => {
		const scratch = createScratch()
		try {
			const directory = scratch.ensure('declaration.json')
			await expect(readStudyDeclarationBytes(scratch.path, directory)).rejects.toMatchObject({
				code: 'CUSTODY',
			})
		} finally {
			scratch.destroy()
		}
	})
	it('orders attribution groups by cause role and layer and keeps source order within each group', () => {
		const sources = STUDY_CAUSES.flatMap((cause) =>
			[...STUDY_ROLES, undefined].flatMap((role) =>
				[...STUDY_LAYERS, undefined].map((layer) => ({
					trial: `${cause}-${role}-${layer}`,
					goal: undefined,
					failure: {
						cause,
						role,
						message: 'Stopped',
						stop: layer === undefined ? undefined : buildStudyStop({ layer }),
					},
					executed: true,
				})),
			),
		)
		const groups = computeStudyAttributions([...sources].reverse())
		expect(groups).toEqual(
			sources.map((source) => ({
				cause: source.failure.cause,
				role: source.failure.role ?? null,
				layer: source.failure.stop?.layer ?? null,
				executed: 1,
				unexecuted: 0,
				stops:
					source.failure.stop === undefined
						? []
						: [{ trial: source.trial, id: 'num_predict', max: 8, consumed: 9 }],
			})),
		)
		const failure = {
			cause: 'capacity',
			role: 'judge',
			message: 'Capped',
			stop: buildStudyStop({ max: undefined, consumed: undefined }),
		} as const
		expect(
			computeStudyAttributions([
				{ trial: 'second', goal: 'write', failure, executed: false },
				{ trial: 'first', goal: 'read', failure, executed: true },
			]),
		).toEqual([
			{
				cause: 'capacity',
				role: 'judge',
				layer: 'model',
				executed: 1,
				unexecuted: 1,
				stops: [
					{ trial: 'second', goal: 'write', id: 'num_predict', max: null, consumed: null },
					{ trial: 'first', goal: 'read', id: 'num_predict', max: null, consumed: null },
				],
			},
		])
		expect(computeStudyAttributions([])).toEqual([])
	})

	it('reads a legacy attempt without a stop and reports null layer without inventing a reading', () => {
		const manifest = buildCustodyManifest()
		const trial = manifest.schedule[0]
		if (trial === undefined) throw new Error('Missing trial')
		const failure = {
			cause: 'capacity',
			message: 'Substantive generation reached its output cap',
			role: 'judge',
		}
		const legacy: unknown = {
			trial,
			executed: true,
			duration: 1,
			failure,
			observations: [
				{ goal: 'write', executed: true, duration: 1, failure, usage: [] },
				{ goal: 'read', executed: false, duration: 0, failure, usage: [] },
			],
		}
		expect(isStudyCustodyAttempt(legacy, manifest)).toBe(true)
		if (!isStudyCustodyAttempt(legacy, manifest)) throw new Error('Legacy attempt refused')
		const result = buildStudyReportResult([legacy], manifest)
		const report = computeStudyReport(
			result,
			buildStudyRubric(),
			buildCustodyAssessment(result, buildStudyRubric()),
			{},
		)
		expect(report).toMatchObject({
			operations: {
				trials: {
					faults: expect.arrayContaining([{ cause: 'capacity', executed: 1, unexecuted: 0 }]),
					attributions: [
						{
							cause: 'capacity',
							role: 'judge',
							layer: null,
							executed: 1,
							unexecuted: 0,
							stops: [],
						},
					],
				},
				goals: {
					faults: expect.arrayContaining([{ cause: 'capacity', executed: 1, unexecuted: 1 }]),
					attributions: [
						{
							cause: 'capacity',
							role: 'judge',
							layer: null,
							executed: 1,
							unexecuted: 1,
							stops: [],
						},
					],
				},
			},
		})
	})
	it('shares execution fixture identity across display metadata, purpose and rubric changes while binding actual policy and inputs', () => {
		const manifest = buildCustodyManifest()
		const scenarios = manifest.scenarios.map((scenario) => ({
			path: `scenarios/${scenario.id}.json`,
			digest: hashStudyBytes(encodeStudyJSON(scenario)),
		}))
		const first = computeStudyFixtureDigest(manifest.definition, scenarios)
		const renamed = {
			...manifest.definition,
			name: 'capacity',
			version: '2',
			question: 'Another question',
			purpose: 'capacity',
			rubric: 'rubric-v2.json',
		}
		expect(computeStudyFixtureDigest({ ...renamed, purpose: 'capacity' }, scenarios)).toBe(first)
		expect(
			computeStudyFixtureDigest({ ...manifest.definition, driver: 'different' }, scenarios),
		).not.toBe(first)
		expect(
			computeStudyFixtureDigest(
				{ ...manifest.definition, order: [...manifest.definition.order].reverse() },
				scenarios,
			),
		).not.toBe(first)
		expect(
			computeStudyFixtureDigest(
				manifest.definition,
				scenarios.map((entry) => ({ ...entry, digest: 'f'.repeat(64) })),
			),
		).not.toBe(first)
		expect(
			computeStudyCommandFingerprint(manifest.identity, manifest.bounds, manifest.definition),
		).not.toBe(
			computeStudyCommandFingerprint(manifest.identity, manifest.bounds, {
				...manifest.definition,
				question: 'Another question',
			}),
		)
	})
	it.each(STUDY_PATH_FORMS)(
		'normalizes $path to the host form of a forward-slash drive path and nothing else',
		({ path, backslash }) => {
			expect(normalizeStudyPath(path)).toBe(sep === '\\' ? backslash : path)
		},
	)
	it('contains portable relative paths and resolves explicit executable profile paths', () => {
		const scratch = createScratch()
		try {
			expect(resolveStudyPath(scratch.path, 'profiles/local.json')).toBe(
				join(scratch.path, 'profiles', 'local.json'),
			)
			expect(() => resolveStudyPath(scratch.path, '../escape')).toThrow('portable')
			expect(() => resolveStudyPath(scratch.path, 'profiles/con.json')).toThrow('portable')
			expect(() => resolveStudyPath(scratch.path, 'profiles\\local.json')).toThrow('portable')
			const profile = buildStudyProfile()
			expect(resolveStudyProfile(scratch.path, profile).subject).toBe(
				join(scratch.path, profile.subject),
			)
			expect(resolveStudyProfile(scratch.path, profile).agent).toBe(
				join(scratch.path, profile.agent),
			)
			expect(profile.subject).toBe('subject-v1')
			expect(profile.agent).toBe('agent-v1')
			expect(
				resolveStudyProfile(scratch.path, { ...profile, qualification: 'tmp/studies/capacity' })
					.qualification,
			).toBe('tmp/studies/capacity')
		} finally {
			scratch.destroy()
		}
	})

	it('changes the execution fingerprint when a deadline or bound artifact identity changes', () => {
		const manifest = buildCustodyManifest()
		const first = computeStudyCommandFingerprint(manifest.identity, manifest.bounds)
		expect(
			computeStudyCommandFingerprint(
				manifest.identity,
				manifest.bounds,
				manifest.definition,
				'a'.repeat(64),
			),
		).not.toBe(
			computeStudyCommandFingerprint(manifest.identity, manifest.bounds, manifest.definition),
		)
		expect(
			computeStudyCommandFingerprint(
				manifest.identity,
				manifest.bounds,
				manifest.definition,
				'a'.repeat(64),
			),
		).not.toBe(
			computeStudyCommandFingerprint(
				manifest.identity,
				manifest.bounds,
				manifest.definition,
				'b'.repeat(64),
			),
		)
		expect(first).toMatch(/^[a-f0-9]{64}$/)
		expect(
			computeStudyCommandFingerprint(
				{ ...manifest.identity, subject: 'f'.repeat(64) },
				manifest.bounds,
			),
		).not.toBe(first)
		expect(
			computeStudyCommandFingerprint(
				{ ...manifest.identity, agent: 'f'.repeat(64) },
				manifest.bounds,
			),
		).not.toBe(first)
		expect(
			computeStudyCommandFingerprint(manifest.identity, {
				...manifest.bounds,
				series: { ...manifest.bounds.series, duration: manifest.bounds.series.duration + 1 },
			}),
		).not.toBe(first)
	})

	it('changes the admitted profile identity and execution fingerprint when only driver settings change', () => {
		const manifest = buildCustodyManifest()
		const root = resolve('study-root')
		const profiles = [
			buildStudyProfile(),
			...STUDY_PROFILE_SETTINGS.map(buildStudySettingsProfile),
			buildStudyProfile(),
		]
		const sealed = profiles.map((profile) => {
			const source = parseStudyProfile(JSON.parse(JSON.stringify(profile)))
			const admitted = resolveStudyProfile(root, source)
			const identity = { ...manifest.identity, profile: computeStudyProfileDigest(source) }
			return {
				profile: identity.profile,
				fingerprint: computeStudyCommandFingerprint(identity, admitted.bounds, manifest.definition),
			}
		})
		expect(sealed.pop()).toEqual(sealed[0])
		expect(new Set(sealed.map(({ profile }) => profile)).size).toBe(sealed.length)
		expect(new Set(sealed.map(({ fingerprint }) => fingerprint)).size).toBe(sealed.length)
	})

	it('partitions attempted failures apart from cascaded unexecuted goals and counts completion by product and failure', () => {
		const manifest = buildCustodyManifest()
		const result = buildStudyReportResult(buildStudyOperationAttempts(manifest), manifest)
		const report = computeStudyReport(
			result,
			buildStudyRubric(),
			buildCustodyAssessment(result, buildStudyRubric()),
			{},
		)
		if (!isRecord(report)) throw new Error('Missing report')
		expect(report.operations).toMatchObject({
			trials: {
				scheduled: 8,
				terminal: 8,
				executed: 7,
				unexecuted: 1,
				completed: 3,
				faults: [
					{ cause: 'capacity', executed: 1, unexecuted: 0 },
					{ cause: 'infrastructure', executed: 1, unexecuted: 0 },
					{ cause: 'deadline', executed: 1, unexecuted: 0 },
					{ cause: 'interrupted', executed: 0, unexecuted: 1 },
					{ cause: 'content', executed: 0, unexecuted: 0 },
				],
			},
			goals: {
				scheduled: 16,
				executed: 10,
				unexecuted: 6,
				products: 9,
				partial: 1,
				completed: 8,
				faults: [
					{ cause: 'capacity', executed: 1, unexecuted: 1 },
					{ cause: 'infrastructure', executed: 0, unexecuted: 2 },
					{ cause: 'deadline', executed: 0, unexecuted: 1 },
					{ cause: 'interrupted', executed: 0, unexecuted: 2 },
					{ cause: 'content', executed: 0, unexecuted: 0 },
				],
			},
		})
	})

	it('reports a first executed content failure with the goals it leaves unexecuted under the same cause, apart by the executed fact', () => {
		const manifest = buildCustodyManifest()
		const refused: StudyFailure = {
			cause: 'content',
			message: 'Judge content was unusable',
			role: 'judge',
			stop: undefined,
		}
		const attempts = buildStudyOperationAttempts(manifest).map((attempt, index) =>
			index === 0
				? buildStudyAttempt(
						attempt.trial,
						true,
						[
							buildStudyObservation('write', true, { product: undefined, failure: refused }),
							buildStudyObservation('read', false, {
								failure: { ...refused, message: `Goal unexecuted: ${refused.message}` },
							}),
						],
						refused,
					)
				: attempt,
		)
		const result = buildStudyReportResult(attempts, manifest)
		const report = computeStudyReport(
			result,
			buildStudyRubric(),
			buildCustodyAssessment(result, buildStudyRubric()),
			{},
		)
		if (!isRecord(report) || !isRecord(report.operations)) throw new Error('Missing operations')
		const { trials, goals } = report.operations
		if (!isRecord(trials) || !isRecord(goals)) throw new Error('Missing partitions')
		expect(trials.faults).toContainEqual({ cause: 'content', executed: 1, unexecuted: 0 })
		expect(goals.faults).toContainEqual({ cause: 'content', executed: 1, unexecuted: 1 })
		expect(goals.faults).toContainEqual({ cause: 'interrupted', executed: 0, unexecuted: 2 })
		expect(goals.faults).toContainEqual({ cause: 'infrastructure', executed: 0, unexecuted: 2 })
	})

	it('excludes a product that carries a failure from completion and counts each affected record once per cause', () => {
		const manifest = buildCustodyManifest()
		const late = buildStudyFailure('deadline', 'Late')
		const cleanup = buildStudyFailure('infrastructure', 'Close failed')
		const attempts = buildStudyOperationAttempts(manifest).map((attempt, index) => {
			if (index === 0)
				return buildStudyAttempt(
					attempt.trial,
					true,
					[
						buildStudyObservation('write', true, { failure: late }),
						buildStudyObservation('read', false, {
							failure: buildStudyFailure('deadline', 'Goal unexecuted: Late'),
						}),
					],
					late,
				)
			// Both goals completed cleanly, then closing the trial failed.
			if (index === 6)
				return buildStudyAttempt(
					attempt.trial,
					true,
					[buildStudyObservation('write', true), buildStudyObservation('read', true)],
					cleanup,
				)
			return attempt
		})
		const result = buildStudyReportResult(attempts, manifest)
		const report = computeStudyReport(
			result,
			buildStudyRubric(),
			buildCustodyAssessment(result, buildStudyRubric()),
			{},
		)
		if (!isRecord(report) || !isRecord(report.operations)) throw new Error('Missing operations')
		expect(report.operations).toMatchObject({
			trials: {
				scheduled: 8,
				terminal: 8,
				executed: 7,
				unexecuted: 1,
				completed: 1,
				faults: [
					{ cause: 'capacity', executed: 1, unexecuted: 0 },
					{ cause: 'infrastructure', executed: 2, unexecuted: 0 },
					{ cause: 'deadline', executed: 2, unexecuted: 0 },
					{ cause: 'interrupted', executed: 0, unexecuted: 1 },
					{ cause: 'content', executed: 0, unexecuted: 0 },
				],
			},
			goals: {
				scheduled: 16,
				executed: 9,
				unexecuted: 7,
				products: 8,
				partial: 1,
				completed: 6,
				faults: [
					{ cause: 'capacity', executed: 1, unexecuted: 1 },
					{ cause: 'infrastructure', executed: 0, unexecuted: 2 },
					{ cause: 'deadline', executed: 1, unexecuted: 2 },
					{ cause: 'interrupted', executed: 0, unexecuted: 2 },
					{ cause: 'content', executed: 0, unexecuted: 0 },
				],
			},
		})
	})

	it('partitions records by their explicit fact without inferring it from product, usage or failure', () => {
		expect(computeStudyPartition([])).toEqual({ executed: 0, unexecuted: 0 })
		const records = [
			buildStudyObservation('write', true, { product: undefined, failure: buildStudyFailure() }),
			buildStudyObservation('write', true),
			buildStudyObservation('write', false),
			buildStudyObservation('write', false, { failure: buildStudyFailure('deadline') }),
		]
		expect(computeStudyPartition(records)).toEqual({ executed: 2, unexecuted: 2 })
		const attempts = buildStudyOperationAttempts(buildCustodyManifest())
		expect(computeStudyPartition(attempts)).toEqual({ executed: 7, unexecuted: 1 })
	})

	it('retains the declared denominator, semantic unknowns, separate repetitions and unknown actual usage', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			const rubric = buildStudyRubric()
			const assessment = buildCustodyAssessment(result, rubric)
			const report = computeStudyReport(
				{
					...result,
					attempts: result.attempts.map((attempt) => ({
						...attempt,
						observations: attempt.observations.map((observation) => ({
							...observation,
							usage: [
								{ role: 'agent', calls: 1, tokens: undefined, bytes: undefined, duration: 0 },
							],
						})),
					})),
				},
				rubric,
				assessment,
				{},
			)
			expect(report).toMatchObject({
				population: 'Complete declared trial and criterion horizon',
				scores: [
					{ arm: 'small', total: 8, achieved: 4, unknown: 4, lower: 0.5, upper: 1, coverage: 0.5 },
					{ arm: 'large', total: 8, achieved: 4, unknown: 4 },
				],
				costs: {
					roles: expect.arrayContaining([
						{
							role: 'agent',
							replayed: 0,
							measurements: 16,
							calls: 16,
							duration: 0,
							tokens: { known: 0, unknown: 16 },
							bytes: { known: 0, unknown: 16 },
						},
					]),
				},
				repetitions: [{ repetition: 0 }, { repetition: 1 }],
			})
			const evidence = await collectStudyEvidence(result)
			expect(Object.keys(evidence)).toEqual(result.manifest.schedule.map((trial) => trial.id))
			const trial = result.manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing trial')
			await appendFile(
				join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl'),
				' ',
			)
			await expect(collectStudyEvidence(result)).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it.each([
		{
			name: 'rewritten under the stale digest',
			sealed: false,
			rewrite: (text: string) => `${text}${text.split('\n')[0] ?? ''}\n`,
			message: 'Evidence changed after execution verification',
		},
		{
			name: 'without a trailing newline under a matching digest',
			sealed: true,
			rewrite: (text: string) => text.slice(0, -1),
			message: 'Evidence is incomplete',
		},
		{
			name: 'with an invalid row under a matching digest',
			sealed: true,
			rewrite: () => '{"event":1}\n',
			message: 'Evidence row is invalid',
		},
		{
			name: 'with a row that overflows a number under a matching digest',
			sealed: true,
			rewrite: () => '{"event":"saved","goal":"write","value":{"n":[1e999]}}\n',
			message: 'Evidence row is invalid',
		},
	])(
		'refuses sealed evidence $name with a custody failure naming it',
		async ({ sealed, rewrite, message }) => {
			const scratch = createScratch()
			try {
				const result = await retainStudyFixture(join(scratch.path, 'result'))
				const trial = result.manifest.schedule[0]
				if (trial === undefined) throw new Error('Missing trial')
				const path = join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl')
				const bytes = Buffer.from(rewrite(await readFile(path, 'utf8')), 'utf8')
				await writeFile(path, bytes)
				const sealPath = `trials/${trial.id}/evidence.jsonl`
				const tampered = sealed
					? {
							...result,
							seal: {
								...result.seal,
								files: result.seal.files.map((file) =>
									file.path === sealPath ? { ...file, digest: hashStudyBytes(bytes) } : file,
								),
							},
						}
					: result
				await expect(collectStudyEvidence(tampered)).rejects.toMatchObject({
					code: 'CUSTODY',
					message,
				})
			} finally {
				scratch.destroy()
			}
		},
		20000,
	)

	it('reads sealed rows whose text differs from their JSON text', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			const trial = requireValue(result.manifest.schedule[0])
			await writeFile(
				join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl'),
				`${STUDY_NONCANONICAL_ROWS.join('\n')}\n`,
			)
			const seal = await resealStudyFixture(result.directory, result.manifest)
			const evidence = await collectStudyEvidence({ ...result, seal })
			expect(evidence[trial.id]).toHaveLength(STUDY_NONCANONICAL_ROWS.length)
			expect(evidence[trial.id]?.[0]?.value).toEqual({ 9: 2, 10: 1 })
		} finally {
			scratch.destroy()
		}
	}, 20000)
})

describe('study selection helpers', () => {
	it('reads exactly one checkpoint row of a scheduled source trial as a seed', async () => {
		const scratch = createScratch()
		try {
			const row = { event: STUDY_CHECKPOINT_EVENT, goal: 'write', value: { state: 'g2' } }
			const saved = { event: 'saved', goal: 'write', value: 'remember' }
			const manifest = buildCompactCustodyManifest()
			const trial = requireValue(manifest.schedule[0])
			const result = await retainStudyFixture(join(scratch.path, 'one'), manifest, [saved, row])
			expect(STUDY_CHECKPOINT_EVENT).toBe('checkpoint')
			await expect(readStudySeed(result, trial.id, 'write')).resolves.toEqual({
				seed: {
					result: result.manifest.id,
					seal: result.seal.id,
					trial: trial.id,
					goal: 'write',
					digest: createHash('sha256')
						.update('{"event":"checkpoint","goal":"write","value":{"state":"g2"}}\n')
						.digest('hex'),
				},
				value: { state: 'g2' },
			})
			await expect(readStudySeed(result, trial.id, 'read')).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			await expect(readStudySeed(result, 'r9-s9-a9', 'write')).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			const doubled = await retainStudyFixture(join(scratch.path, 'two'), manifest, [row, row])
			await expect(readStudySeed(doubled, trial.id, 'write')).rejects.toMatchObject({
				code: 'CUSTODY',
			})
		} finally {
			scratch.destroy()
		}
	})

	it('binds a selection into the execution fingerprint and keeps a selection-free one unchanged', () => {
		const manifest = buildCustodyManifest()
		const { identity, bounds, definition } = manifest
		const plain = computeStudyCommandFingerprint(identity, bounds, definition)
		const selections = [
			{ trial: 'r1-s1-a1', goals: undefined, seed: undefined },
			{ trial: undefined, goals: { first: 'write', last: 'write' }, seed: undefined },
			{ trial: 'r1-s1-a1', goals: undefined, seed: STUDY_SELECTION_SEED },
		]
		const prints = [undefined, ...selections].map((selection) =>
			computeStudyCommandFingerprint(identity, bounds, definition, undefined, selection),
		)
		expect(prints[0]).toBe(plain)
		expect(new Set([plain, ...prints]).size).toBe(4)
	})

	it('reports a one-trial selection over its scheduled arm and repetition with every number finite', () => {
		const base = buildCustodyManifest()
		const trial = requireValue(base.schedule.find((entry) => entry.id === 'r2-s1-a2'))
		const selection = { trial: trial.id, goals: undefined, seed: undefined }
		const manifest = { ...base, schedule: [trial], selection }
		const result = buildStudyReportResult([buildCustodyAttempt(manifest, trial)], manifest)
		const rubric = buildStudyRubric()
		const assessment = { ...buildCustodyAssessment(result, rubric), unselected: ['second-write'] }
		const report = computeStudyReport(result, rubric, assessment, {})
		expect(report).toMatchObject({
			population: 'Selected segment of the declared trial and criterion horizon',
			selection: { trial: 'r2-s1-a2' },
			unselected: ['second-write'],
			scores: [{ arm: 'large', total: 2 }],
			repetitions: [{ repetition: 1, arms: [{ arm: 'large', total: 2 }] }],
		})
		const wire = parseJSON(JSON.stringify(report))
		if (!isRecord(wire) || !isArray(wire.scores) || !isArray(wire.repetitions))
			throw new Error('Missing selected report rows')
		const rows = [
			...wire.scores,
			...wire.repetitions.flatMap((repetition) =>
				isRecord(repetition) && isArray(repetition.arms) ? repetition.arms : [],
			),
		].filter(isRecord)
		expect(rows).toHaveLength(2)
		const readings = rows.flatMap((row) => STUDY_SELECTION_NUMBERS.map((key) => row[key]))
		expect(readings).toHaveLength(16)
		expect(readings.every(Number.isFinite)).toBe(true)
		const full = buildStudyReportResult(
			base.schedule.map((entry) => buildCustodyAttempt(base, entry)),
			base,
		)
		const unselected = computeStudyReport(full, rubric, buildCustodyAssessment(full, rubric), {})
		expect(unselected).not.toHaveProperty('selection')
		expect(unselected).not.toHaveProperty('unselected')
		expect(unselected).toMatchObject({
			population: 'Complete declared trial and criterion horizon',
			repetitions: [
				{ repetition: 0, arms: [{ arm: 'small' }, { arm: 'large' }] },
				{ repetition: 1, arms: [{ arm: 'small' }, { arm: 'large' }] },
			],
		})
	})
})

describe('computeStudyReport over a keyed replay', () => {
	it.each(STUDY_STOP_SWITCHES)(
		'reads a served request as replayed and names the keyed source, triage=%s',
		(triage) => {
			const role = triage ? 'triage' : 'judge'
			const base = buildCustodyManifest()
			const keyed = {
				result: 'source',
				seal: 'd'.repeat(64),
				identity: base.identity,
				roles: [role],
				offline: false,
			} as const
			const manifest = { ...base, keyed }
			const attempts = manifest.schedule.map((trial) => {
				const attempt = buildCustodyAttempt(manifest, trial)
				return {
					...attempt,
					observations: attempt.observations.map((observation, index) =>
						index === 0
							? {
									...observation,
									usage: [
										{ role, calls: 1, tokens: 11, bytes: 7, duration: 3, replayed: true },
										{ role, calls: 1, tokens: 5, bytes: 2, duration: 1 },
									] as const,
								}
							: { ...observation, usage: [] },
					),
				}
			})
			const result = buildStudyReportResult(attempts, manifest)
			const report = computeStudyReport(
				result,
				buildStudyRubric(),
				buildCustodyAssessment(result, buildStudyRubric()),
				{},
			)
			const count = manifest.schedule.length
			expect(report).toMatchObject({
				keyed: { result: 'source', seal: 'd'.repeat(64), roles: [role], offline: false },
				costs: {
					roles: expect.arrayContaining([
						{
							role,
							replayed: count,
							measurements: count,
							calls: count,
							duration: count,
							tokens: { known: 5 * count, unknown: 0 },
							bytes: { known: 2 * count, unknown: 0 },
						},
					]),
				},
			})
		},
	)

	it('holds no keyed block without a keyed source', () => {
		const manifest = buildCustodyManifest()
		const result = buildStudyReportResult(
			manifest.schedule.map((trial) => buildCustodyAttempt(manifest, trial)),
			manifest,
		)
		expect(
			computeStudyReport(
				result,
				buildStudyRubric(),
				buildCustodyAssessment(result, buildStudyRubric()),
				{},
			),
		).not.toHaveProperty('keyed')
	})
})

describe('computeStudyReport setup and source', () => {
	it('states a keyed or prefix replay source by its summed trial duration and the wire sums of its rows', () => {
		const original = buildCompactCustodyManifest()
		const source = buildStudyReportResult(
			original.schedule.map((trial, index) => ({
				...buildCustodyAttempt(original, trial),
				duration: index === 0 ? 7000 : 894,
			})),
			original,
		)
		const evidence = Object.fromEntries(
			original.schedule.map((trial) => [trial.id, STUDY_SOURCE_ROWS]),
		)
		const origin = { result: original.id, seal: source.seal.id, identity: original.identity }
		const rubric = buildStudyRubric()
		for (const member of [
			{ keyed: { ...origin, roles: ['agent', 'judge', 'triage'], offline: true } },
			{ ancestor: origin },
		] as const) {
			const manifest = buildCustodyManifest({ ...member, id: 'b'.repeat(64) })
			const result = buildStudyReportResult(
				manifest.schedule.map((trial) => buildCustodyAttempt(manifest, trial)),
				manifest,
			)
			const report = computeStudyReport(
				result,
				rubric,
				buildCustodyAssessment(result, rubric),
				{},
				{ result: source, evidence },
			)
			expect(isRecord(report) ? report.source : undefined).toEqual({
				result: original.id,
				seal: source.seal.id,
				duration: 7894,
				roles: [
					{ role: 'agent', calls: 4, duration: 6001.5 },
					{ role: 'judge', calls: 2, duration: 600 },
					{ role: 'triage', calls: 2, duration: 80 },
				],
			})
		}
	})

	it('states an unfound source by the identity its replay recorded, refuses a source of another seal, and holds no source without one', () => {
		const original = buildCompactCustodyManifest()
		const source = buildStudyReportResult(
			original.schedule.map((trial) => buildCustodyAttempt(original, trial)),
			original,
		)
		const keyed = {
			result: original.id,
			seal: source.seal.id,
			identity: original.identity,
			roles: ['judge'],
			offline: true,
		} as const
		const rubric = buildStudyRubric()
		const manifest = buildCustodyManifest({ keyed })
		const result = buildStudyReportResult(
			manifest.schedule.map((trial) => buildCustodyAttempt(manifest, trial)),
			manifest,
		)
		const assessment = buildCustodyAssessment(result, rubric)
		const report = computeStudyReport(result, rubric, assessment, {})
		expect(isRecord(report) ? report.source : undefined).toEqual({
			result: original.id,
			seal: source.seal.id,
			status: 'absent',
		})
		const other = { ...source, seal: { ...source.seal, id: 'f'.repeat(64) } }
		expect(() =>
			computeStudyReport(result, rubric, assessment, {}, { result: other, evidence: {} }),
		).toThrow('Replay source differs from the seal its replay recorded')
		const live = buildStudyReportResult(
			original.schedule.map((trial) => buildCustodyAttempt(original, trial)),
			original,
		)
		const unreplayed = buildCustodyAssessment(live, rubric)
		expect(computeStudyReport(live, rubric, unreplayed, {})).not.toHaveProperty('source')
		expect(() =>
			computeStudyReport(live, rubric, unreplayed, {}, { result: source, evidence: {} }),
		).toThrow('Replay source differs from the seal its replay recorded')
	})

	it('omits the daemon version from a report whose evidence holds no version row', () => {
		const manifest = {
			...buildCompactCustodyManifest(),
			host: { platform: 'linux', architecture: 'x64' },
		}
		const result = buildStudyReportResult(
			manifest.schedule.map((trial) => buildCustodyAttempt(manifest, trial)),
			manifest,
		)
		const rubric = buildStudyRubric()
		const rows = [buildStudyWireRow('agent', 12.5)]
		const report = computeStudyReport(
			result,
			rubric,
			buildCustodyAssessment(result, rubric),
			Object.fromEntries(manifest.schedule.map((trial) => [trial.id, rows])),
		)
		expect(isRecord(report) ? report.setup : undefined).toEqual({
			platform: 'linux',
			architecture: 'x64',
			models: [],
			roles: [{ role: 'agent', calls: 2, duration: 25 }],
		})
	})

	it('reads the daemon executable, the distinct versions, and each placed model the setup ran under', () => {
		const manifest = {
			...buildCompactCustodyManifest(),
			host: { platform: 'win32', architecture: 'x64', daemon: STUDY_DAEMON_STARTUP },
		}
		const rows = [
			...STUDY_SOURCE_ROWS,
			...STUDY_SOURCE_ROWS,
			{ event: 'version', goal: 'read', value: { version: null } },
			{ event: 'version', goal: 'read', value: { version: '0.13.1' } },
		]
		expect(computeStudySetup(manifest, rows)).toEqual({
			platform: 'win32',
			architecture: 'x64',
			daemon: { executable: '/opt/ollama/bin/ollama', versions: ['0.13.0', '0.13.1'] },
			models: [{ role: 'judge', model: 'judge-model', placement: { num_gpu: 0 } }],
			roles: [
				{ role: 'agent', calls: 4, duration: 6001.5 },
				{ role: 'judge', calls: 2, duration: 600 },
				{ role: 'triage', calls: 2, duration: 80 },
			],
		})
		expect(
			computeStudySetup({ ...manifest, host: { daemon: 'not json' } }, [
				buildStudyWireRow('judge', 1, 0),
				buildStudyWireRow('judge', 1, 2),
			]),
		).toEqual({
			models: [
				{ role: 'judge', model: 'judge-model', placement: { num_gpu: 0 } },
				{ role: 'judge', model: 'judge-model', placement: { num_gpu: 2 } },
			],
			roles: [{ role: 'judge', calls: 2, duration: 2 }],
		})
	})

	it('leaves a role duration absent when any of its rows carries no elapsed reading, never 0', () => {
		expect(
			computeStudyWireUsage([
				buildStudyWireRow('agent', 5),
				buildStudyWireRow('agent'),
				buildStudyWireRow('judge', 0),
				{ event: 'wire', goal: 'write', value: 'unread' },
				{ event: 'saved', goal: 'write', value: { role: 'triage', elapsed: 1 } },
			]),
		).toEqual([
			{ role: 'agent', calls: 2 },
			{ role: 'judge', calls: 1, duration: 0 },
		])
		expect(computeStudyWireUsage([])).toEqual([])
	})

	it('shows a labeled report each lane control tally as imported, and labels absent without any', () => {
		expect(computeStudyLabelReport(undefined)).toEqual({ status: 'absent' })
		const labels = {
			packet: 'a'.repeat(64),
			labeler: 'haiku+sonnet',
			version: '1',
			created: '2026-11-18T00:00:00.000Z',
			usage: [{ role: 'judge', calls: 1, duration: 2, tokens: undefined }],
			judgments: [],
			controls: [
				{ labeler: 'haiku', answered: 4, missed: 1 },
				{ labeler: 'sonnet', answered: 3, missed: 2 },
			],
		} as const
		expect(computeStudyLabelReport(labels)).toEqual({
			labeler: 'haiku+sonnet',
			version: '1',
			usage: [{ role: 'judge', calls: 1, duration: 2 }],
			controls: {
				origin: 'imported',
				lanes: [
					{ labeler: 'haiku', answered: 4, missed: 1 },
					{ labeler: 'sonnet', answered: 3, missed: 2 },
				],
			},
		})
		const { controls: _controls, ...untallied } = labels
		expect(computeStudyLabelReport(untallied)).not.toHaveProperty('controls')
	})
})

describe('study history helpers', () => {
	it('computes an execution cost over live usage that equals the report costs', () => {
		const manifest = buildCustodyManifest()
		const attempts = manifest.schedule.map((trial) => {
			const attempt = buildCustodyAttempt(manifest, trial)
			return {
				...attempt,
				duration: 250,
				observations: attempt.observations.map((observation, index) =>
					index === 0
						? {
								...observation,
								usage: [
									{ role: 'agent', calls: 2, duration: 30 },
									{ role: 'tool', calls: 1, duration: 5, tokens: 3 },
									{ role: 'agent', calls: 1, duration: 9, replayed: true },
								] as const,
							}
						: observation,
				),
			}
		})
		const count = manifest.schedule.length
		const cost = computeStudyCost(attempts)
		expect(count).toBeGreaterThan(1)
		expect(cost).toEqual(
			buildStudyCostFixture(250 * count, [
				{ role: 'agent', calls: 2 * count, duration: 30 * count },
				{ role: 'tool', calls: count, duration: 5 * count },
			]),
		)
		const result = buildStudyReportResult(attempts, manifest)
		expect(
			computeStudyReport(
				result,
				buildStudyRubric(),
				buildCustodyAssessment(result, buildStudyRubric()),
				{},
			),
		).toMatchObject({
			costs: {
				duration: cost.duration,
				roles: cost.roles.map((entry) => expect.objectContaining(entry)),
			},
		})
		expect(computeStudyCost([])).toEqual(buildStudyCostFixture(0))
	})

	it('subtracts a preceding cost field by field and counts a role the preceding cost omits as zero', () => {
		expect(
			computeStudyDifference(
				{
					duration: 900,
					roles: [
						{ role: 'agent', calls: 4, duration: 800 },
						{ role: 'judge', calls: 1, duration: 50 },
					],
				},
				{ duration: 1200, roles: [{ role: 'agent', calls: 3, duration: 500 }] },
			),
		).toEqual({
			duration: -300,
			roles: [
				{ role: 'agent', calls: 1, duration: 300 },
				{ role: 'judge', calls: 1, duration: 50 },
			],
		})
	})

	it('computes a spread whose median interpolates and refuses a reading that is not finite', () => {
		expect(computeStudySpread([1320000, 420000, 840000])).toEqual({
			minimum: 420000,
			median: 840000,
			maximum: 1320000,
		})
		expect(computeStudySpread([4, 1, 3, 2])).toEqual({ minimum: 1, median: 2.5, maximum: 4 })
		expect(computeStudySpread([7])).toEqual({ minimum: 7, median: 7, maximum: 7 })
		expect(computeStudySpread([])).toBeUndefined()
		expect(() => computeStudySpread([1, Number.NaN])).toThrow(
			expect.objectContaining({ code: 'CONFIG' }),
		)
	})

	it('groups by fingerprint and keyed source, never by location, and orders each identity by creation', () => {
		const manifest = buildCompactCustodyManifest()
		const attempts = manifest.schedule.map((trial) => buildCustodyAttempt(manifest, trial))
		const late = {
			...buildStudyReportResult(attempts, {
				...manifest,
				id: 'late',
				created: '2026-11-02T00:00:00.000Z',
			}),
			directory: join('closure', 'late'),
		}
		const soon = {
			...buildStudyReportResult(attempts, {
				...manifest,
				id: 'soon',
				created: '2026-11-01T00:00:00.000Z',
			}),
			directory: join('checkout', 'soon'),
		}
		const keyed = buildStudyReportResult(attempts, {
			...manifest,
			id: 'keyed',
			created: '2026-11-03T00:00:00.000Z',
			keyed: {
				result: 'soon',
				seal: 'e'.repeat(64),
				identity: manifest.identity,
				roles: ['judge'],
				offline: true,
			},
		})
		const replay = buildStudyReportResult(attempts, {
			...manifest,
			id: 'replay',
			created: '2026-11-04T00:00:00.000Z',
			ancestor: { result: 'soon', seal: 'e'.repeat(64), identity: manifest.identity },
		})
		const selected = buildStudyReportResult(attempts, {
			...manifest,
			id: 'selected',
			created: '2026-11-05T00:00:00.000Z',
			selection: {
				trial: requireValue(manifest.schedule[0]).id,
				goals: undefined,
				seed: undefined,
			},
		})
		const history = computeStudyHistory([selected, late, replay, keyed, soon])
		expect(history.map((entry) => entry.results.map(({ result }) => result))).toEqual([
			['soon', 'late'],
			['keyed'],
			['replay'],
			['selected'],
		])
		expect(history.map((entry) => entry.results.map(({ path }) => path))).toEqual([
			[join('checkout', 'soon'), join('closure', 'late')],
			[''],
			[''],
			[''],
		])
		const [fresh, served, replayed, segment] = history
		expect(served?.fingerprint).toBe(fresh?.fingerprint)
		expect(served?.keyed).toMatchObject({ result: 'soon', roles: ['judge'], offline: true })
		expect(fresh?.keyed).toBeUndefined()
		expect(replayed?.fingerprint).not.toBe(fresh?.fingerprint)
		expect(replayed?.ancestor).toMatchObject({ result: 'soon' })
		expect(segment?.fingerprint).not.toBe(fresh?.fingerprint)
		expect(fresh?.spread).toEqual(buildStudySpreadFixture({ minimum: 0, median: 0, maximum: 0 }))
		expect(served?.spread).toBeUndefined()
		expect(fresh?.results.map(({ difference }) => difference)).toEqual([
			undefined,
			buildStudyCostFixture(0),
		])
		expect(computeStudyHistory([])).toEqual([])
	})
})

describe('progress presentation and containment helpers', () => {
	it('detects equal and nested trace paths lexically and physically while admitting sibling paths', () => {
		const scratch = createScratch()
		try {
			const result = join(scratch.path, 'result')
			expect(isStudyContainedPath(result, result)).toBe(true)
			expect(isStudyContainedPath(result, join(result, 'trace.ndjson'))).toBe(true)
			expect(isStudyContainedPath(result, join(result, 'execution', 'trace.ndjson'))).toBe(true)
			expect(isStudyContainedPath(result, join(scratch.path, 'trace.ndjson'))).toBe(false)
			expect(isStudyContainedPath(join(scratch.path, 'Run1'), join(scratch.path, 'run1'))).toBe(
				process.platform === 'win32',
			)
			expect(
				isStudyContainedPath(
					join(scratch.path, 'Run1'),
					join(scratch.path, 'run1', 'trace.ndjson'),
				),
			).toBe(process.platform === 'win32')
			expect(resolveStudyPhysicalPath(join(result, 'nested', 'trace.ndjson'))).toContain(
				'trace.ndjson',
			)
		} finally {
			scratch.destroy()
		}
	})

	it('formats series, trace, advance, and snapshot lines without prompt or response text', () => {
		expect(formatStudySeriesLine({ event: 'start', study: 's', total: 2, goals: 4 })).toContain(
			'[study] start s trials=0/2 goals=4',
		)
		expect(
			formatStudyTraceLine(
				{ event: 'record', goal: 'write', dispatch: 1, estimate: 12, projected: 24 },
				'r1-s1-a1',
			),
		).toBe('[study] r1-s1-a1 write dispatch=1 estimate=12 cost=24')
		expect(
			formatStudyProgressAdvance(
				{ event: 'evidence', trial: 'r1-s1-a1', goal: 'write', line: 1, name: 'note' },
				'text',
			),
		).toBe('[progress] r1-s1-a1 write #1 note')
		expect(
			JSON.parse(
				formatStudyProgressAdvance({ event: 'seal', id: 'run-1', sealed: true }, 'ndjson'),
			),
		).toEqual({ event: 'seal', id: 'run-1', sealed: true })
		const snapshotLines = formatStudyProgressSnapshot(
			{ id: 'run-1', sealed: true, trials: [] },
			'text',
		)
		expect(snapshotLines).toEqual(['[progress] run-1 sealed=true trials=0'])
	})
})
