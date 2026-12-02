import { requireValue } from '@orkestrel/test'
import { createScratch } from '@orkestrel/test/server'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ArtifactError } from '../../../../src/server/artifacts/errors.js'
import { ArtifactLoader } from '../../../../src/server/artifacts/ArtifactLoader.js'
import {
	computeArtifactContentDigest,
	computeArtifactRuntimeDigest,
} from '../../../../src/server/artifacts/helpers.js'
import { hashStudyBytes } from '../../../../src/server/helpers.js'
import {
	collectStudyEntries,
	computeStudyBundleDigest,
	computeStudyInstrumentDigest,
} from '../../../../src/server/processes/helpers.js'
import { StudyArtifactLoader } from '../../../../src/server/processes/StudyArtifactLoader.js'
import {
	STUDY_ARTIFACT_DRIFT_POINTS,
	STUDY_ARTIFACT_DRIFTS,
	driveStudyArtifactOpen,
	freezeStudyArtifactOpen,
	writeStudyArtifactFreeze,
	writeStudyArtifactOpen,
} from '../../../setupServer.js'
import { buildStudyProfile } from '../../../setupStudy.js'

describe('StudyArtifactLoader', () => {
	it('binds server face bytes while the executable entry stays equal', async () => {
		const scratch = createScratch()
		try {
			scratch.write(
				'runtime/package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', type: 'module' }),
			)
			const bin = 'throw new Error("instrument must not execute")'
			const entry = scratch.write('runtime/dist/bin/main.js', bin)
			const server = 'throw new Error("server must not execute")'
			scratch.write('runtime/dist/src/server/index.js', server)
			scratch.write(
				'subject/package.json',
				JSON.stringify({ name: 'fixture-subject', version: '1.0.0', type: 'module' }),
			)
			const subject = scratch.write(
				'subject/dist/index.js',
				'throw new Error("subject must not execute")',
			)
			const member = 'export const value = 11\n'
			scratch.write('subject/dist/member.js', member)
			const adapter = scratch.write('adapter/index.ts', 'export const adapter = true')
			const options = {
				entry,
				adapter,
				root: realpathSync(resolve('.')),
				profile: {
					...buildStudyProfile(),
					agent: subject,
					subject,
					roots: [join(scratch.path, 'subject')],
				},
			}
			const original = await new StudyArtifactLoader(options).inspect()
			expect((await new StudyArtifactLoader(options).inspect()).instrument).toBe(
				original.instrument,
			)
			const substituted = member.replace('11', '12')
			expect(Buffer.byteLength(substituted)).toBe(Buffer.byteLength(member))
			scratch.write('subject/dist/member.js', substituted)
			expect(scratch.read('subject/dist/index.js')).toBe(
				'throw new Error("subject must not execute")',
			)
			expect(scratch.read('adapter/index.ts')).toBe('export const adapter = true')
			expect((await new StudyArtifactLoader(options).inspect()).content).not.toBe(original.content)
			scratch.write('runtime/dist/src/server/index.js', `${server} `)
			expect(scratch.read('runtime/dist/bin/main.js')).toBe(bin)
			expect((await new StudyArtifactLoader(options).inspect()).instrument).not.toBe(
				original.instrument,
			)
		} finally {
			scratch.destroy()
		}
	})

	it('inspects complete built inventory without executing selected entries and binds instrument drift', async () => {
		const scratch = createScratch()
		try {
			const entry = scratch.write(
				'instrument.cjs',
				'throw new Error("instrument must not execute")',
			)
			scratch.write(
				'package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', type: 'module' }),
			)
			const adapter = scratch.write('adapter/index.ts', 'export const adapter = true')
			const subject = scratch.write('dist/index.js', 'throw new Error("subject must not execute")')
			scratch.write('dist/unused.js', 'export const unused = true')
			const profile = { ...buildStudyProfile(), agent: subject, subject, roots: [scratch.path] }
			const artifacts = new StudyArtifactLoader({
				entry,
				adapter,
				root: realpathSync(resolve('.')),
				profile,
			})
			const identity = await artifacts.inspect()
			expect(identity.subject).toMatch(/^[a-f0-9]{64}$/)
			expect(identity.agent).toMatch(/^[a-f0-9]{64}$/)
			expect(identity.agent).toBe(identity.subject)
			expect(identity.instrument).not.toBe(identity.subject)
			expect(identity.provider).toBeUndefined()
			expect(await artifacts.inspect()).toEqual(identity)
			scratch.write('dist/unused.js', 'export const unused = false')
			expect(() => artifacts.verify()).toThrow(/inventory drifted/)
			const renewed = new StudyArtifactLoader({
				entry,
				adapter,
				root: realpathSync(resolve('.')),
				profile,
			})
			expect((await renewed.inspect()).subject).not.toBe(identity.subject)
			scratch.write('instrument.cjs', 'throw new Error("changed instrument")')
			expect(() => renewed.verify()).toThrow(/instrument bytes drifted/)
			expect(
				() =>
					new StudyArtifactLoader({ entry: 'relative.cjs', adapter, root: resolve('.'), profile }),
			).toThrow(/absolute/)
			expect(
				() =>
					new StudyArtifactLoader({
						entry,
						adapter,
						root: resolve('.'),
						profile: { ...profile, agent: 'agent-v1' },
					}),
			).toThrow(/absolute/)
		} finally {
			scratch.destroy()
		}
	})

	it('binds the selected agent occurrence and its bytes into the identity without evaluating any entry', async () => {
		const scratch = createScratch()
		try {
			const entry = scratch.write(
				'instrument.cjs',
				'throw new Error("instrument must not execute")',
			)
			scratch.write(
				'package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', type: 'module' }),
			)
			const adapter = scratch.write('adapter/index.ts', 'export const adapter = true')
			const subject = scratch.write('dist/index.js', 'throw new Error("subject must not execute")')
			const occurrences = ['first', 'second'].map((name) => {
				scratch.write(
					`${name}/package.json`,
					JSON.stringify({ name: 'fixture-agent', version: '1.0.0', type: 'module' }),
				)
				const root = scratch.ensure(name)
				return {
					root,
					agent: scratch.write(
						`${name}/dist/index.js`,
						`throw new Error("${name} must not execute")`,
					),
				}
			})
			const roots = [scratch.path, ...occurrences.map(({ root }) => root)]
			const [first, second] = occurrences.map(({ agent }) => agent)
			if (first === undefined || second === undefined) throw new Error('Missing occurrence')
			const options = { entry, adapter, root: realpathSync(resolve('.')) }
			const profile = { ...buildStudyProfile(), subject, roots }
			const selectedFirst = await new StudyArtifactLoader({
				...options,
				profile: { ...profile, agent: first },
			}).inspect()
			const selectedSecond = await new StudyArtifactLoader({
				...options,
				profile: { ...profile, agent: second },
			}).inspect()
			expect(selectedFirst.subject).not.toBe(selectedFirst.agent)
			expect(selectedFirst.agent).not.toBe(selectedSecond.agent)
			const repeated = await new StudyArtifactLoader({
				...options,
				profile: { ...profile, agent: first },
			}).inspect()
			expect(repeated).toEqual(selectedFirst)
			scratch.write('first/dist/index.js', 'throw new Error("first changed")')
			const changed = await new StudyArtifactLoader({
				...options,
				profile: { ...profile, agent: first },
			}).inspect()
			expect(changed.agent).not.toBe(selectedFirst.agent)
		} finally {
			scratch.destroy()
		}
	})

	it('binds each package root manifest by its projection, so install intent leaves every identity unchanged', async () => {
		const scratch = createScratch()
		try {
			const runtime = { name: '@orkestrel/study', version: '1.0.0', type: 'module' }
			scratch.write('runtime/package.json', JSON.stringify(runtime))
			const entry = scratch.write(
				'runtime/dist/bin/main.js',
				'throw new Error("instrument must not execute")',
			)
			const adapter = scratch.write('adapter/index.ts', 'export const adapter = true')
			const subject = scratch.write(
				'subject/dist/index.js',
				'throw new Error("subject must not execute")',
			)
			const manifest = {
				name: 'fixture-subject',
				version: '1.0.0',
				type: 'module',
				exports: './dist/index.js',
				dependencies: { 'fixture-dependency': '^1.0.0' },
			}
			scratch.write('subject/package.json', JSON.stringify(manifest))
			const options = {
				entry,
				adapter,
				root: realpathSync(resolve('.')),
				profile: {
					...buildStudyProfile(),
					agent: subject,
					subject,
					roots: [join(scratch.path, 'subject')],
				},
			}
			const loader = new StudyArtifactLoader(options)
			const original = await loader.inspect()
			for (const intent of [
				{
					...manifest,
					dependencies: { 'fixture-dependency': 'file:../vendor/fixture-dependency' },
				},
				{ ...manifest, overrides: { 'fixture-dependency': '1.0.1' } },
			]) {
				scratch.write('subject/package.json', JSON.stringify(intent))
				expect(await new StudyArtifactLoader(options).inspect()).toEqual(original)
				expect(() => loader.verify()).not.toThrow()
			}
			scratch.write(
				'runtime/package.json',
				JSON.stringify({ ...runtime, devDependencies: { 'fixture-dependency': '1.0.0' } }),
			)
			expect(await new StudyArtifactLoader(options).inspect()).toEqual(original)
			scratch.write('runtime/package.json', JSON.stringify(runtime))
			for (const kept of [
				{ ...manifest, version: '1.0.1' },
				{ ...manifest, exports: './dist/main.js' },
			]) {
				scratch.write('subject/package.json', JSON.stringify(kept))
				expect(() => loader.verify()).toThrow(/drifted/)
				const moved = await new StudyArtifactLoader(options).inspect()
				expect(moved.subject).not.toBe(original.subject)
				expect(moved.content).not.toBe(original.content)
			}
			scratch.write('subject/package.json', JSON.stringify(manifest))
			scratch.write('subject/dist/index.js', 'throw new Error("subject changed")')
			expect(() => loader.verify()).toThrow(/drifted/)
			expect((await new StudyArtifactLoader(options).inspect()).subject).not.toBe(original.subject)
		} finally {
			scratch.destroy()
		}
	})

	it('derives every identity a separately inspected adapter inventory gives', async () => {
		const scratch = createScratch()
		try {
			const { options, runtime } = writeStudyArtifactOpen(scratch)
			const roots = [...options.profile.roots, runtime]
			const source = { root: dirname(options.adapter), entry: options.adapter }
			const code = new ArtifactLoader({ entries: [], roots, source, instrument: runtime }).inspect()
			const selected = new ArtifactLoader({
				entries: collectStudyEntries(options.profile),
				roots,
				source,
				instrument: runtime,
			}).inspect()
			const entry = hashStudyBytes(readFileSync(options.entry))
			expect(await new StudyArtifactLoader(options).inspect()).toEqual({
				runtime: computeArtifactRuntimeDigest(code),
				content: computeArtifactContentDigest({ ...code, entries: selected.entries }, entry),
				agent: computeStudyBundleDigest(code, options.profile.agent),
				subject: computeStudyBundleDigest(code, options.profile.subject),
				provider: computeStudyBundleDigest(code, requireValue(options.profile.provider).entry),
				instrument: computeStudyInstrumentDigest(entry, code),
			})
		} finally {
			scratch.destroy()
		}
	})

	it('refuses forest drift between two inspections at the second inspection', async () => {
		const scratch = createScratch()
		try {
			const artifacts = new StudyArtifactLoader(writeStudyArtifactOpen(scratch).options)
			await artifacts.inspect()
			scratch.write('agent/dist/unused.js', 'export const unused = false\n')
			const refusal: unknown = await artifacts.inspect().catch((error: unknown) => error)
			expect(refusal).toBeInstanceOf(ArtifactError)
			expect(refusal).toMatchObject({ code: 'ARTIFACT', message: 'Artifact inventory drifted' })
		} finally {
			scratch.destroy()
		}
	})

	it('refuses a file the closure gains outside every inventory at the following verify', async () => {
		const scratch = createScratch()
		try {
			const fixture = writeStudyArtifactOpen(scratch)
			const options = await freezeStudyArtifactOpen(fixture, writeStudyArtifactFreeze(fixture))
			expect(options.adapter).toBe(join(scratch.path, 'closure', 'adapter', 'index.ts'))
			const captured = requireValue(options.closure).closure.options
			const artifacts = new StudyArtifactLoader(options)
			await artifacts.inspect()
			const inventory = new ArtifactLoader(captured).inspect()
			expect(() => artifacts.verify()).not.toThrow()
			writeFileSync(
				join(dirname(options.profile.agent), 'index.d.ts'),
				'export declare const role: string\n',
			)
			expect(new ArtifactLoader(captured).inspect()).toEqual(inventory)
			const refusal: unknown = await Promise.resolve()
				.then(() => artifacts.verify())
				.catch((error: unknown) => error)
			expect(refusal).toBeInstanceOf(ArtifactError)
			expect(refusal).toMatchObject({
				code: 'DRIFT',
				message: 'Artifact closure membership drifted',
			})
		} finally {
			scratch.destroy()
		}
	})

	it('refuses adapter source drift outside the closure at the following verify', async () => {
		const scratch = createScratch()
		try {
			const fixture = writeStudyArtifactOpen(scratch)
			const { source: _source, ...built } = writeStudyArtifactFreeze(fixture)
			const options = await freezeStudyArtifactOpen(fixture, built)
			expect(options.adapter).toBe(fixture.options.adapter)
			const artifacts = new StudyArtifactLoader(options)
			const identity = await artifacts.inspect()
			expect(() => artifacts.verify()).not.toThrow()
			scratch.write('adapter/index.ts', 'export const changed = true\n')
			expect((await new StudyArtifactLoader(options).inspect()).instrument).not.toBe(
				identity.instrument,
			)
			const refusal: unknown = await Promise.resolve()
				.then(() => artifacts.verify())
				.catch((error: unknown) => error)
			expect(refusal).toBeInstanceOf(ArtifactError)
			expect(refusal).toMatchObject({ code: 'ARTIFACT', message: 'Artifact inventory drifted' })
		} finally {
			scratch.destroy()
		}
	})

	describe.each(STUDY_ARTIFACT_DRIFT_POINTS)('drift $point', (point) => {
		it.each(STUDY_ARTIFACT_DRIFTS)(
			'refuses $kind drift at the step that verifies it next',
			(drift) => {
				const scratch = createScratch()
				try {
					const opening = driveStudyArtifactOpen(writeStudyArtifactOpen(scratch), point, drift)
					const instrument = drift.kind === 'instrument entry'
					const refusal = instrument
						? { type: 'StudyError', code: 'FAULT', message: 'Study instrument bytes drifted' }
						: { type: 'ArtifactError', code: 'ARTIFACT', message: 'Artifact inventory drifted' }
					const step = instrument ? point.entry : point.forest
					expect({
						phase: opening.phase,
						error: opening.error,
						evaluated: opening.evaluated,
					}).toEqual(
						drift.kind === 'intent manifest member'
							? {
									phase: undefined,
									error: undefined,
									evaluated: ['adapter', 'agent', 'provider', 'subject'],
								}
							: { phase: step.phase, error: refusal, evaluated: step.evaluated },
					)
				} finally {
					scratch.destroy()
				}
			},
			30000,
		)
	})
})
