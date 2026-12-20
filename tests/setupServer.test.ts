import type { StudyObservation } from '../src/core/types.js'
import type { DistributionStage } from './setupDistribution.js'
import { createRecorder, requireValue, waitForCondition, waitForEvent } from '@orkestrel/test'
import { BudgetError, isBudgetError } from '@orkestrel/budget'
import { createScratch, isRunning } from '@orkestrel/test/server'
import { execFileSync, fork, spawnSync } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isArray, isRecord, parseJSON } from '@orkestrel/contract'
import { createMCPClient, HTTPClientTransport } from '@orkestrel/mcp'
import { StudyChannel } from '../src/server/processes/StudyChannel.js'
import { isArtifactError } from '../src/server/artifacts/errors.js'
import { isStudyAllowance } from '../src/core/validators.js'
import { parseStudyProfile } from '../src/core/parsers.js'
import { STUDY_LAUNCH_BYTES } from '../src/server/launchers/constants.js'
import {
	buildStudyDaemonRefusals,
	buildStudyRubric,
	createOllamaReply,
	OllamaReplyQueue,
	STUDY_OLLAMA_FIXTURE,
} from './setupStudy.js'
import { createOllamaFixture } from '@orkestrel/ollama/server'
import { StudyInstall } from '../src/server/launchers/StudyInstall.js'
import {
	STUDY_BURST_ARGUMENTS,
	STUDY_CHECK_FINGERPRINT,
	STUDY_HOSTILE_REFERENCES,
	STUDY_LAUNCHER_PID,
	STUDY_TASK_INSTRUMENT,
	buildStudyEvidenceRow,
	buildStudyDaemonSessionOptions,
	createStudyDaemonExecutable,
	createStudyDaemonFixture,
	buildStudySparseEvidence,
	admitStudyLibrary,
	answerStudyMCP,
	collectStudyRoots,
	createMCPFixture,
	createForeignBudgetError,
	createBudgetLookalike,
	createMCPProxy,
	createOllamaContext,
	createOllamaExchange,
	OllamaExchangeRecorder,
	buildOllamaStep,
	buildOllamaDeclaration,
	buildOpenStudyExchangeRows,
	createOpenOllamaRecordingFixture,
	buildOllamaRoleBodies,
	createOllamaRecordingFixture,
	resolveStudyEntry,
	resolveStudyPackage,
	sumStudyCalls,
	blankStudySource,
	extractStudyLiterals,
	extractStudyNameWords,
	extractStudyParameters,
	readStudyNameSources,
	scanStudyParticiples,
	STUDY_PARTICIPLES_ALLOWED,
	buildCustodyAssessment,
	buildCustodyLabels,
	buildCustodyPacketLabels,
	buildStudyCheckReply,
	buildStudyCLI,
	buildStudyLibrary,
	buildStudySessionOptions,
	buildStudyRecordedSessionOptions,
	createStudyWorker,
	buildStudyExchangeRows,
	buildStudyExchangeHistory,
	buildReversedStudyHistory,
	mutateStudyExchangeRows,
	retainStudyExchangeFixture,
	writeStudyRecordingConsumer,
	writeStudyPreparationPeer,
	buildStudyTaskOptions,
	createArtifactWorker,
	ARTIFACT_CLOSURE_FILES,
	buildArtifactClosureOptions,
	createStudyPeer,
	readStudyCheck,
	readStudyCommands,
	readStudyOrphan,
	readStudyPid,
	releaseStudyPid,
	measureStudyLabeledWrite,
	retainStudyFixture,
	retainStudyLabeledFixture,
	retainStudyWideFixture,
	buildStudyObservedResult,
	changeStudyPublishedResult,
	resealStudyFixture,
	spawnStudyScript,
	writeStudyAgent,
	writeStudyTaskAdapter,
	writeStudyBurstEntry,
	writeStudyCheckEntry,
	createStudyConsumer,
	nestStudyConsumer,
	createStudyReplayFixture,
	createStudyContinuationFixture,
	buildStudyContinuationRefusals,
	retainStudyContinuationSource,
	createStudyScratch,
	writeStudyConsumer,
	writeStudyLauncherEntry,
	writeStudyOrphan,
	writeStudySelectionConsumer,
	readStudySelectionOpens,
	buildStudySelectionRefusals,
	STUDY_SELECTION_GOALS,
	STUDY_SELECTION_LOG,
	STUDY_SELECTION_RUBRIC,
	STUDY_HISTORY_EXTRAS,
	STUDY_HISTORY_RUNS,
	STUDY_OLLAMA_CHAT_BODY,
	STUDY_PROGRESS_SCALE,
	buildStudyCostFixture,
	buildStudySpreadFixture,
	writeStudyHistoryFixture,
	createStudyClosureFixture,
	buildStudyTaskRequest,
	createStudyAccountingPeer,
	writeStudyMarkerAdapter,
	buildStudyBundleFixture,
	createStudyTaskFixture,
	writeStudyInterruptor,
	buildStudyWireRow,
	buildStudyHistoryManifest,
	buildStudyHistoryAttempt,
	buildStudyAdjudication,
	readStudyAdjudication,
	buildStudyReportResult,
	readStudySealDigests,
	createStudyAttemptGrade,
	createStudyRowGrade,
	writeStudyInstallConsumer,
	writeStudyInstallProfile,
	writeStudyInstallDependency,
	collectStudyInstallFiles,
	createStudyInstallFixture,
	writeStudyRefusalConsumer,
	writeStudyReplyEntry,
	StudyInstallRecorder,
	buildOllamaTransportOptions,
	buildOllamaStrictRoles,
	createOllamaDiskFixture,
	createOllamaTransportFixture,
	createOllamaTransportProvider,
	writeStudyMCP,
	readStudyDistributionCore,
	readStudyDistributionVersion,
	checkStudyDistributionControl,
	readStudyDistributionAgentIsolation,
	readStudyDistributionErrors,
	createUnreadableArtifactDestination,
	createStudyChannelHandler,
	createStudyChannelOptions,
	DerivedArtifactError,
	buildStudyProgressRows,
	buildStudyProgressManifest,
	writeStudyProgressResult,
	retainStudyPaddedResult,
	writeStudyProgressFixture,
	extractStudyDeclaredNames,
	partitionStudyLabel,
	createStudyLabelFixture,
	buildStudyLabelMap,
	buildStudyLabelAnswers,
	buildStudyKeyedHistory,
	restoreStudyEnvironment,
	applyStudyCustodyMutation,
	prepareOpenAdmissionScenario,
	mutateStrictRoleAxis,
	mutateDispatchAxis,
	StudyCustodyMatrixContext,
	buildStudyCustodyMatrixContext,
	arrangeStudyCustodyContext,
	actStudyCustodyContext,
	assertStudyCustodyContext,
	destroyStudyCustodyContext,
	observeCustodyLifecycleCase,
	observeCustodyLifecycleCases,
	buildCustodyLifecycleScenarios,
	StudyRequestMatrixContext,
	buildStudyRequestMatrixContext,
	arrangeStudyRequestContext,
	actStudyRequestContext,
	assertStudyRequestContext,
	observeRequestSettlementCase,
	observeRequestSettlementCases,
	buildRequestSettlementScenarios,
	observeKeyedReplayCase,
	observeKeyedReplayCases,
	GatedAdmitMeter,
	TLA_CASES,
	TLA_DIRECTORY,
	writeStudyGatedWorkerConsumer,
} from './setupServer.js'
import { readStudyResult, readStudyExchanges } from '../src/server/stores/helpers.js'
import { validateStudyCaptureDeclaration, valueToWire } from '../src/server/processes/helpers.js'

describe('study recorded opening and continuation fixtures', () => {
	it('builds a profile-matched recorded opening and owns a direct worker through cleanup', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const entry = await buildStudyCLI(scratch)
			const options = buildStudyRecordedSessionOptions(scratch, entry, new AbortController().signal)
			const destination = requireValue(options.exchanges?.[options.trial.id])
			expect(() =>
				validateStudyCaptureDeclaration(destination.declaration, options.profile, options.trial),
			).not.toThrow()
			expect(destination.path).toBe(join(scratch.path, 'exchanges.jsonl'))
			const worker = createStudyWorker(entry)
			try {
				await expect(worker.channel.request('open', valueToWire({}))).rejects.toMatchObject({
					code: 'FAULT',
					message: 'Worker opening declaration is invalid or driver is unsupported',
				})
			} finally {
				await worker.close()
			}
			expect(isRunning(requireValue(worker.child.pid))).toBe(false)
		} finally {
			scratch.destroy()
		}
	}, 60000)

	it('owns a grown continuation fixture and retains independent ancestor admission controls', async () => {
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const subject = await buildStudyLibrary(
			library,
			resolve('src/server/ollama/StudyOllamaTransport.ts'),
		)
		const fixture = await createStudyContinuationFixture(subject)
		try {
			expect(fixture.history.declaration.goals).toEqual(['write'])
			expect(
				parseJSON(requireValue(fixture.scratch.read('studies/files/scenarios/first.json'))),
			).toMatchObject({ goals: [{ id: 'write' }, { id: 'recall' }] })
			const refusals = buildStudyContinuationRefusals(fixture)
			expect(refusals.map((row) => row.name)).toContain('content')
			expect(refusals.map((row) => row.name)).toContain('configuration')
			expect(
				refusals.every(
					(row) => row.original !== row.changed && fixture.scratch.read(row.path) === row.original,
				),
			).toBe(true)
			const declared = await readStudyResult(
				await retainStudyContinuationSource(fixture, 'declared', true, true),
			)
			if (declared.status !== 'sealed') throw new Error('Declared ancestor fixture did not seal')
			expect(
				(await readStudyExchanges(declared, fixture.history.declaration.trial)).declaration
					.procedure,
			).toHaveLength(1)
			expect(
				(
					await readStudyResult(
						await retainStudyContinuationSource(fixture, 'interrupted', true, false, false),
					)
				).status,
			).toBe('interrupted')
			expect(
				requireValue(
					(
						await readStudyResult(
							await retainStudyContinuationSource(fixture, 'unrecorded', false, false),
						)
					).manifest,
				).record,
			).toBeUndefined()
		} finally {
			await fixture.close()
			library.destroy()
		}
		expect(fixture.scratch.has('baseline')).toBe(false)
	}, 120000)

	it('nests fixture packages beneath the consumer root and rewrites every selected entry', () => {
		const scratch = createStudyConsumer()
		try {
			scratch.write(
				'runtime/package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', type: 'module' }),
			)
			const entry = scratch.write('runtime/dist/bin/main.js', 'export const runtime = true\n')
			const nested = nestStudyConsumer(scratch, entry)
			const profile = parseStudyProfile(
				parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
			)
			expect(profile.roots[0]).toBe(scratch.path)
			expect(profile.agent).toBe(join(scratch.path, 'node_modules/file-subject/dist/index.js'))
			expect(profile.subject).toBe(profile.agent)
			expect(nested).toBe(join(scratch.path, 'node_modules/@orkestrel/study/dist/bin/main.js'))
			expect(readFileSync(nested, 'utf8')).toBe('export const runtime = true\n')
		} finally {
			scratch.destroy()
		}
	})

	it('keeps two installed copies of one package name as distinct nested roots', () => {
		const scratch = createStudyConsumer()
		try {
			const profile = parseStudyProfile(
				parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
			)
			const copies = [
				'installed/node_modules/@orkestrel/shared',
				'installed/node_modules/@orkestrel/outer/node_modules/@orkestrel/shared',
			].map((path) => {
				scratch.write(
					`${path}/package.json`,
					JSON.stringify({ name: '@orkestrel/shared', version: '1.0.0', type: 'module' }),
				)
				scratch.write(`${path}/dist/index.js`, `export const path = ${JSON.stringify(path)}\n`)
				return join(scratch.path, path)
			})
			scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({ ...profile, roots: [...profile.roots, ...copies] }),
			)
			scratch.write(
				'runtime/package.json',
				JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', type: 'module' }),
			)
			nestStudyConsumer(scratch, scratch.write('runtime/dist/bin/main.js', 'export {}\n'))
			const nested = parseStudyProfile(
				parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
			)
			const inner = join(
				scratch.path,
				'node_modules/@orkestrel/outer/node_modules/@orkestrel/shared',
			)
			expect(nested.roots).toContain(join(scratch.path, 'node_modules/@orkestrel/shared'))
			expect(nested.roots).toContain(inner)
			expect(readFileSync(join(inner, 'dist/index.js'), 'utf8')).toContain('@orkestrel/outer')
		} finally {
			scratch.destroy()
		}
	})

	it('owns a sealed replay fixture and removes its resources on close', async () => {
		const fixture = await createStudyReplayFixture()
		try {
			expect(fixture.scratch.has('baseline/seal.json')).toBe(true)
			expect(fixture.history.declaration.trial).toBe(fixture.result.manifest.schedule[0]?.id)
			expect(fixture.server.requests.length).toBe(fixture.history.completion.count)
		} finally {
			await fixture.close()
		}
		expect(existsSync(fixture.scratch.path)).toBe(false)
	}, 120000)
})

describe('sealed exchange fixtures', () => {
	it('retains independent Unicode bytes, complete pairing and precise malformed controls', () => {
		const rows = buildStudyExchangeRows('selected-trial')
		expect(rows[0]).toMatchObject({ phase: 'declaration', trial: 'selected-trial' })
		expect(rows.at(-1)).toEqual({ phase: 'complete', count: 7 })
		const history = buildStudyExchangeHistory(true)
		expect(history.declaration.procedure?.[0]?.admission).toBe('capture')
		expect(history.exchanges.map((pair) => pair.attempt.ordinal)).toEqual([1, 2, 3, 4, 5, 6, 7])
		expect(buildReversedStudyHistory().exchanges[0]?.attempt).toMatchObject({
			ordinal: 1,
			stage: 'postflight',
			path: '/api/show',
		})
		expect(Buffer.from(mutateStudyExchangeRows(rows, 'complete')).toString().endsWith('\n')).toBe(
			true,
		)
		expect(Buffer.from(mutateStudyExchangeRows(rows, 'partial')).toString().endsWith('\n')).toBe(
			false,
		)
		expect(mutateStudyExchangeRows(rows, 'missing-response').length).toBeLessThan(
			mutateStudyExchangeRows(rows, 'complete').length,
		)
	})
	it('writes replay consumer declarations and complete per-trial custody fixture files', async () => {
		const scratch = createScratch()
		try {
			writeStudyRecordingConsumer(
				scratch,
				'http://127.0.0.1:1',
				join(scratch.path, 'library', 'dist', 'index.js'),
			)
			const profile = parseJSON(scratch.read('studies/files/profiles/local.json') ?? '')
			expect(profile).toMatchObject({
				record: { bytes: 32768, calls: 256, duration: 15000 },
				settings: { metadata: { calls: 8, bytes: 65536, duration: 5000 } },
			})
			expect(profile).not.toHaveProperty('settings.version')
			expect(scratch.read('studies/files/index.ts')).toContain('{ replay }')
			expect(scratch.read('studies/files/index.ts')).toContain('exchanges.declaration.goals')
			expect(writeStudyPreparationPeer(scratch)).toBe(join(scratch.path, 'preparation-peer.cjs'))
			const fixture = await retainStudyExchangeFixture(join(scratch.path, 'recorded'))
			expect(fixture.manifest.record).toEqual({ bytes: 16384, calls: 256, duration: 15000 })
			for (const trial of fixture.manifest.schedule)
				expect(scratch.has(`recorded/execution/trials/${trial.id}/exchanges.jsonl`)).toBe(true)
		} finally {
			scratch.destroy()
		}
	})
})

describe('study budget and closure fixtures', () => {
	it('constructs foreign branded budget readings and an unbranded control', () => {
		const context = { id: 'foreign-negative', max: -1, consumed: -0.5 }
		const error = createForeignBudgetError(context)
		expect(isBudgetError(error)).toBe(true)
		expect(error).not.toBeInstanceOf(BudgetError)
		expect(error.context).toEqual(context)
		expect(createForeignBudgetError().context).toEqual({ id: 'foreign', max: 1, consumed: 2 })
		const lookalike = createBudgetLookalike()
		expect(lookalike).toMatchObject({ name: 'BudgetError', code: 'exhaust' })
		expect(isBudgetError(lookalike)).toBe(false)
	})

	it('selects closure packages and separate source and exact Unicode asset fixtures', () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const options = buildArtifactClosureOptions(scratch)
			expect(options.roots).toEqual(
				['subject', 'subject/node_modules/same-name', 'subject/node_modules/provider'].map((path) =>
					join(scratch.path, path),
				),
			)
			expect(options.entries).toEqual(
				['subject/dist/index.js', 'subject/node_modules/provider/dist/index.js'].map((path) =>
					join(scratch.path, path),
				),
			)
			expect(options.source?.entry).toBe(join(scratch.path, 'subject/studies/adapter/index.ts'))
			for (const asset of options.assets ?? [])
				expect(scratch.read(asset)).toBe('\ufeffline\r\n\ud83d\ude00 ')
			expect(options.assets).toHaveLength(1)
		} finally {
			scratch.destroy()
		}
	})
})

describe('study server fixtures', () => {
	it('creates a missing nested parent before allocating a study scratch', () => {
		const root = createScratch()
		try {
			const parent = join(root.path, 'missing', 'units')
			expect(existsSync(parent)).toBe(false)
			const scratch = createStudyScratch(parent, 'study-parent-')
			try {
				expect(existsSync(parent)).toBe(true)
				expect(dirname(scratch.path)).toBe(realpathSync(parent))
				expect(basename(scratch.path)).toMatch(/^study-parent-/)
				scratch.write('receipt.txt', 'allocated')
				expect(readFileSync(join(scratch.path, 'receipt.txt'), 'utf8')).toBe('allocated')
			} finally {
				scratch.destroy()
			}
			expect(existsSync(parent)).toBe(true)
			expect(existsSync(scratch.path)).toBe(false)
		} finally {
			root.destroy()
		}
	})
	it('binds native fixture declarations to the selected entry and live cancellation', () => {
		const scratch = createScratch()
		try {
			const entry = scratch.write('worker.cjs', '')
			const controller = new AbortController()
			const options = buildStudySessionOptions(scratch, entry, controller.signal)
			expect(options.entry).toBe(entry)
			expect(options.root).toBe(scratch.path)
			expect(options.adapter).toBe(scratch.path)
			expect(options.directory).toBe(join(scratch.path, 'trials'))
			expect(scratch.has('trials')).toBe(true)
			expect(options.trial).toMatchObject({ scenario: 'first', arm: 'large', repetition: 0 })
			expect(isStudyAllowance(options.profile.bounds)).toBe(true)
			expect(options.signal).toBe(controller.signal)
			controller.abort('fixture cancellation')
			expect(options.signal.reason).toBe('fixture cancellation')
			const task = buildStudyTaskOptions(entry, 1200)
			expect(task).toEqual({ entry, root: resolve('.'), adapter: entry, roots: [], duration: 1200 })
			expect(buildStudyTaskOptions(entry).duration).toBe(5000)
		} finally {
			scratch.destroy()
		}
	})
	it('writes an installed agent package that records evaluation and reads a check identity', () => {
		const scratch = createScratch()
		try {
			const agent = writeStudyAgent(scratch, 'agent', 'agent-loaded')
			expect(agent.root).toBe(join(scratch.path, 'agent'))
			expect(agent.entry).toBe(join(scratch.path, 'agent', 'dist', 'index.js'))
			expect(agent.log).toBe(join(scratch.path, 'agent.log'))
			expect(scratch.has('agent.log')).toBe(false)
			expect(scratch.read('agent/dist/index.js')).toContain('agent-loaded')
			const digest = 'a'.repeat(64)
			const printed = JSON.stringify({ identity: { agent: digest }, fingerprint: digest })
			expect(readStudyCheck(printed)).toEqual({ agent: digest, fingerprint: digest })
			expect(() => readStudyCheck(JSON.stringify({ identity: {}, fingerprint: digest }))).toThrow(
				'Missing check identity',
			)
		} finally {
			scratch.destroy()
		}
	})
	it('creates an owned consumer holding the study declarations and removes it on destroy', () => {
		const scratch = createStudyConsumer()
		try {
			expect(scratch.path).toContain('runtime-consumer-')
			expect(scratch.has('studies/assessment/study.json')).toBe(true)
			expect(scratch.has('subject/dist/index.js')).toBe(true)
		} finally {
			scratch.destroy()
		}
		expect(scratch.has('studies/assessment/study.json')).toBe(false)
	})
	it('destroys the owned consumer before it rethrows a failed write', () => {
		const failure = new Error('Consumer write failed')
		const created = createRecorder<readonly [string]>()
		expect(() =>
			createStudyConsumer((scratch) => {
				created.handler(scratch.path)
				throw failure
			}),
		).toThrow(failure)
		expect(created.calls).toEqual([[expect.any(String)]])
		const [path] = created.calls[0] ?? []
		if (path === undefined) throw new Error('The writer never received the scratch')
		expect(existsSync(path)).toBe(false)
	})
	it('builds the native CLI and supplies a checkable consumer without importing its subject', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'setup-cli-')
		try {
			writeStudyConsumer(scratch)
			const entry = await buildStudyCLI(scratch)
			expect(entry).toBe(join(scratch.path, 'runtime', 'dist', 'bin', 'main.js'))
			expect(scratch.read('runtime/package.json')).toBe(
				JSON.stringify({ name: '@orkestrel/study', version: '0.0.0-runtime', type: 'module' }),
			)
			expect(scratch.has('runtime/dist/src/core/index.js')).toBe(true)
			expect(scratch.has('runtime/dist/src/server/index.js')).toBe(true)
			expect(scratch.read('runtime/dist/bin/main.js')?.startsWith('#!/usr/bin/env node')).toBe(true)
			const install = new StudyInstall({ root: scratch.path, entry })
			const checked = await install.execute(['check', 'assessment'])
			expect(checked.code).toBe(0)
			expect(() => JSON.parse(checked.stdout)).not.toThrow()
			const refused = await install.execute(['check', 'missing'])
			expect(refused.code).not.toBe(0)
		} finally {
			scratch.destroy()
		}
	}, 60000)
	it('builds the core library as a separate importable package with its own error class', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'setup-library-')
		try {
			const entry = await buildStudyLibrary(scratch)
			expect(entry).toBe(join(scratch.path, 'library', 'dist', 'index.js'))
			expect(scratch.read('library/package.json')).toContain('"type":"module"')
			const constructed = execFileSync(
				process.execPath,
				[
					'--input-type=module',
					'--eval',
					`import { StudyError } from ${JSON.stringify(pathToFileURL(entry).href)}; const error = new StudyError('CONFIG', 'Built refusal'); console.log(error.name + ':' + error.code + ':' + error.message)`,
				],
				{ encoding: 'utf8', timeout: 10000, windowsHide: true },
			)
			expect(constructed).toBe('StudyError:CONFIG:Built refusal\n')
			const consumer = createStudyScratch(resolve('tmp/units'), 'setup-admitted-')
			try {
				writeStudyConsumer(consumer)
				const before = parseJSON(consumer.read('studies/files/profiles/local.json') ?? '')
				if (!isRecord(before) || !isArray(before.roots)) throw new Error('Missing consumer profile')
				admitStudyLibrary(consumer, scratch)
				expect(parseJSON(consumer.read('studies/files/profiles/local.json') ?? '')).toEqual({
					...before,
					roots: [...before.roots, join(scratch.path, 'library')],
				})
			} finally {
				consumer.destroy()
			}
		} finally {
			scratch.destroy()
		}
	})
	it('creates an executable native artifact worker in its owned scratch directory', () => {
		const scratch = createScratch()
		try {
			const worker = createArtifactWorker(
				scratch,
				"assert.equal(typeof ArtifactLoader, 'function'); console.log('artifact-ready')",
			)
			expect(
				execFileSync(process.execPath, [worker], {
					encoding: 'utf8',
					timeout: 10000,
					windowsHide: true,
				}),
			).toBe('artifact-ready\n')
		} finally {
			scratch.destroy()
		}
	})
	it('forks a scripted peer over real IPC and releases it idempotently after a bounded exit', async () => {
		const scratch = createScratch()
		try {
			const peer = createStudyPeer(scratch, `process.on('message', (value) => process.send(value))`)
			const echoed = waitForEvent(
				(listener: (value: unknown) => void) => {
					peer.child.once('message', listener)
					return () => {
						peer.child.off('message', listener)
					}
				},
				'study peer echo',
				{ budget: 5000 },
			)
			peer.child.send({ ping: true })
			expect((await echoed)[0]).toEqual({ ping: true })
			await peer.close()
			await peer.close()
			expect(peer.child.exitCode !== null || peer.child.signalCode !== null).toBe(true)
			expect(peer.child.connected).toBe(false)
		} finally {
			scratch.destroy()
		}
	})
	it('leaves a live detached leaf after its root exits and cleans only the recorded leaf', async () => {
		const scratch = createScratch()
		try {
			const root = fork(writeStudyOrphan(scratch, 20000), [], {
				execArgv: [],
				silent: true,
				windowsHide: true,
			})
			const exited = waitForEvent(
				(listener: () => void) => {
					root.once('exit', listener)
					return () => {
						root.off('exit', listener)
					}
				},
				'orphan root exit',
				{ budget: 5000 },
			)
			root.send({ start: true })
			await exited
			await waitForCondition(
				'orphan receipt exists',
				() => readStudyOrphan(scratch) !== undefined,
				{
					budget: 3000,
					interval: 10,
				},
			)
			const receipt = requireValue(readStudyOrphan(scratch))
			expect(receipt.root).toBe(root.pid)
			expect(isRunning(receipt.root)).toBe(false)
			expect(isRunning(receipt.leaf)).toBe(true)
			await releaseStudyPid(receipt.leaf)
			expect(isRunning(receipt.leaf)).toBe(false)
		} finally {
			await releaseStudyPid(readStudyOrphan(scratch)?.leaf)
			scratch.destroy()
		}
	}, 15000)
	it('records the pid and command of a launcher entry and exits with the body outcome', () => {
		const scratch = createScratch()
		try {
			const entry = writeStudyLauncherEntry(scratch, 20000, "finish(7, 'answer')")
			expect(readStudyCommands(scratch)).toEqual([])
			const result = spawnSync(process.execPath, [entry, 'command', 'check', 'files'], {
				encoding: 'utf8',
				timeout: 10000,
				windowsHide: true,
			})
			expect(result.status).toBe(7)
			expect(result.stdout).toBe('answer')
			expect(readStudyPid(scratch, STUDY_LAUNCHER_PID)).toBe(result.pid)
			expect(readStudyCommands(scratch)).toEqual(['check files'])
		} finally {
			scratch.destroy()
		}
	})
	it('answers check with a valid reply at the requested duration and exits 0 for another command', () => {
		const scratch = createScratch()
		try {
			const entry = writeStudyCheckEntry(scratch, 86400000)
			const checked = spawnSync(process.execPath, [entry, 'command', 'check', 'files'], {
				encoding: 'utf8',
				timeout: 10000,
				windowsHide: true,
			})
			const reply: unknown = JSON.parse(checked.stdout)
			expect(checked.status).toBe(0)
			expect(
				isRecord(reply) && isStudyAllowance(reply.bounds) && reply.bounds.series.duration,
			).toBe(86400000)
			expect(isRecord(reply) && reply.fingerprint).toBe(STUDY_CHECK_FINGERPRINT)
			const executed = spawnSync(process.execPath, [entry, 'command', 'execute', 'files'], {
				encoding: 'utf8',
				timeout: 10000,
				windowsHide: true,
			})
			expect(executed.status).toBe(0)
			expect(executed.stdout).toBe('')
			expect(readStudyCommands(scratch)).toEqual(['check files', 'execute files'])
		} finally {
			scratch.destroy()
		}
	})
	it('writes an adapter that records its pid and answers a valid request with the fixture instrument', async () => {
		const scratch = createScratch()
		const child = fork(writeStudyTaskAdapter(scratch, 'valid'), [], {
			execArgv: [],
			silent: true,
			windowsHide: true,
		})
		try {
			const answered = waitForEvent(
				(listener: (value: unknown) => void) => {
					child.once('message', listener)
					return () => {
						child.off('message', listener)
					}
				},
				'task adapter answer',
				{ budget: 5000 },
			)
			child.send({ request: true })
			expect((await answered)[0]).toEqual({ instrument: STUDY_TASK_INSTRUMENT, value: true })
			expect(readStudyPid(scratch, 'task-pid.txt')).toBe(child.pid)
		} finally {
			child.kill()
			scratch.destroy()
		}
	})
	it('creates an exchange over a real ticket whose tally starts from the request bytes', async () => {
		const fixture = await createOllamaExchange(7)
		try {
			expect(fixture.exchange.bytes).toBe(7)
			expect(fixture.exchange.request.role).toBe('agent')
			expect(fixture.exchange.activity.context).toBe(fixture.goal.context)
			expect(fixture.exchange.ticket.signal.aborted).toBe(false)
		} finally {
			fixture.close()
		}
	})
	it('spawns a finite child that evaluates one program with piped output', async () => {
		const child = spawnStudyScript(
			"process.stdout.write('out'); process.stderr.write('err'); process.exit(3)",
		)
		const closed = waitForEvent(
			(listener: (code: number | null) => void) => {
				child.once('close', listener)
				return () => {
					child.off('close', listener)
				}
			},
			'script child close',
			{ budget: 10000 },
		)
		const outputs = [child.stdout, child.stderr].map(
			(stream) =>
				new Promise<string>((done) => {
					stream?.setEncoding('utf8')
					stream?.once('data', (text: string) => done(text))
				}),
		)
		expect((await closed)[0]).toBe(3)
		expect(await Promise.all(outputs)).toEqual(['out', 'err'])
	})
	it('builds a check reply that declares the requested series duration and the fixture fingerprint', () => {
		const reply: unknown = JSON.parse(buildStudyCheckReply(4200))
		expect(isRecord(reply) && isStudyAllowance(reply.bounds) && reply.bounds.series.duration).toBe(
			4200,
		)
		expect(isRecord(reply) && reply.fingerprint).toBe(STUDY_CHECK_FINGERPRINT)
	})
	it('answers a held check after a pause, overflows a burst check and exits 0 for another command', () => {
		const scratch = createScratch()
		try {
			const entry = writeStudyBurstEntry(scratch)
			const burst = spawnSync(
				process.execPath,
				[entry, 'command', 'check', 'files', '--profile', 'burst'],
				{ timeout: 15000, windowsHide: true, maxBuffer: STUDY_LAUNCH_BYTES * 2 },
			)
			expect(burst.status).toBe(0)
			expect(burst.stdout.byteLength).toBe(STUDY_LAUNCH_BYTES + 1)
			const held = spawnSync(
				process.execPath,
				[entry, 'command', 'check', 'files', '--profile', 'hold'],
				{ encoding: 'utf8', timeout: 15000, windowsHide: true },
			)
			const reply: unknown = JSON.parse(held.stdout)
			expect(held.status).toBe(0)
			expect(isRecord(reply) && reply.fingerprint).toBe(STUDY_CHECK_FINGERPRINT)
			const executed = spawnSync(process.execPath, [entry, 'command', ...STUDY_BURST_ARGUMENTS], {
				encoding: 'utf8',
				timeout: 15000,
				windowsHide: true,
			})
			expect(executed.status).toBe(0)
			expect(executed.stdout).toBe('')
		} finally {
			scratch.destroy()
		}
	})
	it('writes a history fixture of timed sealed results, an interrupted result, a directory holding no result, and a loose file', async () => {
		const scratch = createScratch()
		try {
			const directory = join(scratch.path, 'runs')
			const sealed = await writeStudyHistoryFixture(directory)
			expect(sealed.map((result) => result.manifest.id)).toEqual(
				STUDY_HISTORY_RUNS.map((run) => run.result),
			)
			for (const [index, result] of sealed.entries()) {
				const run = requireValue(STUDY_HISTORY_RUNS[index])
				expect(result.directory).toBe(join(directory, run.name))
				expect(result.manifest).toMatchObject({
					created: run.created,
					identity: { agent: run.agent },
				})
				expect(result.attempts.map((attempt) => attempt.duration)).toEqual(
					result.manifest.schedule.map(() => run.duration),
				)
				expect(result.attempts.map((attempt) => attempt.observations[0]?.usage)).toEqual(
					result.manifest.schedule.map(() => run.usage),
				)
			}
			expect(readdirSync(directory).toSorted()).toEqual(
				[
					...STUDY_HISTORY_RUNS.map((run) => run.name),
					STUDY_HISTORY_EXTRAS.unsealed,
					STUDY_HISTORY_EXTRAS.refused,
					STUDY_HISTORY_EXTRAS.file,
				].toSorted(),
			)
			await expect(
				readStudyResult(join(directory, STUDY_HISTORY_EXTRAS.unsealed)),
			).resolves.toMatchObject({ status: 'interrupted' })
			expect(buildStudyCostFixture(5, [{ role: 'judge', calls: 1, duration: 2 }])).toEqual({
				duration: 5,
				roles: [
					{ role: 'agent', calls: 0, duration: 0 },
					{ role: 'judge', calls: 1, duration: 2 },
					{ role: 'triage', calls: 0, duration: 0 },
					{ role: 'metadata', calls: 0, duration: 0 },
					{ role: 'maintenance', calls: 0, duration: 0 },
					{ role: 'tool', calls: 0, duration: 0 },
				],
			})
			const zero = { minimum: 0, median: 0, maximum: 0 }
			const spread = { minimum: 1, median: 2, maximum: 3 }
			expect(
				buildStudySpreadFixture(spread, [{ role: 'tool', calls: spread, duration: spread }]),
			).toEqual({
				duration: spread,
				roles: [
					{ role: 'agent', calls: zero, duration: zero },
					{ role: 'judge', calls: zero, duration: zero },
					{ role: 'triage', calls: zero, duration: zero },
					{ role: 'metadata', calls: zero, duration: zero },
					{ role: 'maintenance', calls: zero, duration: zero },
					{ role: 'tool', calls: spread, duration: spread },
				],
			})
		} finally {
			scratch.destroy()
		}
	})
	it('returns a sealed real-files fixture with complete grades and explicit supplied label provenance', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			const rubric = buildStudyRubric()
			const assessment = buildCustodyAssessment(result, rubric)
			const neutral = buildCustodyPacketLabels(result, rubric)
			expect(neutral.packet).not.toBe(result.seal.id)
			expect(neutral.judgments[0]?.trial).not.toBe(result.manifest.schedule[0]?.id)
			expect(neutral.judgments[0]?.criterion).not.toBe('first-read')
			expect(assessment.attempts).toEqual(result.manifest.schedule.map((trial) => trial.id))
			expect(
				assessment.judgments
					.filter((judgment) => judgment.method === 'human')
					.every((judgment) => judgment.verdict === 'unknown'),
			).toBe(true)
			const labels = buildCustodyLabels(result, 'supplied-human')
			expect(labels.labeler).toBe('supplied-human')
			expect(labels.created).toBe('2026-10-14T12:00:00.000Z')
			expect(buildCustodyAssessment(result, rubric, labels).judgments).toEqual(
				expect.arrayContaining([...labels.judgments]),
			)
		} finally {
			scratch.destroy()
		}
	})
	it('retains a labeled fixture whose grading imports a label for each packet row, and measures its one write', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyLabeledFixture(join(scratch.path, 'result'), 3)
			const trials = fixture.result.manifest.schedule.map((trial) => trial.id)
			expect(trials).toHaveLength(2)
			expect(
				fixture.assessment.judgments
					.map((judgment) => `${judgment.trial}/${judgment.criterion}`)
					.toSorted(),
			).toEqual(
				trials
					.flatMap((trial) =>
						['goal-1', 'goal-2', 'goal-3'].map((goal) => `${trial}/first-${goal}`),
					)
					.toSorted(),
			)
			expect(
				fixture.assessment.judgments.every(
					(judgment) => judgment.verdict === 'achieved' && judgment.method === 'model',
				),
			).toBe(true)
			expect(parseJSON(new TextDecoder().decode(fixture.labels))).toMatchObject({
				labeler: 'model-v1',
				judgments: expect.arrayContaining([expect.objectContaining({ method: 'model' })]),
			})
			expect(await measureStudyLabeledWrite(fixture)).toBeGreaterThan(0)
			expect(scratch.names('result/grades')).toHaveLength(1)
		} finally {
			scratch.destroy()
		}
	})
	it('observes each read of a result directory and changes the execution only after a version is published', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			const reads = createRecorder<[]>()
			const view = buildStudyObservedResult(result, reads.handler)
			expect(reads.count).toBe(0)
			expect(view.directory).toBe(result.directory)
			expect(view.seal).toEqual(result.seal)
			expect(reads.count).toBe(1)
			const trial = requireValue(result.manifest.schedule[0])
			const evidence = join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl')
			const before = readFileSync(evidence, 'utf8')
			changeStudyPublishedResult(result)
			expect(readFileSync(evidence, 'utf8')).toBe(before)
			mkdirSync(join(result.directory, 'grades', 'version'), { recursive: true })
			changeStudyPublishedResult(result)
			expect(readFileSync(evidence, 'utf8')).toBe(before)
			writeFileSync(join(result.directory, 'grades', 'version', 'grading.json'), '{}')
			changeStudyPublishedResult(result)
			expect(readFileSync(evidence, 'utf8')).toBe(
				`${before}{"event":"saved","goal":"write","value":"saved:fabricated"}\n`,
			)
		} finally {
			scratch.destroy()
		}
	})
	it('reseals a retained result over its changed execution bytes', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			const trial = requireValue(result.manifest.schedule[0])
			writeFileSync(
				join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl'),
				'{"event":"saved","goal":"write","value":"changed"}\n',
			)
			const seal = await resealStudyFixture(result.directory, result.manifest)
			expect(seal.id).not.toBe(result.seal.id)
			expect(parseJSON(readFileSync(join(result.directory, 'seal.json'), 'utf8'))).toEqual(seal)
		} finally {
			scratch.destroy()
		}
	})
	it('retains a sealed wide result whose trials each hold checkpoint-sized rows', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyWideFixture(join(scratch.path, 'result'))
			const evidence = result.seal.files.filter((file) => file.path.endsWith('evidence.jsonl'))
			expect(evidence).toHaveLength(result.manifest.schedule.length)
			expect(evidence.every((file) => file.bytes > 1048576)).toBe(true)
		} finally {
			scratch.destroy()
		}
	}, 60000)
	it('resolves installed packages to canonical roots and entries with their declared dependency closure', () => {
		const root = resolveStudyPackage(resolve('.'), '@orkestrel/mcp')
		const manifest = parseJSON(readFileSync(join(root, 'package.json'), 'utf8'))
		expect(isRecord(manifest) && manifest.name).toBe('@orkestrel/mcp')
		const entry = resolveStudyEntry('@orkestrel/mcp')
		expect(entry).toBe(join(root, 'dist', 'src', 'core', 'index.js'))
		expect(existsSync(entry)).toBe(true)
		const roots = collectStudyRoots(['@orkestrel/mcp', '@orkestrel/mcp'])
		expect(new Set(roots).size).toBe(roots.length)
		const names = roots.map((candidate) => {
			const declared = parseJSON(readFileSync(join(candidate, 'package.json'), 'utf8'))
			return isRecord(declared) ? declared.name : undefined
		})
		expect(names).toContain('@orkestrel/mcp')
		expect(names).toContain('@orkestrel/contract')
		expect(names).toContain('@orkestrel/tool')
		// A peer dependency is not a runtime dependency of the closure.
		expect(names).not.toContain('@orkestrel/router')
		expect(() => resolveStudyPackage(resolve('.'), '@orkestrel/absent-package')).toThrow(
			'@orkestrel/absent-package',
		)
	})
	it('answers a chat request as a protocol peer from the exact last message and refuses invalid requests', () => {
		const user = { role: 'user', content: 'Where?' }
		expect(answerStudyMCP('/api/tags', '{}')).toBeUndefined()
		const asked = parseJSON(
			(answerStudyMCP('/api/chat', JSON.stringify({ messages: [user] })) ?? '').trim(),
		)
		expect(asked).toMatchObject({
			message: { tool_calls: [{ function: { name: 'lookup', arguments: { id: 'order-1' } } }] },
		})
		for (const receipt of ['shipped Monday', 'delayed Friday']) {
			const body = JSON.stringify({ messages: [user, { role: 'tool', content: receipt }] })
			const answered = parseJSON((answerStudyMCP('/api/chat', body) ?? '').trim())
			expect(answered).toMatchObject({ message: { content: `Order status: ${receipt}` } })
			expect(answered).not.toHaveProperty('message.tool_calls')
		}
		// An earlier receipt does not answer a later request that ends on a user message.
		const later = JSON.stringify({ messages: [{ role: 'tool', content: 'shipped Monday' }, user] })
		expect(parseJSON((answerStudyMCP('/api/chat', later) ?? '').trim())).toMatchObject({
			message: { tool_calls: [{ function: { name: 'lookup' } }] },
		})
		expect(() => answerStudyMCP('/api/chat', 'not json')).toThrow('Invalid chat request')
		expect(() => answerStudyMCP('/api/chat', '{"messages":{}}')).toThrow('Invalid chat request')
		expect(() => answerStudyMCP('/api/chat', '{"messages":[]}')).toThrow('Invalid chat message')
		expect(() =>
			answerStudyMCP('/api/chat', JSON.stringify({ messages: [{ role: 'tool', content: 7 }] })),
		).toThrow('Invalid tool receipt')
	})
	it('serves scripted outcomes through the real client, records receipts, and releases its port', async () => {
		const server = await createMCPFixture(['shipped Monday', new Error('No order order-1')])
		const client = createMCPClient({
			transport: new HTTPClientTransport({ url: server.url, timeout: 2000 }),
			timeout: 2000,
		})
		try {
			await client.connect()
			expect((await client.tools()).map((tool) => tool.name)).toEqual(['lookup'])
			expect(await client.call('lookup', { id: 'a' })).toEqual({
				resultType: 'complete',
				value: 'shipped Monday',
			})
			await expect(client.call('lookup', { id: 'b' })).rejects.toThrow('No order order-1')
			await expect(client.call('lookup', { id: 'c' })).rejects.toThrow('No scripted outcome')
			expect(server.calls).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }])
			expect(server.methods.filter((method) => method === 'tools/call')).toHaveLength(3)
		} finally {
			await client.disconnect()
			await server.close()
		}
		await expect(fetch(server.url, { method: 'POST', body: '{}' })).rejects.toThrow('fetch failed')
	})
	it('keeps the MCP fixture outcome sequence it was created with after the caller changes its array', async () => {
		const outcomes: Array<string | Error> = ['original']
		const server = await createMCPFixture(outcomes)
		const client = createMCPClient({
			transport: new HTTPClientTransport({ url: server.url, timeout: 2000 }),
			timeout: 2000,
		})
		try {
			outcomes.fill('changed')
			outcomes.push('extra')
			await client.connect()
			expect(await client.call('lookup', { id: 'a' })).toEqual({
				resultType: 'complete',
				value: 'original',
			})
			await expect(client.call('lookup', { id: 'b' })).rejects.toThrow('No scripted outcome')
			expect(server.calls).toEqual([{ id: 'a' }, { id: 'b' }])
		} finally {
			await client.disconnect()
			await server.close()
		}
	})
	it('shows a retained MCP fixture reference its later calls and methods', async () => {
		const server = await createMCPFixture(['shipped Monday'])
		const calls = server.calls
		const methods = server.methods
		const client = createMCPClient({
			transport: new HTTPClientTransport({ url: server.url, timeout: 2000 }),
			timeout: 2000,
		})
		try {
			expect([calls.length, methods.length]).toEqual([0, 0])
			await client.connect()
			await client.call('lookup', { id: 'a' })
			expect(calls).toEqual([{ id: 'a' }])
			expect(methods).toContain('tools/call')
			expect(server.calls).toBe(calls)
			expect(server.methods).toBe(methods)
		} finally {
			await client.disconnect()
			await server.close()
		}
	})
	it('shows a retained MCP proxy reference the ids it interferes with later', async () => {
		const server = await createMCPFixture(['unreached'])
		const proxy = await createMCPProxy(server.url, 'status')
		const intercepted = proxy.intercepted
		const client = createMCPClient({
			transport: new HTTPClientTransport({ url: proxy.url, timeout: 300 }),
			timeout: 300,
		})
		try {
			await client.connect()
			expect(intercepted).toEqual([])
			await client.call('lookup', { id: 'a' }).catch(() => undefined)
			expect(intercepted).toEqual([expect.any(Number)])
			expect(proxy.intercepted).toBe(intercepted)
		} finally {
			await client.disconnect()
			await proxy.close()
			await server.close()
		}
	})
	it('shows a retained goal context reference the evidence appended later', async () => {
		const goal = createOllamaContext()
		try {
			const evidence = goal.evidence
			expect(evidence).toEqual([])
			await goal.context.evidence.append(buildStudyEvidenceRow('a'))
			expect(evidence).toEqual([buildStudyEvidenceRow('a')])
			expect(goal.evidence).toBe(evidence)
		} finally {
			goal.close()
		}
	})
	it('forwards discovery through the MCP proxy and interferes only with tool calls, then releases its port', async () => {
		for (const interference of ['status', 'reset', 'held', 'invalid', 'error'] as const) {
			const server = await createMCPFixture(['unreached'])
			const proxy = await createMCPProxy(server.url, interference)
			const client = createMCPClient({
				transport: new HTTPClientTransport({ url: proxy.url, timeout: 300 }),
				timeout: 300,
			})
			try {
				await client.connect()
				expect((await client.tools()).map((tool) => tool.name)).toEqual(['lookup'])
				const refused = await client.call('lookup', { id: 'a' }).then(
					() => undefined,
					(error: unknown) => error,
				)
				expect(refused).toBeInstanceOf(Error)
				expect(proxy.intercepted).toEqual([expect.any(Number)])
				expect(server.calls).toEqual([])
				expect(server.methods.filter((method) => method === 'tools/call')).toEqual([])
				expect(server.methods).toContain('tools/list')
			} finally {
				await client.disconnect()
				await proxy.close()
				await server.close()
			}
			await expect(fetch(proxy.url, { method: 'POST', body: '{}' })).rejects.toThrow('fetch failed')
		}
	})
	it('lets an Ollama peer answer from request bytes without disturbing queued or default replies', async () => {
		const peer = await createOllamaFixture({
			...STUDY_OLLAMA_FIXTURE,
			reply: createOllamaReply(new OllamaReplyQueue([]), answerStudyMCP),
		})
		try {
			const chat = await fetch(`${peer.url}/api/chat`, {
				method: 'POST',
				body: JSON.stringify({ messages: [{ role: 'tool', content: 'delayed Friday' }] }),
			})
			expect(await chat.text()).toContain('Order status: delayed Friday')
			const tags = await fetch(`${peer.url}/api/tags`, {
				headers: { 'x-study-owned': 'recorded' },
			})
			expect(await tags.text()).toContain('"models"')
			expect(peer.requests.map((request) => request.path)).toEqual(['/api/chat', '/api/tags'])
			expect(peer.requests.map((request) => request.headers['x-study-owned'])).toEqual([
				undefined,
				'recorded',
			])
		} finally {
			await peer.destroy()
		}
	})
	it('serves queued replies in order by path and reports the unserved remainder', async () => {
		const queued = [
			{ path: '/api/tags', body: 'first' },
			{ path: '/api/chat', body: 'second' },
		] as const
		const queue = new OllamaReplyQueue(queued)
		const peer = await createOllamaFixture({
			...STUDY_OLLAMA_FIXTURE,
			reply: createOllamaReply(queue),
		})
		try {
			expect(queue.backlog).toEqual(queued)
			// A path that is not at the head of the queue is answered by default and leaves the queue whole.
			const early = await fetch(`${peer.url}/api/chat`, { method: 'POST', body: '{}' })
			expect(await early.text()).not.toBe('second')
			expect(queue.backlog).toEqual(queued)
			const tags = await fetch(`${peer.url}/api/tags`, { method: 'POST', body: '{}' })
			expect(await tags.text()).toBe('first')
			expect(queue.backlog).toEqual([queued[1]])
			const chat = await fetch(`${peer.url}/api/chat`, { method: 'POST', body: '{}' })
			expect(await chat.text()).toBe('second')
			expect(queue.backlog).toEqual([])
		} finally {
			await peer.destroy()
		}
	})
	it('answers chat, a prompted readout, and triage by Study policy and leaves metadata and unload to the fixture', async () => {
		const peer = await createOllamaFixture({ ...STUDY_OLLAMA_FIXTURE, reply: createOllamaReply() })
		try {
			const chat = await fetch(`${peer.url}/api/chat`, {
				method: 'POST',
				body: '{"model":"model","messages":[]}',
			})
			expect(parseJSON((await chat.text()).trim())).toMatchObject({
				model: 'model',
				message: { role: 'assistant', content: 'Receipt retained.' },
				done_reason: 'stop',
				prompt_eval_count: 10,
				eval_count: 2,
			})
			const readout = await fetch(`${peer.url}/api/generate`, {
				method: 'POST',
				body: '{"model":"judge","prompt":"decide"}',
			})
			expect(parseJSON(await readout.text())).toEqual({
				model: 'judge',
				done: true,
				done_reason: 'length',
				response: 'Yes',
				prompt_eval_count: 10,
				eval_count: 1,
				logprobs: [
					{
						token: 'Yes',
						logprob: -0.01,
						top_logprobs: [
							{ token: 'Yes', logprob: -0.01 },
							{ token: 'No', logprob: -8 },
							{ token: 'A', logprob: -8 },
							{ token: 'B', logprob: -8 },
						],
					},
				],
			})
			const triage = await fetch(`${peer.url}/v1/systemone`, {
				method: 'POST',
				body: '{"model":"decision","state":"decide","questions":{}}',
			})
			expect([triage.status, parseJSON(await triage.text())]).toEqual([
				200,
				{ model: 'decision', answers: {}, usage: { input_tokens: 12, output_tokens: 1 } },
			])
			const unload = await fetch(`${peer.url}/api/generate`, {
				method: 'POST',
				body: '{"model":"judge","keep_alive":0}',
			})
			expect(parseJSON(await unload.text())).toMatchObject({
				model: 'judge',
				done_reason: 'unload',
			})
			const version = await fetch(`${peer.url}/api/version`)
			expect(parseJSON(await version.text())).toEqual({ version: 'fixture-version' })
		} finally {
			await peer.destroy()
		}
	})
	it('totals observed calls by role and reads zero for an unused role', () => {
		const observation: StudyObservation = {
			goal: 'write',
			product: undefined,
			failure: undefined,
			usage: [
				{ role: 'agent', calls: 2, tokens: 5, bytes: 9, duration: 1 },
				{ role: 'tool', calls: 1, tokens: undefined, bytes: 3, duration: 1 },
				{ role: 'agent', calls: 1, tokens: 1, bytes: 1, duration: 1 },
			],
			duration: 3,
			executed: true,
		}
		expect(sumStudyCalls(observation, 'agent')).toBe(3)
		expect(sumStudyCalls(observation, 'tool')).toBe(1)
		expect(sumStudyCalls(observation, 'judge')).toBe(0)
	})
	it('builds a saved write-goal evidence row carrying the supplied value', () => {
		expect(buildStudyEvidenceRow('a')).toEqual({ event: 'saved', goal: 'write', value: 'a' })
		expect(buildStudyEvidenceRow('b')).not.toBe(buildStudyEvidenceRow('b'))
	})
	it('builds sparse evidence with absent positions, not undefined elements, and keeps later indices', () => {
		const { lone, tail, interior } = buildStudySparseEvidence()
		const explicit: readonly unknown[] = [undefined]
		expect(0 in explicit).toBe(true)
		expect([lone.length, tail.length, interior.length]).toEqual([1, 2, 3])
		expect(0 in lone).toBe(false)
		expect([0 in tail, 1 in tail]).toEqual([true, false])
		expect([0 in interior, 1 in interior, 2 in interior]).toEqual([true, false, true])
		expect(tail[0]).toEqual(buildStudyEvidenceRow('a'))
		expect(interior[0]).toEqual(buildStudyEvidenceRow('a'))
		expect(interior[2]).toEqual(buildStudyEvidenceRow('c'))
		expect(buildStudySparseEvidence().lone).not.toBe(lone)
	})
	it('lists the hostile reference values a typed caller cannot supply', () => {
		expect(STUDY_HOSTILE_REFERENCES).toEqual([null, undefined, 'evidence', 1, []])
		expect(Object.isFrozen(STUDY_HOSTILE_REFERENCES)).toBe(true)
	})
})

describe('Ollama recording fixtures', () => {
	it('supplies role bodies with distinct policies and raw judge fields', () => {
		const bodies = buildOllamaRoleBodies()
		expect(bodies.map(([role]) => role)).toEqual(['agent', 'judge'])
		expect(bodies.map(([, body]) => JSON.parse(body))).toMatchObject([
			{ model: 'model', options: { num_predict: 512 } },
			{ model: 'judge', raw: true, logprobs: true, options: { num_predict: 1 } },
		])
	})
	it('retains owned rows and derives next only from accepted attempts', async () => {
		const recorder = new OllamaExchangeRecorder()
		expect(recorder.next).toBe(1)
		const row = { phase: 'complete' as const, count: 0 }
		await recorder.append(row)
		Reflect.set(row, 'count', 9)
		expect(recorder.rows).toEqual([recorder.declaration, { phase: 'complete', count: 0 }])
		expect(recorder.next).toBe(1)
		await recorder.close()
	})

	it('builds exclusive exact and capture declarations and exposes every recorded fixture row', async () => {
		const exact = buildOllamaStep('exact')
		const capture = buildOllamaStep('capture')
		expect(exact.admission).toBe('exact')
		expect('bytes' in exact).toBe(false)
		expect(capture.admission).toBe('capture')
		expect('body' in capture).toBe(false)
		const fixture = await createOllamaRecordingFixture()
		try {
			await fixture.transport.verify()
			expect(fixture.rows.filter((row) => row.phase === 'attempt')).toHaveLength(4)
			expect(fixture.sink.next).toBe(5)
		} finally {
			await fixture.close()
		}
	})
	it('builds open declarations and independent row fixtures without a procedure', async () => {
		const declared = buildOllamaDeclaration()
		expect(declared.procedure?.[0]?.ordinal).toBe(1)
		const rows = buildOpenStudyExchangeRows()
		expect(rows[0]).toMatchObject({ phase: 'declaration', goals: ['write', 'read'] })
		expect(rows[0]).not.toHaveProperty('procedure')
		expect(
			rows.flatMap((row) =>
				row.phase === 'attempt' && row.stage === 'execution' ? [row.role] : [],
			),
		).toEqual(['agent', 'agent', 'agent'])
		const fixture = await createOpenOllamaRecordingFixture()
		try {
			expect(fixture.sink.declaration?.procedure).toBeUndefined()
			await fixture.transport.verify()
			expect(fixture.sink.next).toBe(5)
		} finally {
			await fixture.close()
		}
	})
})

describe('study daemon and selection fixtures', () => {
	it('builds a daemon consumer, an updated executable and session options without starting the daemon and rejects malformed declarations at load', async () => {
		const fixture = await createStudyDaemonFixture()
		try {
			expect(fixture.scratch.has('daemon.pid')).toBe(false)
			expect(fixture.scratch.has('daemon-requests.jsonl')).toBe(false)
			const executable = createStudyDaemonExecutable(fixture.scratch, 'next')
			expect(realpathSync(executable)).toBe(executable)
			expect(readFileSync(executable).equals(readFileSync(process.execPath))).toBe(false)
			expect(execFileSync(executable, ['--version']).toString().trim()).toBe(process.version)
			const replaced = buildStudyDaemonSessionOptions(fixture, executable, 'shell')
			expect(replaced.profile).not.toHaveProperty('record')
			expect(replaced.workspace).toBe(fixture.scratch.path)
			expect(replaced.profile.provider?.daemon).toMatchObject({
				executable,
				environment: { STUDY_DAEMON_MODE: 'normal', STUDY_DAEMON_REPLACE: 'shell' },
			})
			expect(
				buildStudyDaemonSessionOptions(fixture, executable).profile.provider?.daemon?.environment,
			).not.toHaveProperty('STUDY_DAEMON_REPLACE')
			expect(fixture.scratch.has('daemon.pid')).toBe(false)
			expect(fixture.profile.provider?.url).toBe(fixture.url)
			expect(fixture.profile.provider?.daemon?.models.map((model) => model.name)).toEqual([
				'model',
				'judge',
			])
			const profile = parseJSON(fixture.scratch.read('studies/files/profiles/local.json') ?? '')
			if (!isRecord(profile) || !isRecord(profile.provider) || !isRecord(profile.provider.daemon))
				throw new Error('Missing fixture declaration')
			expect(profile.provider.daemon).not.toHaveProperty('digest')
			const provider = fixture.profile.provider
			if (provider === undefined) throw new Error('Missing daemon provider')
			for (const candidate of buildStudyDaemonRefusals(provider))
				expect(() => parseStudyProfile({ ...profile, provider: candidate })).toThrow(
					/Invalid.*profile/,
				)
		} finally {
			await fixture.close()
		}
	})

	it('writes a selection consumer whose arms set the schedule and builds its refusal rows', () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		try {
			expect(parseJSON(requireValue(scratch.read('studies/selection/study.json')))).toMatchObject({
				name: 'selection',
				purpose: 'mechanism',
				driver: 'segments',
				arms: ['small', 'large'],
				order: [['small', 'large']],
			})
			const scenario = parseJSON(
				requireValue(scratch.read('studies/segments/scenarios/first.json')),
			)
			expect(scenario).toMatchObject({
				id: 'first',
				goals: STUDY_SELECTION_GOALS.map((goal) => ({ id: goal, input: goal })),
			})
			const rubric = parseJSON(requireValue(scratch.read(STUDY_SELECTION_RUBRIC)))
			expect(isRecord(rubric) && isArray(rubric.criteria) ? rubric.criteria.length : 0).toBe(8)
			expect(scratch.read('studies/segments/index.ts')).toContain(STUDY_SELECTION_LOG)
			expect(readStudySelectionOpens(scratch)).toEqual([])
			scratch.write(STUDY_SELECTION_LOG, '{"trial":"r1-s1-a1","seed":null}\n')
			expect(readStudySelectionOpens(scratch)).toEqual([{ trial: 'r1-s1-a1', seed: null }])
			const sources = { sealed: 'a', tampered: 'b', unsealed: 'c', other: 'd' }
			const refusals = buildStudySelectionRefusals(sources, 'e'.repeat(64))
			expect(refusals.map((refusal) => refusal.code)).toContain('CUSTODY')
			expect(refusals.at(-1)?.tokens).toEqual([
				'--trial',
				'r1-s1-a1',
				'--seed',
				'd:r1-s1-a1:g2',
				'--expected',
				'e'.repeat(64),
			])
		} finally {
			scratch.destroy()
		}
	})
})

describe('scanStudyParticiples', () => {
	it('blanks comments and strings and keeps offsets', () => {
		expect(blankStudySource("const a = 'x' // y")).toBe('const a = '.padEnd(18))
		expect(blankStudySource('`${`inner`} x`; y')).toBe(' '.repeat(14) + '; y')
		expect(blankStudySource("x = /['`]/g; y")).toBe('x = ' + ' '.repeat(7) + '; y')
	})

	it('splits a camel-case, constant, prefixed, or kebab-case name into its words', () => {
		expect(
			['FrameReading', 'STUDY_READINGS_LIMIT', '#closing', 'framingMode', 'start-failure'].map(
				(name) => extractStudyNameWords(name),
			),
		).toEqual([
			['frame', 'reading'],
			['study', 'readings', 'limit'],
			['closing'],
			['framing', 'mode'],
			['start', 'failure'],
		])
	})

	it('reads every word of a name, a member key, an event literal, and a union literal', () => {
		const text = [
			'export const framingMode = 1',
			'export const STUDY_READINGS_LIMIT = 2',
			'export interface ReadingResult {}',
			"const row = { event: 'closing', value: { samplingKey: 1 } }",
			"export type Phase = 'new' | 'sealing'",
			'export type Mixed =',
			"\t| 'ready'",
			"\t| 'merging'",
			"// event: 'hidden'",
			"const quoted = { event: 'kept' }",
		].join('\n')
		expect(
			scanStudyParticiples([{ path: 'd.ts', text }], new Set()).map(({ name, word }) => [
				name,
				word,
			]),
		).toEqual([
			['framingMode', 'framing'],
			['STUDY_READINGS_LIMIT', 'reading'],
			['ReadingResult', 'reading'],
			['samplingKey', 'sampling'],
			['closing', 'closing'],
			['sealing', 'sealing'],
			['merging', 'merging'],
		])
		expect(extractStudyLiterals("type Phase = 'new' | 'sealing'").map(({ name }) => name)).toEqual([
			'new',
			'sealing',
		])
	})

	it('lists a parameter list and skips a destructured part', () => {
		expect(extractStudyParameters('(a: number, b?: string)', 0)).toEqual([
			{ name: 'a', index: 1 },
			{ name: 'b', index: 12 },
		])
		expect(extractStudyParameters('({ a }: B)', 0)).toEqual([])
	})

	it('reports every governed position with its line, a plural as its singular', () => {
		const text = [
			'export interface FrameReading {',
			'\treadonly readings: readonly string[]',
			'}',
			'export const CLOSINGS = 1',
			'export function readPacing(framing: string): void {}',
			'export class Box {',
			'\t#firing = false',
			'\tsampling(input: string): void {',
			'\t}',
			'}',
		].join('\n')
		expect(
			scanStudyParticiples([{ path: 'a.ts', text }], new Set()).map(({ line, name, word }) => [
				line,
				name,
				word,
			]),
		).toEqual([
			[1, 'FrameReading', 'reading'],
			[2, 'readings', 'reading'],
			[4, 'CLOSINGS', 'closing'],
			[5, 'readPacing', 'pacing'],
			[5, 'framing', 'framing'],
			[7, '#firing', 'firing'],
			[8, 'sampling', 'sampling'],
		])
	})

	it('reads no local, comment, or string, and keeps an allowed or short word', () => {
		const text = [
			"const reading = 'closing' // framing",
			'export type Thing = string',
			'export interface Frame {',
			'\treadonly timing: number',
			'\treadonly ceilings: number',
			'}',
		].join('\n')
		expect(scanStudyParticiples([{ path: 'b.ts', text }], STUDY_PARTICIPLES_ALLOWED)).toEqual([
			{ path: 'b.ts', line: 2, name: 'Thing', word: 'thing' },
		])
		expect(
			scanStudyParticiples([{ path: 'c.ts', text: 'export const ING = 1' }], new Set()),
		).toEqual([])
	})

	it('holds the real source and owned setup modules to the rule', () => {
		const sources = readStudyNameSources()
		expect(sources.map(({ path }) => path)).toEqual(
			expect.arrayContaining([
				'src/core/types.ts',
				'src/server/stores/helpers.ts',
				'tests/setupServer.ts',
				'tests/setupStudy.ts',
			]),
		)
		expect(scanStudyParticiples(sources, STUDY_PARTICIPLES_ALLOWED)).toEqual([])
	})
})

describe('study closure, task, custody, and grading helpers', () => {
	it('builds a real closure fixture with three frozen publications and a sealed capacity result', async () => {
		const fixture = await createStudyClosureFixture()
		try {
			expect(fixture.first.target).toBe('assessment')
			expect(fixture.second.target).toBe('assessment')
			expect(fixture.quality.target).toBe('quality')
			expect(fixture.capacity.status).toBe('sealed')
			expect(readStudySealDigests(fixture.capacity).length).toBe(fixture.capacity.seal.files.length)
		} finally {
			await fixture.close()
		}
	}, 120000)

	it('builds task requests, marker adapters, bundle fixtures, and finite task fixtures', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const request = buildStudyTaskRequest()
			expect(request.operation).toBe('validate')
			const marker = writeStudyMarkerAdapter(scratch, 'marker-adapter')
			expect(existsSync(marker.adapter)).toBe(true)
			expect(existsSync(marker.marker)).toBe(false)
			const entry = await buildStudyCLI(scratch)
			const bundle = buildStudyBundleFixture(scratch, entry, marker.adapter)
			expect(bundle.roots).toEqual([join(scratch.path, 'bundle')])
			expect(bundle.manifest.identity.agent).toBe(bundle.manifest.identity.subject)
			const fixture = createStudyTaskFixture(scratch, 'valid', 5000)
			const outcome = await fixture.task.execute(request, new AbortController().signal)
			expect(outcome.value).toBe(true)
			expect(existsSync(join(scratch.path, fixture.pid))).toBe(true)
			const interruptor = writeStudyInterruptor(scratch, resolve('src/server/index.ts'), entry, [
				'--help',
			])
			expect(readFileSync(interruptor, 'utf8')).toContain('StudyLauncher')
		} finally {
			scratch.destroy()
		}
	}, 60000)

	it('owns an accounting peer channel and reads its usage evidence before closing', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const peer = await createStudyAccountingPeer(scratch)
			const channel = new StudyChannel({
				endpoint: peer.child,
				handle: async () => true,
				abort: () => undefined,
			})
			try {
				await channel.request('admit', {
					id: 't1',
					charge: { role: 'agent', tokens: 1, bytes: 8 },
				})
				await channel.request('finish', {
					id: 't1',
					usage: { role: 'agent', calls: 1, tokens: 1, bytes: 8, duration: 0 },
				})
				const evidence = await channel.request('evidence', null)
				expect(evidence).toMatchObject({ pending: 0, operations: ['admit', 'finish'] })
			} finally {
				await peer.close()
			}
		} finally {
			scratch.destroy()
		}
	})

	it('builds wire rows, history manifests, attempts, adjudications, report results, and grades', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const wire = buildStudyWireRow('agent', 120, 0)
			expect(wire.event).toBe('wire')
			const run = requireValue(STUDY_HISTORY_RUNS[0])
			const manifest = buildStudyHistoryManifest(run)
			expect(manifest.id).toBe(run.result)
			const attemptBuilder = buildStudyHistoryAttempt(run)
			const firstTrial = requireValue(manifest.schedule[0])
			const builtAttempt = attemptBuilder(manifest, firstTrial)
			expect(builtAttempt.duration).toBe(run.duration)
			const sealed = await retainStudyFixture(join(scratch.path, 'sealed'))
			const readAdjudication = await readStudyAdjudication(sealed)
			expect(readAdjudication.manifest.id).toBe(sealed.manifest.id)
			const synthetic = buildStudyAdjudication()
			const report = buildStudyReportResult(synthetic.attempts)
			expect(report.status).toBe('sealed')
			const attemptGrade = createStudyAttemptGrade()
			const rowGrade = createStudyRowGrade()
			const criterion = requireValue(synthetic.rubric.criteria[0])
			const trial = requireValue(synthetic.manifest.schedule[0])
			const attempt = requireValue(synthetic.attempts[0])
			expect(attemptGrade({ criterion, trial, attempt, evidence: [] }).method).toBe(
				criterion.method,
			)
			expect(
				rowGrade({
					criterion: { ...criterion, assertion: { observation: 'saved', equals: 'remember' } },
					trial,
					attempt,
					evidence: [{ event: 'saved', goal: criterion.goal, value: 'remember' }],
				}).verdict,
			).toBe('achieved')
		} finally {
			scratch.destroy()
		}
	})
})

describe('study install, ollama, mcp, and distribution helpers', () => {
	it('writes install consumer mutations, dependencies, and refusal fixtures', () => {
		const scratch = createScratch()
		try {
			writeStudyInstallConsumer(scratch)
			writeStudyInstallProfile(scratch, { timeout: 2500 })
			writeStudyInstallDependency(scratch, true)
			writeStudyRefusalConsumer(scratch)
			const files = collectStudyInstallFiles(scratch.path)
			expect(files).toContain('package.json')
			expect(files).toContain('studies/ungraded/study.json')
			expect(files).toContain('node_modules/dep/package.json')
		} finally {
			scratch.destroy()
		}
	})

	it('creates a real install fixture with reply entries and a recording installer', async () => {
		const fixture = await createStudyInstallFixture()
		try {
			const replyEntry = writeStudyReplyEntry(fixture.install, 'probe', 'probe-reply')
			expect(existsSync(replyEntry)).toBe(true)
			const calls = createRecorder<readonly [readonly string[], number | undefined]>()
			const recorder = new StudyInstallRecorder(
				{ root: fixture.install.root, entry: fixture.install.entry },
				calls,
			)
			const result = await recorder.execute(['--version'])
			expect(result.code).toBe(0)
			expect(calls.calls.length).toBe(1)
		} finally {
			fixture.scratch.destroy()
		}
	}, 120000)

	it('builds ollama transport fixtures, strict roles, disk fixtures, and providers', async () => {
		const options = buildOllamaTransportOptions('http://127.0.0.1:1')
		expect(options.roles.judge?.length).toBe(true)
		const roles = buildOllamaStrictRoles()
		expect(roles.agent.strict).toBe(true)
		mutateStrictRoleAxis(roles, 'strict flag')
		expect(roles.agent.strict).toBe(false)
		mutateStrictRoleAxis(roles, 'model')
		expect(roles.agent.model).toBe('judge')
		mutateStrictRoleAxis(roles, 'nested options')
		expect(roles.agent.options.num_predict).toBe(1)
		mutateStrictRoleAxis(roles, 'role')
		expect(roles.agent).toBeUndefined()
		const disk = await createOllamaDiskFixture(true)
		try {
			expect(disk.sink).toBeDefined()
		} finally {
			await disk.close()
		}
		const transportFixture = await createOllamaTransportFixture([
			{
				path: '/api/chat',
				status: 200,
				body: '{"message":{"role":"assistant","content":"ok"},"done":true}',
				chunks: [Buffer.from('{"message":{"role":"assistant","content":"ok"},"done":true}')],
			},
		])
		try {
			const provider = createOllamaTransportProvider(
				transportFixture.transport,
				transportFixture.server.url,
			)
			expect(provider.name).toBe('ollama')
		} finally {
			await transportFixture.close()
		}
	})

	it('writes mcp studies and drives distribution check boundaries over synthetic stages', () => {
		const scratch = createScratch()
		try {
			writeStudyMCP(scratch, 'http://127.0.0.1:9000/mcp', 'http://127.0.0.1:9001')
			expect(scratch.read('studies/orders/study.json')).toContain('"driver":"mcp"')
			const consumer = join(scratch.path, 'consumer')
			const installed = join(consumer, 'node_modules', '@orkestrel', 'study')
			mkdirSync(join(installed, 'dist'), { recursive: true })
			writeFileSync(join(consumer, 'package.json'), '{"name":"consumer","private":true}\n')
			writeFileSync(join(installed, 'package.json'), '{"name":"@orkestrel/study"}\n')
			const stage: DistributionStage = {
				consumer,
				installed,
				archives: [],
				entries: [],
				subpaths: ['.'],
				undeclared: [],
				excluded: [],
				targets: [],
			}
			expect(() => readStudyDistributionCore(stage)).toThrow('ERR_MODULE_NOT_FOUND')
			expect(() => readStudyDistributionVersion(stage)).toThrow(
				'The installed manifest declares no version',
			)
			expect(checkStudyDistributionControl(stage)).toEqual([])
			expect(() => readStudyDistributionErrors(stage)).toThrow('ERR_MODULE_NOT_FOUND')
		} finally {
			scratch.destroy()
		}
	})
})

describe('study artifact, channel, progress, label, keyed replay, and mutation helpers', () => {
	it('provides unreadable artifact getters, channel option handlers, and derived errors', async () => {
		const unreadable = createUnreadableArtifactDestination()
		expect(() => Reflect.get(unreadable, 'destination')).toThrow('unreadable')
		const recorder = createRecorder<readonly [string]>()
		const directHandler = createStudyChannelHandler((operation) => recorder.handler(operation))
		await expect(directHandler('ping')).resolves.toBe(true)
		const channelOptions = createStudyChannelOptions(process, (operation) =>
			recorder.handler(operation),
		)
		expect(typeof channelOptions.handle).toBe('function')
		expect(recorder.calls).toEqual([['ping']])
		const derived = new DerivedArtifactError()
		expect(isArtifactError(derived)).toBe(true)
		expect(derived.name).toBe('DerivedArtifactError')
		expect(StudyChannel.name).toBe('StudyChannel')
	})

	it('builds progress manifests, rows, results, padded copies, and disk fixtures', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const rows = buildStudyProgressRows('g1', 0)
			expect(rows.length).toBe(6)
			const manifest = buildStudyProgressManifest(['g1'])
			expect(manifest.definition.arms).toEqual(['large', 'small'])
			const trial = requireValue(manifest.schedule[0])
			const writtenBytes = await writeStudyProgressResult(join(scratch.path, 'live'), manifest, {
				[trial.id]: rows,
			})
			expect(writtenBytes).toBeGreaterThan(0)
			const sealed = await retainStudyFixture(join(scratch.path, 'source'))
			const padded = await retainStudyPaddedResult(join(scratch.path, 'padded'), sealed, 1)
			expect(padded.status).toBe('sealed')
			const fixture = await writeStudyProgressFixture(join(scratch.path, 'progress'))
			expect(fixture.manifest.scenarios[0]?.goals.length).toBe(STUDY_PROGRESS_SCALE.goals)
			expect(fixture.bytes).toBeGreaterThan(0)
		} finally {
			scratch.destroy()
		}
	}, 60000)

	it('extracts declared names, builds label fixtures, keyed histories, and restores env', async () => {
		expect(extractStudyDeclaredNames('export function readGoal(input: string): void {}')).toEqual([
			{ name: 'readGoal', index: 16 },
			{ name: 'input', index: 25 },
		])
		expect(partitionStudyLabel({ trial: 't1', criterion: 'first-read-work' })).toEqual({
			goal: 'read',
			class: 'work',
		})
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const labelFixture = await createStudyLabelFixture(scratch)
			expect(labelFixture.segment.result).toBe(labelFixture.result.seal.id)
			const labelMap = buildStudyLabelMap(['work', 'completion'])
			expect(labelMap.links.length).toBe(2)
			const answers = buildStudyLabelAnswers(['achieved', 'unsuccessful'])
			expect(answers.length).toBe(2)
			const keyed = buildStudyKeyedHistory(['agent', 'judge'], ['reply-a', 'reply-b'])
			expect(keyed.exchanges.length).toBe(8)
			expect(keyed.exchanges.some((pair) => pair.attempt.role === 'judge')).toBe(true)
			const previous = process.env.STUDY_HELPER_ENV
			restoreStudyEnvironment('STUDY_HELPER_ENV', 'configured')
			expect(process.env.STUDY_HELPER_ENV).toBe('configured')
			restoreStudyEnvironment('STUDY_HELPER_ENV', previous)
		} finally {
			scratch.destroy()
		}
	})

	it('applies custody mutations, admission scenario steps, and dispatch mutations', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const sealed = await retainStudyFixture(join(scratch.path, 'custody'))
			const trial = requireValue(sealed.manifest.schedule[0])
			await applyStudyCustodyMutation(sealed, trial, 'extra')
			expect(existsSync(join(sealed.directory, 'execution', 'foreign.json'))).toBe(true)
			const recording = await createOpenOllamaRecordingFixture()
			try {
				await prepareOpenAdmissionScenario(recording, 'after-postflight')
				expect(recording.transport).toBeDefined()
			} finally {
				await recording.close()
			}
			const url = new URL('http://127.0.0.1:8080/api/chat')
			const headers = new Headers()
			const init: RequestInit = { method: 'POST', body: STUDY_OLLAMA_CHAT_BODY }
			const dispatch = { id: 1, revision: 'a'.repeat(64) }
			mutateDispatchAxis(url, headers, init, dispatch, 'path')
			expect(url.pathname).toBe('/outside')
			mutateDispatchAxis(url, headers, init, dispatch, 'origin')
			expect(url.port).toBe('1')
			mutateDispatchAxis(url, headers, init, dispatch, 'body')
			expect(init.body).toContain('"judge"')
			mutateDispatchAxis(url, headers, init, dispatch, 'headers')
			expect(headers.get('x-study-owned')).toBe('changed')
			mutateDispatchAxis(url, headers, init, dispatch, 'dispatch')
			expect(dispatch.id).toBe(99)
		} finally {
			scratch.destroy()
		}
	})

	it('drives custody, request, and keyed replay matrix observers and contexts directly', async () => {
		const custody = buildStudyCustodyMatrixContext()
		expect(custody).toBeInstanceOf(StudyCustodyMatrixContext)
		try {
			await arrangeStudyCustodyContext(custody, 'new')
			await actStudyCustodyContext(custody, 'create')
			await assertStudyCustodyContext(custody, 'ready')
			expect(custody.outcome).toBe('accepted')
		} finally {
			await destroyStudyCustodyContext(custody)
		}
		const custodySubject = { from: 'new', event: 'create', readiness: 'incomplete', fault: 'clear' }
		expect(await observeCustodyLifecycleCase(custodySubject)).toMatchObject({
			observed: { to: 'ready', outcome: 'accepted' },
		})
		expect(await observeCustodyLifecycleCases([custodySubject])).toHaveLength(1)
		expect(buildCustodyLifecycleScenarios()).toHaveLength(21)

		const request = buildStudyRequestMatrixContext()
		expect(request).toBeInstanceOf(StudyRequestMatrixContext)
		arrangeStudyRequestContext(request, 'open')
		actStudyRequestContext(request, 'finish')
		assertStudyRequestContext(request, 'settled')
		expect(request.outcome).toBe('accepted')
		const requestSubject = { from: 'open', event: 'finish', usage: 'valid', budget: 'within' }
		expect(observeRequestSettlementCase(requestSubject)).toMatchObject({
			observed: { to: 'settled', outcome: 'accepted', cause: 'clear' },
		})
		expect(observeRequestSettlementCases([requestSubject])).toHaveLength(1)
		expect(buildRequestSettlementScenarios()).toHaveLength(9)

		const replaySubject = {
			closed: 'open',
			fault: 'clear',
			role: 'listed',
			origin: 'match',
			hit: 'recorded',
			live: 'absent',
		}
		expect(await observeKeyedReplayCase(replaySubject)).toMatchObject({
			observed: { disposition: 'serve-recorded', source: 'replay' },
		})
		expect(await observeKeyedReplayCases([replaySubject])).toHaveLength(1)
	})

	it('detects clean vs leaked @orkestrel/agent dependencies and bundle imports on distribution stages', () => {
		const scratch = createScratch()
		try {
			const installed = scratch.ensure('consumer/node_modules/@orkestrel/study')
			scratch.write(
				'consumer/node_modules/@orkestrel/study/package.json',
				JSON.stringify({ name: '@orkestrel/study', dependencies: {} }),
			)
			const stage: DistributionStage = {
				consumer: join(scratch.path, 'consumer'),
				installed,
				archives: [],
				entries: [],
				subpaths: ['.'],
				undeclared: [],
				excluded: [],
				targets: [],
			}
			expect(() => readStudyDistributionAgentIsolation(stage)).toThrow('dist directory')
			scratch.ensure('consumer/node_modules/@orkestrel/study/dist')
			expect(() => readStudyDistributionAgentIsolation(stage)).toThrow('built JavaScript')
			scratch.write(
				'consumer/node_modules/@orkestrel/study/dist/src/server/index.js',
				'export const ok = true\n',
			)
			expect(readStudyDistributionAgentIsolation(stage)).toEqual({
				declared: false,
				imports: [],
			})
			scratch.write(
				'consumer/node_modules/@orkestrel/study/package.json',
				JSON.stringify({
					name: '@orkestrel/study',
					dependencies: { '@orkestrel/agent': '^0.0.52' },
				}),
			)
			scratch.write(
				'consumer/node_modules/@orkestrel/study/dist/src/server/index.cjs',
				'const a = require("@orkestrel/agent")\n',
			)
			scratch.write(
				'consumer/node_modules/@orkestrel/study/dist/src/nested/bridge.mjs',
				'export * from "@orkestrel/agent/subpath"\n',
			)
			expect(readStudyDistributionAgentIsolation(stage)).toEqual({
				declared: true,
				imports: ['dist/src/nested/bridge.mjs', 'dist/src/server/index.cjs'],
			})
		} finally {
			scratch.destroy()
		}
	})

	it('exports deeply frozen TLA-ts cases pointing at the tracked specification directory', () => {
		expect(existsSync(TLA_DIRECTORY)).toBe(true)
		expect(Object.isFrozen(TLA_CASES)).toBe(true)
		expect(TLA_CASES.map((entry) => entry.name)).toEqual([
			'exchangeSinkShutdown',
			'ollamaTransportAdmitClose',
			'processSessionLifecycle',
			'resultStoreCustody',
			'workerOpenClose',
		])
		for (const entry of TLA_CASES) {
			expect(Object.isFrozen(entry)).toBe(true)
			expect(Object.isFrozen(entry.subjects)).toBe(true)
			expect(Object.isFrozen(entry.invariants)).toBe(true)
			expect(Object.isFrozen(entry.controls)).toBe(true)
			for (const control of entry.controls) expect(Object.isFrozen(control)).toBe(true)
		}
	})

	it('gates admission behind GatedAdmitMeter and writes gated worker consumers', async () => {
		const goal = createOllamaContext()
		const gated = new GatedAdmitMeter(goal.context.meter)
		try {
			expect(gated.signal).toBe(goal.context.meter.signal)
			expect(gated.usage).toEqual([])
			const admitting = gated.admit({ role: 'agent', tokens: 1, bytes: 1 })
			await gated.entered.promise
			expect(gated.tickets).toHaveLength(0)
			gated.gate.resolve()
			const ticket = await admitting
			expect(gated.tickets).toEqual([ticket])
			ticket.finish({ role: 'agent', calls: 1, tokens: 1, bytes: 1, duration: 1 })
		} finally {
			gated.gate.resolve()
			goal.close()
		}
		const scratch = createScratch()
		try {
			const gate = writeStudyGatedWorkerConsumer(scratch, 'open-gate')
			expect(gate.entered.endsWith('open-gate.entered')).toBe(true)
			expect(gate.release.endsWith('open-gate.release')).toBe(true)
			expect(gate.closes.endsWith('open-gate.closes')).toBe(true)
			expect(scratch.has('studies/segments/index.ts')).toBe(true)
		} finally {
			scratch.destroy()
		}
	})
})
