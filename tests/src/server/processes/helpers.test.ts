import { join } from 'node:path'
import { retainStudyFixture } from '../../../setupServer.js'
import { readStudyKeyedHistories } from '../../../../src/server/processes/helpers.js'
import {
	buildStudyProfile,
	buildStudyScenario,
	buildStudyDaemonProvider,
	buildStudySettingsProfile,
	STUDY_PROFILE_SETTINGS,
} from '../../../setupStudy.js'
import {
	ARTIFACT_CLOSURE_FILES,
	buildArtifactClosureOptions,
	createStudyScratch,
	buildOllamaDeclaration,
	buildOllamaStep,
	createStudyPeer,
	readStudyOrphan,
	releaseStudyPid,
	writeStudyOrphan,
	retainStudyExchangeFixture,
} from '../../../setupServer.js'
import { parseStudyProfile } from '../../../../src/core/parsers.js'
import { ArtifactLoader } from '../../../../src/server/artifacts/ArtifactLoader.js'
import { readStudyResult, readStudyExchanges } from '../../../../src/server/stores/helpers.js'
import { describe, expect, it } from 'vitest'
import { requireValue, waitForEvent } from '@orkestrel/test'
import { createScratch, isRunning } from '@orkestrel/test/server'
import { fork } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { parse, resolve } from 'node:path'
import { STUDY_DRAIN_DURATION } from '../../../../src/server/processes/constants.js'
import { isStudyExchangeDeclaration } from '../../../../src/server/stores/validators.js'
import {
	buildStudyExchangeDeclaration,
	computeStudyConfigurationDigest,
	validateStudyCaptureDeclaration,
	collectStudyAncestors,
	collectStudyEntries,
	drainStudyChild,
	computeStudyBundleDigest,
	computeStudyInstrumentDigest,
	computeStudyProfileDigest,
	createStudyProcessFailure,
	terminateStudyChild,
	valueToWire,
	resolveStudyInstrument,
	readStudyVersion,
	readStudyPreparedDestination,
	validateStudyRuntime,
	readStudyReplayHistory,
	validateStudyReplayHistory,
	validateStudyReplaySelection,
} from '../../../../src/server/processes/helpers.js'

describe('process helpers', () => {
	it('binds the triage name and digest into configuration without an owned daemon', () => {
		const profile = buildStudyProfile()
		const { daemon: _daemon, ...base } = buildStudyDaemonProvider()
		const provider = { ...base, triage: 'decision' }
		const pinned = {
			...profile,
			provider: { ...provider, digest: { ...provider.digest, triage: 'c'.repeat(64) } },
		}
		const digest = computeStudyConfigurationDigest(pinned)
		expect(
			computeStudyConfigurationDigest({
				...pinned,
				provider: { ...pinned.provider, triage: 'other' },
			}),
		).not.toBe(digest)
		expect(
			computeStudyConfigurationDigest({
				...pinned,
				provider: {
					...pinned.provider,
					digest: { ...pinned.provider.digest, triage: 'd'.repeat(64) },
				},
			}),
		).not.toBe(digest)
	})
	it('rechecks a sealed replay ancestor against its selected file, identity, prefix, and goal horizon', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyExchangeFixture(resolve(scratch.path, 'result'))
			await fixture.store.seal()
			const result = await readStudyResult(fixture.directory)
			if (result.status !== 'sealed') throw new Error('Missing sealed source')
			const trial = requireValue(result.manifest.schedule[0])
			const history = await readStudyExchanges(result, trial.id)
			const profile = parseStudyProfile({
				...buildStudyProfile(),
				provider: { ...buildStudyDaemonProvider(), daemon: undefined },
				record: history.declaration.record,
				settings: {
					metadata: history.declaration.metadata,
					procedure: history.declaration.procedure,
				},
			})
			expect(profile.settings).not.toHaveProperty('version')
			const selection = {
				result: fixture.directory,
				prefix: { [trial.id]: history.completion.count },
				offline: true,
			}
			const ancestor = {
				result: result.manifest.id,
				seal: result.seal.id,
				identity: result.manifest.identity,
				file: history.file,
				prefix: history.completion.count,
			}
			const declaration = { ...history.declaration, ancestor }
			expect(await readStudyReplayHistory(selection, profile, trial, declaration)).toEqual(history)
			const prefix = history.exchanges.findIndex(({ attempt }) => attempt.stage === 'postflight')
			expect(
				await readStudyReplayHistory(
					{ ...selection, offline: false, prefix: { [trial.id]: prefix } },
					profile,
					trial,
					{
						...declaration,
						goals: [...declaration.goals, 'later'],
						ancestor: { ...ancestor, prefix },
					},
				),
			).toEqual(history)
			await expect(
				readStudyReplayHistory(selection, profile, trial, history.declaration),
			).rejects.toThrow(/ancestor differs/)
			await expect(
				readStudyReplayHistory(selection, profile, trial, {
					...declaration,
					ancestor: { ...ancestor, prefix: 1 },
				}),
			).rejects.toThrow(/ancestor differs/)
			await expect(
				readStudyReplayHistory(selection, profile, trial, {
					...declaration,
					ancestor: { ...ancestor, file: { ...history.file, digest: 'f'.repeat(64) } },
				}),
			).rejects.toThrow(/ancestor differs/)
			await expect(
				readStudyReplayHistory(selection, profile, trial, {
					...declaration,
					ancestor: { ...ancestor, identity: { ...ancestor.identity, content: 'e'.repeat(64) } },
				}),
			).rejects.toThrow(/ancestor differs/)
			await expect(
				readStudyReplayHistory(selection, profile, trial, { ...declaration, goals: ['different'] }),
			).rejects.toThrow(/horizon/)
			await expect(
				readStudyReplayHistory(
					{ ...selection, offline: false, prefix: { [trial.id]: 1 } },
					profile,
					trial,
				),
			).rejects.toThrow(/after preflight/)
			await expect(
				readStudyReplayHistory(
					{ ...selection, offline: false, prefix: { [trial.id]: history.completion.count - 1 } },
					profile,
					trial,
				),
			).rejects.toThrow(/before postflight/)
		} finally {
			scratch.destroy()
		}
	}, 30000)
	it('checks a replay selection and each trial history from one verified source without reading it again', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyExchangeFixture(resolve(scratch.path, 'result'))
			await fixture.store.seal()
			const result = await readStudyResult(fixture.directory)
			if (result.status !== 'sealed') throw new Error('Missing sealed source')
			const trial = requireValue(result.manifest.schedule[0])
			const history = await readStudyExchanges(result, trial.id)
			const profile = parseStudyProfile({
				...buildStudyProfile(),
				provider: { ...buildStudyDaemonProvider(), daemon: undefined },
				record: history.declaration.record,
				settings: {
					metadata: history.declaration.metadata,
					procedure: history.declaration.procedure,
				},
			})
			const selection = {
				result: fixture.directory,
				prefix: { [trial.id]: history.completion.count },
				offline: true,
			}
			expect(validateStudyReplaySelection(selection, profile)).toBeUndefined()
			expect(() =>
				validateStudyReplaySelection({ ...selection, prefix: { [trial.id]: -1 } }, profile),
			).toThrow(/Invalid replay selection/)
			expect(() =>
				validateStudyReplaySelection(selection, { ...profile, settings: undefined }),
			).toThrow(/valid metadata settings/)
			expect(validateStudyReplayHistory(history, result, selection, profile)).toBeUndefined()
			expect(() =>
				validateStudyReplayHistory(history, result, { ...selection, prefix: {} }, profile),
			).toThrow(/does not cover/)
			expect(() =>
				validateStudyReplayHistory(history, result, selection, profile, history.declaration),
			).toThrow(/ancestor differs/)
			expect(() =>
				validateStudyReplayHistory(history, result, selection, {
					...profile,
					settings: { ...profile.settings, procedure: 'unrecorded' },
				}),
			).toThrow(/differs from recorded execution/)
		} finally {
			scratch.destroy()
		}
	}, 30000)
	it('composes open horizons once and validates the parent declaration against every held member', () => {
		const template = buildOllamaDeclaration()
		const provider = buildStudyDaemonProvider()
		const daemon = requireValue(provider.daemon)
		const profile = {
			...buildStudyProfile(),
			provider: {
				...provider,
				judge: 'judge',
				digest: { ...provider.digest, judge: 'b'.repeat(64) },
				daemon: {
					...daemon,
					models: [...daemon.models, { name: 'judge', digest: 'b'.repeat(64) }],
				},
			},
			record: template.record,
			settings: { metadata: { ...template.metadata } },
		}
		const scenario = buildStudyScenario()
		const trial = { id: 'r1-first-small', scenario: scenario.id, arm: 'small', repetition: 0 }
		const declaration = buildStudyExchangeDeclaration(profile, trial, scenario, false)
		expect(declaration).not.toHaveProperty('version')
		expect(declaration).toMatchObject({
			trial: trial.id,
			goals: ['write', 'read'],
			record: template.record,
			maintenance: [],
		})
		expect(declaration.procedure).toBeUndefined()
		expect(() =>
			validateStudyCaptureDeclaration(declaration, profile, trial, scenario),
		).not.toThrow()
		expect(buildStudyExchangeDeclaration(profile, trial, scenario, true).maintenance).toEqual(
			profile.provider.daemon?.models,
		)
		expect(() =>
			buildStudyExchangeDeclaration(profile, trial, { ...scenario, id: 'other' }, false),
		).toThrow(/scenario differs/)
		for (const changed of [
			{ ...declaration, trial: 'other' },
			{ ...declaration, goals: ['write'] },
			{ ...declaration, configuration: 'd'.repeat(64) },
			{ ...declaration, record: { ...declaration.record, calls: 1 } },
			{ ...declaration, metadata: { ...declaration.metadata, calls: 1 } },
			{ ...declaration, models: { model: { name: 'other', digest: 'a'.repeat(64) } } },
			{ ...declaration, procedure: [buildOllamaStep('capture', undefined, 'agent', 1, 'write')] },
			{ ...declaration, maintenance: [requireValue(profile.provider.daemon.models[0])] },
		]) {
			expect(isStudyExchangeDeclaration(changed)).toBe(true)
			expect(() => validateStudyCaptureDeclaration(changed, profile, trial, scenario)).toThrow(
				/differs/,
			)
		}
	})

	it('binds configuration to room settings and daemon environment and models apart from executable paths and ceilings', () => {
		const provider = buildStudyDaemonProvider()
		const daemon = requireValue(provider.daemon)
		const profile = { ...buildStudyProfile(), provider, settings: { capacity: 1 } }
		const digest = computeStudyConfigurationDigest(profile)
		expect(digest).toMatch(/^[a-f0-9]{64}$/)
		expect(
			computeStudyConfigurationDigest({
				...profile,
				record: { bytes: 1, calls: 1, duration: 1 },
				bounds: { ...profile.bounds, series: { ...profile.bounds.series, duration: 1 } },
				provider: { ...provider, daemon: { ...daemon, executable: 'different-location' } },
			}),
		).toBe(digest)
		expect(
			computeStudyConfigurationDigest({
				...profile,
				room: { ...profile.room, output: profile.room.output + 1 },
			}),
		).not.toBe(digest)
		expect(computeStudyConfigurationDigest({ ...profile, settings: { capacity: 2 } })).not.toBe(
			digest,
		)
		expect(
			computeStudyConfigurationDigest({
				...profile,
				provider: { ...provider, daemon: { ...daemon, environment: { OLLAMA_MODELS: '/other' } } },
			}),
		).not.toBe(digest)
	})

	it('keeps the reserved preparation destination and rejects path, allowance and recording substitutions', () => {
		const scratch = createScratch()
		try {
			const destination = {
				path: resolve(scratch.path, 'exchanges.jsonl'),
				declaration: buildOllamaDeclaration(),
			}
			expect(readStudyPreparedDestination(destination, { ...destination })).toEqual(destination)
			expect(readStudyPreparedDestination(undefined, undefined)).toBeUndefined()
			expect(() =>
				readStudyPreparedDestination(destination, {
					...destination,
					path: resolve(scratch.path, 'other', 'exchanges.jsonl'),
				}),
			).toThrow(/changed its reserved destination/)
			expect(() =>
				readStudyPreparedDestination(destination, {
					...destination,
					declaration: {
						...destination.declaration,
						record: { bytes: 8192, calls: 256, duration: 15000 },
					},
				}),
			).toThrow(/changed its reserved destination/)
			expect(() => readStudyPreparedDestination(undefined, destination)).toThrow(
				/changed its reserved destination/,
			)
			expect(() => readStudyPreparedDestination(destination, undefined)).toThrow(
				/changed its reserved destination/,
			)
		} finally {
			scratch.destroy()
		}
	})
	it('reads the owning runtime version and refuses empty missing or non-string versions', () => {
		const scratch = createScratch()
		try {
			const entry = scratch.write('runtime/dist/bin/main.js', 'export {}')
			scratch.write('package.json', JSON.stringify({ name: 'consumer', version: '9.8.7' }))
			scratch.write(
				'runtime/package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '0.0.0-runtime' }),
			)
			expect(readStudyVersion(entry)).toBe('0.0.0-runtime')
			for (const version of ['', undefined, 42]) {
				scratch.write('runtime/package.json', JSON.stringify({ name: '@orkestrel/study', version }))
				expect(() => readStudyVersion(entry)).toThrow(
					expect.objectContaining({
						code: 'CONFIG',
						message: 'Study runtime package declares no version',
					}),
				)
			}
			scratch.write(
				'runtime/package.json',
				JSON.stringify({ name: 'another-runtime', version: '1.0.0' }),
			)
			expect(() => readStudyVersion(entry)).toThrow(expect.objectContaining({ code: 'CONFIG' }))
		} finally {
			scratch.destroy()
		}
	})
	it('pins the actual runtime package and refuses omitted installed dependencies', () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'runtime-roots-')
		try {
			scratch.write(
				'package.json',
				JSON.stringify({
					name: '@orkestrel/study',
					type: 'module',
					version: '1.0.0',
					dependencies: { '@orkestrel/contract': '*' },
				}),
			)
			const entry = scratch.write('dist/bin/main.js', 'export {}')
			expect(resolveStudyInstrument(entry)).toBe(scratch.path)
			expect(() => validateStudyRuntime(scratch.path, [scratch.path])).toThrow(
				'omit a runtime dependency',
			)
			validateStudyRuntime(scratch.path, [
				scratch.path,
				realpathSync(resolve('node_modules/@orkestrel/contract')),
			])
			scratch.write(
				'package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', dependencies: [] }),
			)
			expect(() => validateStudyRuntime(scratch.path, [scratch.path])).toThrow(
				'dependency declarations are invalid',
			)
		} finally {
			scratch.destroy()
		}
	})
	it('refuses an omitted runtime dependency with CONFIG whatever its own dependencies hold', () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'runtime-omitted-')
		try {
			scratch.write(
				'package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', dependencies: { x: '*' } }),
			)
			const x = join(scratch.path, 'node_modules', 'x')
			for (const [dependency, write] of [
				['absent', undefined],
				['broken', '{'],
			] as const) {
				scratch.write(
					'node_modules/x/package.json',
					JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { [dependency]: '*' } }),
				)
				for (const content of write === undefined ? [] : [write])
					scratch.write(`node_modules/${dependency}/package.json`, content)
				expect(() => validateStudyRuntime(scratch.path, [scratch.path])).toThrow(
					expect.objectContaining({
						code: 'CONFIG',
						message: `Profile roots omit a runtime dependency: ${realpathSync(x)}`,
					}),
				)
			}
		} finally {
			scratch.destroy()
		}
	})

	it('auto-admits transitive node_modules/@orkestrel/* dependencies inside trusted roots while refusing external, spoofed, and non-@orkestrel omissions', () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'runtime-nested-orkestrel-')
		try {
			const appRoot = scratch.ensure('app')
			const instrument = join(appRoot, 'node_modules', '@orkestrel', 'study')
			const external = scratch.ensure('outside')
			scratch.write(
				'app/package.json',
				JSON.stringify({
					name: 'app',
					version: '1.0.0',
					type: 'module',
					dependencies: { '@orkestrel/study': '*' },
				}),
			)
			scratch.write(
				'app/node_modules/@orkestrel/study/package.json',
				JSON.stringify({
					name: '@orkestrel/study',
					version: '1.0.0',
					type: 'module',
					dependencies: { '@orkestrel/console': '*', '@orkestrel/ollama': '*' },
				}),
			)
			scratch.write(
				'app/node_modules/@orkestrel/console/package.json',
				JSON.stringify({ name: '@orkestrel/console', version: '1.0.0', type: 'module' }),
			)
			scratch.write(
				'app/node_modules/@orkestrel/ollama/package.json',
				JSON.stringify({
					name: '@orkestrel/ollama',
					version: '1.0.0',
					type: 'module',
					dependencies: { '@orkestrel/agent': '*' },
				}),
			)
			scratch.write(
				'app/node_modules/@orkestrel/ollama/node_modules/@orkestrel/agent/package.json',
				JSON.stringify({ name: '@orkestrel/agent', version: '1.0.0', type: 'module' }),
			)
			validateStudyRuntime(instrument, [appRoot, instrument])

			// External symlink inside node_modules/@orkestrel/* resolving outside trusted roots must still refuse.
			scratch.write(
				'outside/package.json',
				JSON.stringify({ name: '@orkestrel/ext', version: '1.0.0', type: 'module' }),
			)
			scratch.link('app/node_modules/@orkestrel/ext', external)
			scratch.write(
				'app/node_modules/@orkestrel/console/package.json',
				JSON.stringify({
					name: '@orkestrel/console',
					version: '1.0.0',
					type: 'module',
					dependencies: { '@orkestrel/ext': '*' },
				}),
			)
			expect(() => validateStudyRuntime(instrument, [appRoot, instrument])).toThrow(
				expect.objectContaining({
					code: 'CONFIG',
					message: `Profile roots omit a runtime dependency: ${realpathSync(external)}`,
				}),
			)

			// Indirect non-@orkestrel dependency of an auto-admitted @orkestrel package must still refuse unless listed.
			scratch.write(
				'app/node_modules/plain/package.json',
				JSON.stringify({ name: 'plain', version: '1.0.0', type: 'module' }),
			)
			scratch.write(
				'app/node_modules/@orkestrel/console/package.json',
				JSON.stringify({
					name: '@orkestrel/console',
					version: '1.0.0',
					type: 'module',
					dependencies: { plain: '*' },
				}),
			)
			expect(() => validateStudyRuntime(instrument, [appRoot, instrument])).toThrow(
				'omit a runtime dependency',
			)

			// Spoofed @orkestrel folder whose manifest name mismatches the declared dependency refuses.
			scratch.write(
				'app/node_modules/@orkestrel/console/package.json',
				JSON.stringify({ name: 'not-orkestrel', version: '1.0.0', type: 'module' }),
			)
			expect(() => validateStudyRuntime(instrument, [appRoot, instrument])).toThrow(
				'omit a runtime dependency',
			)
		} finally {
			scratch.destroy()
		}
	})
	it('binds canonical authored profile settings across the JSON boundary', () => {
		const profile = buildStudyProfile()
		expect(computeStudyProfileDigest(profile)).toMatch(/^[a-f0-9]{64}$/)
		expect(
			computeStudyProfileDigest({ ...profile, room: { ...profile.room, output: 33 } }),
		).not.toBe(computeStudyProfileDigest(profile))
		expect(valueToWire({ optional: undefined, value: 1 })).toEqual({ value: 1 })
		expect(createStudyProcessFailure('lost')).toEqual({
			cause: 'infrastructure',
			message: 'lost',
			role: undefined,
		})
	})
	it('binds driver settings into the profile digest and keeps absent settings off the wire', () => {
		const base = buildStudyProfile()
		const omitted = { ...base }
		Reflect.deleteProperty(omitted, 'settings')
		expect(JSON.stringify(valueToWire(base))).not.toContain('settings')
		expect(JSON.stringify(valueToWire(omitted))).toBe(JSON.stringify(valueToWire(base)))
		expect(computeStudyProfileDigest(omitted)).toBe(computeStudyProfileDigest(base))
		const digests = [base, ...STUDY_PROFILE_SETTINGS.map(buildStudySettingsProfile)].map(
			computeStudyProfileDigest,
		)
		expect(new Set(digests).size).toBe(digests.length)
		const gauge = buildStudySettingsProfile({ gauge: { scale: 1.25 } })
		const changed = buildStudySettingsProfile({ gauge: { scale: 1.5 } })
		expect(computeStudyProfileDigest(changed)).not.toBe(computeStudyProfileDigest(gauge))
	})
	it('binds the selected agent into the profile digest and absent roles to nothing', () => {
		const base = buildStudyProfile()
		expect(computeStudyProfileDigest({ ...base, agent: 'agent-v2' })).not.toBe(
			computeStudyProfileDigest(base),
		)
		const pinned = { entry: 'dist/index.js', url: 'http://127.0.0.1:11435', model: 'subject' }
		const declared = {
			...base,
			provider: {
				...pinned,
				judge: 'judge',
				digest: { model: 'a'.repeat(64), judge: 'b'.repeat(64) },
			},
		}
		const undeclared = {
			...base,
			provider: {
				...pinned,
				judge: undefined,
				digest: { model: 'a'.repeat(64), judge: undefined },
			},
		}
		const omitted = {
			...base,
			provider: { ...undeclared.provider, digest: { ...undeclared.provider.digest } },
		}
		Reflect.deleteProperty(omitted.provider, 'judge')
		Reflect.deleteProperty(omitted.provider.digest, 'judge')
		expect(JSON.stringify(valueToWire(undeclared))).not.toContain('judge')
		expect(computeStudyProfileDigest(omitted)).toBe(computeStudyProfileDigest(undeclared))
		expect(computeStudyProfileDigest(undeclared)).not.toBe(computeStudyProfileDigest(declared))
	})
	it('collects each selected entry once while the profile keeps every declared role', () => {
		const base = buildStudyProfile()
		const provider = {
			entry: 'provider-v1',
			url: 'http://127.0.0.1:11435',
			model: 'subject',
			judge: undefined,
			digest: { model: 'a'.repeat(64), judge: undefined },
		}
		expect(collectStudyEntries(base)).toEqual(['agent-v1', 'subject-v1'])
		const shared = { ...base, agent: base.subject }
		expect(shared.agent).toBe(shared.subject)
		expect(collectStudyEntries(shared)).toEqual(['subject-v1'])
		expect(collectStudyEntries({ ...base, provider })).toEqual([
			'agent-v1',
			'subject-v1',
			'provider-v1',
		])
		expect(
			collectStudyEntries({ ...shared, provider: { ...provider, entry: base.subject } }),
		).toEqual(['subject-v1'])
	})
	it('binds the runtime entry to the adapter inventory by content, not location', () => {
		const one = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		const two = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const entry = 'a'.repeat(64)
			const first = new ArtifactLoader(buildArtifactClosureOptions(one)).inspect()
			const second = new ArtifactLoader(buildArtifactClosureOptions(two)).inspect()
			expect(second.digest).not.toBe(first.digest)
			expect(computeStudyInstrumentDigest(entry, second)).toBe(
				computeStudyInstrumentDigest(entry, first),
			)
			expect(computeStudyInstrumentDigest('b'.repeat(64), first)).not.toBe(
				computeStudyInstrumentDigest(entry, first),
			)
			two.write('subject/dist/index.js', `${requireValue(two.read('subject/dist/index.js'))}\n`)
			expect(
				computeStudyInstrumentDigest(
					entry,
					new ArtifactLoader(buildArtifactClosureOptions(two)).inspect(),
				),
			).not.toBe(computeStudyInstrumentDigest(entry, first))
		} finally {
			one.destroy()
			two.destroy()
		}
	})
	it('binds a role bundle by content without any Study package or the adapter source', () => {
		const one = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		const two = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const entry = join(one.path, 'subject', 'dist', 'index.js')
			const first = new ArtifactLoader(buildArtifactClosureOptions(one)).inspect()
			two.write(
				'runtime/package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '9.9.9', type: 'module' }),
			)
			two.write('runtime/dist/bin/main.js', 'export const runtime = true\n')
			two.write(
				'subject/studies/adapter/index.ts',
				`${requireValue(two.read('subject/studies/adapter/index.ts'))}\n`,
			)
			const options = buildArtifactClosureOptions(two)
			const runtime = join(two.path, 'runtime')
			const second = new ArtifactLoader({
				...options,
				roots: [...options.roots, runtime],
				instrument: runtime,
			}).inspect()
			const other = join(two.path, 'subject', 'dist', 'index.js')
			expect(computeStudyBundleDigest(second, other)).toBe(computeStudyBundleDigest(first, entry))
			expect(
				computeStudyBundleDigest(
					first,
					join(one.path, 'subject', 'node_modules', 'provider', 'dist', 'index.js'),
				),
			).not.toBe(computeStudyBundleDigest(first, entry))
			two.write('subject/dist/index.js', `${requireValue(two.read('subject/dist/index.js'))}\n`)
			expect(
				computeStudyBundleDigest(
					new ArtifactLoader({
						...options,
						roots: [...options.roots, runtime],
						instrument: runtime,
					}).inspect(),
					other,
				),
			).not.toBe(computeStudyBundleDigest(first, entry))
			const main = join(runtime, 'dist', 'bin', 'main.js')
			const alone = new ArtifactLoader({ entries: [main], roots: [runtime] }).inspect()
			expect(() => computeStudyBundleDigest(alone, other)).toThrow(
				'Study bundle admits no package besides the Study runtime',
			)
			const own = computeStudyBundleDigest(alone, main)
			two.write('runtime/dist/bin/main.js', 'export const runtime = false\n')
			expect(
				computeStudyBundleDigest(
					new ArtifactLoader({ entries: [main], roots: [runtime] }).inspect(),
					main,
				),
			).not.toBe(own)
		} finally {
			one.destroy()
			two.destroy()
		}
	})
	it('leaves the host daemon executable out of the authored profile digest', () => {
		const provider = buildStudyDaemonProvider()
		const daemon = requireValue(provider.daemon)
		const profile = { ...buildStudyProfile(), provider }
		expect(
			computeStudyProfileDigest({
				...profile,
				provider: { ...provider, daemon: { ...daemon, executable: '/srv/other/ollama' } },
			}),
		).toBe(computeStudyProfileDigest(profile))
		expect(
			computeStudyProfileDigest({
				...profile,
				provider: { ...provider, daemon: { ...daemon, environment: { OLLAMA_MODELS: '/other' } } },
			}),
		).not.toBe(computeStudyProfileDigest(profile))
	})
	it('terminates a live recorded child and treats an exited child as already released', async () => {
		const scratch = createScratch()
		try {
			const peer = createStudyPeer(scratch, `process.on('message', () => {})`)
			const pid = requireValue(peer.child.pid)
			expect(isRunning(pid)).toBe(true)
			terminateStudyChild(peer.child)
			await peer.close()
			expect(isRunning(pid)).toBe(false)
			expect(() => terminateStudyChild(peer.child)).not.toThrow()
		} finally {
			scratch.destroy()
		}
	})
	it('closes a drained child after native exit while its detached leaf holds inherited output', async () => {
		const scratch = createScratch()
		try {
			const child = fork(writeStudyOrphan(scratch, 20000), [], {
				execArgv: [],
				silent: true,
				windowsHide: true,
			})
			drainStudyChild(child)
			const closed = waitForEvent(
				(listener: () => void) => {
					child.once('close', listener)
					return () => {
						child.off('close', listener)
					}
				},
				'drained orphan root close',
				{ budget: STUDY_DRAIN_DURATION + 4000 },
			)
			child.send({ start: true })
			await closed
			const receipt = requireValue(readStudyOrphan(scratch))
			expect(isRunning(receipt.root)).toBe(false)
			expect(isRunning(receipt.leaf)).toBe(true)
		} finally {
			await releaseStudyPid(readStudyOrphan(scratch)?.leaf)
			scratch.destroy()
		}
	}, 15000)
})

describe('collectStudyAncestors', () => {
	it('lists a directory and every parent up to the filesystem root, nearest first', () => {
		const start = resolve('tmp', 'units', 'ancestors')
		const ancestors = collectStudyAncestors(start)
		expect(ancestors[0]).toBe(start)
		expect(ancestors.at(-1)).toBe(parse(start).root)
		expect(ancestors).toContain(resolve('tmp'))
		expect(ancestors.indexOf(resolve('tmp', 'units'))).toBe(1)
		expect(new Set(ancestors).size).toBe(ancestors.length)
		expect(collectStudyAncestors(parse(start).root)).toEqual([parse(start).root])
	})
})

describe('readStudyKeyedHistories', () => {
	it('refuses an invalid selection, an unsealed or unrecorded source, no provider, and other models', async () => {
		const scratch = createScratch()
		try {
			const profile = buildStudyProfile()
			const retained = await retainStudyExchangeFixture(
				join(scratch.path, 'recorded'),
				'complete',
				true,
				true,
				true,
			)
			const selection = { result: retained.directory, roles: ['judge'], offline: false } as const
			await expect(
				Reflect.apply(readStudyKeyedHistories, undefined, [
					{ ...selection, roles: ['tool'] },
					profile,
				]),
			).rejects.toMatchObject({ code: 'CONFIG', message: 'Invalid keyed selection' })
			await expect(readStudyKeyedHistories(selection, profile)).rejects.toMatchObject({
				code: 'CUSTODY',
				message: 'Keyed replay requires a sealed result',
			})
			await retained.store.seal()
			await expect(
				readStudyKeyedHistories(selection, { ...profile, provider: undefined }),
			).rejects.toMatchObject({ code: 'CONFIG', message: 'Keyed replay requires a provider' })
			await expect(
				readStudyKeyedHistories(selection, {
					...profile,
					provider: {
						entry: 'entry',
						url: 'http://127.0.0.1:1',
						model: 'other',
						judge: undefined,
						digest: { model: 'c'.repeat(64), judge: undefined },
					},
				}),
			).rejects.toMatchObject({
				code: 'CONFIG',
				message: 'Keyed replay source declares other models',
			})
			const unrecorded = await retainStudyFixture(join(scratch.path, 'plain'))
			await expect(
				readStudyKeyedHistories({ ...selection, result: unrecorded.directory }, profile),
			).rejects.toMatchObject({ code: 'CONFIG', message: 'Keyed replay source holds no recording' })
		} finally {
			scratch.destroy()
		}
	}, 20000)
})
