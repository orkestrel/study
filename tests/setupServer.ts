import type { AgentResult, ProviderInterface } from '@orkestrel/agent'
import type { BudgetError, BudgetErrorContext } from '@orkestrel/budget'
import type { JSONValue } from '@orkestrel/contract'
import type { OllamaFixtureInterface } from '@orkestrel/ollama/server'
import type {
	MatrixCase,
	MatrixSubject,
	MatrixTransitionOptions,
	RecorderInterface,
	StateScenario,
	TLACase,
} from '@orkestrel/test'
import type { ScratchInterface } from '@orkestrel/test/server'
import type { ChildProcess } from 'node:child_process'
import type { FileHandle } from 'node:fs/promises'
import type {
	StudyAdmissionInterface,
	StudyAssessment,
	StudyAttempt,
	StudyCause,
	StudyCharge,
	StudyContext,
	StudyCriterion,
	StudyEvidence,
	StudyIdentity,
	StudyLabelSheet,
	StudyManifest,
	StudyObservation,
	StudyProfile,
	StudyRecord,
	StudyRole,
	StudyRubric,
	StudySinkInterface,
	StudyTicketInterface,
	StudyTrial,
	StudyUsage,
} from '../src/core/types.js'
import type { StudyAgentDispatch } from '../src/core/agents/types.js'
import type { StudyAdjudication, StudyGradeFunction } from '../src/server/adapters/types.js'
import type { StudyAgentPlan } from '../src/server/agents/types.js'
import type { StudyAgentTrace } from '../src/server/agents/StudyAgentTrace.js'
import type { ArtifactLoaderOptions } from '../src/server/artifacts/types.js'
import type {
	StudyClosure,
	StudyCommandOptions,
	StudyCost,
	StudyDaemonSessionOptions,
	StudyRoleCost,
	StudySpread,
} from '../src/server/commands/types.js'
import type {
	StudyLabelAnswer,
	StudyLabelControl,
	StudyLabelMap,
	StudyLabelPartition,
	StudyLabelSegment,
	StudyLabelSource,
} from '../src/server/labels/types.js'
import type { StudyInstallResult } from '../src/server/launchers/types.js'
import type {
	StudyOllamaFetchFunction,
	StudyOllamaMetadata,
	StudyOllamaPolicy,
	StudyOllamaRole,
	StudyOllamaStep,
	StudyOllamaTransportOptions,
} from '../src/server/ollama/types.js'
import type {
	StudyArtifactLoaderOptions,
	StudyChannelOptions,
	StudyProcessSessionOptions,
	StudySettleHandler,
	StudyTaskOptions,
	StudyTaskRequest,
} from '../src/server/processes/types.js'
import type {
	StudyCustodyPhase,
	StudyExchangeDeclaration,
	StudyExchangeHistory,
	StudyExchangeIdentity,
	StudyExchangeRow,
	StudyExchangeSinkInterface,
	StudyPacketBundle,
	StudyResultStoreInterface,
	StudySeal,
	StudySealedResult,
} from '../src/server/stores/types.js'
import type { OllamaReplyFixture, StudyMeterFixture } from './setup.js'
import type { DistributionObservation, DistributionStage } from './setupDistribution.js'
import { BudgetError as LocalBudgetError, isBudgetError } from '@orkestrel/budget'
import { isArray, isInteger, isObject, isRecord, isString, parseJSON } from '@orkestrel/contract'
import { createMCPLegacy, createMCPServer } from '@orkestrel/mcp'
import { createMCPRoutes } from '@orkestrel/mcp/server'
import { createOllama, extractMetrics } from '@orkestrel/ollama'
import { createOllamaFixture } from '@orkestrel/ollama/server'
import { createDispatcher } from '@orkestrel/router'
import { createServer as createHost } from '@orkestrel/server'
import { createTool, createToolManager } from '@orkestrel/tool'
import { createServer } from 'node:http'
import { createServer as createPortServer } from 'node:net'
import { ArtifactError } from '../src/server/artifacts/errors.js'
import { StudyOllamaExchange } from '../src/server/ollama/StudyOllamaExchange.js'
import { StudyOllamaKeyedReplay } from '../src/server/ollama/StudyOllamaKeyedReplay.js'
import { StudyOllamaTransport } from '../src/server/ollama/StudyOllamaTransport.js'
import { StudyControl } from '../src/core/engines/StudyControl.js'
import { StudyRequest } from '../src/core/engines/StudyRequest.js'
import { buildStudyOllamaBytes } from '../src/server/ollama/helpers.js'
import {
	buildCompactCustodyManifest,
	buildCustodyAttempt,
	buildCustodyManifest,
	buildStudyCapacityManifest,
	buildStudyRubric,
	buildStudyDefinition,
	buildStudyProfile,
	buildStudyDaemonProvider,
	buildStudyRepetitionManifest,
	buildStudyScenario,
	buildOllamaCall,
	buildOllamaRow,
	buildOllamaStream,
	createOllamaReply,
	createStudyMeterFixture,
	OllamaReplyQueue,
	StudyLog,
	STUDY_OLLAMA_FIXTURE,
	STUDY_JUDGE_OPTIONS,
	STUDY_OLLAMA_OPTIONS,
	STUDY_OLLAMA_PARTIAL_ROW,
} from './setupStudy.js'
import {
	DISTRIBUTION_FORMATS,
	DISTRIBUTION_RESOLUTIONS,
	checkDistributionProject,
	filterDistributionEntries,
	readDistributionJSON,
	readDistributionOutput,
	runDistributionNode,
	runDistributionNpm,
	writeDistributionFile,
	writeDistributionProject,
} from './setupDistribution.js'
import { createScratch, destroyScratch, isRunning, readInventory } from '@orkestrel/test/server'
import {
	createTeardown,
	requireValue,
	resolveRoot,
	waitForCondition,
	waitForEvent,
} from '@orkestrel/test'
import { fork, spawn, spawnSync } from 'node:child_process'
import {
	appendFileSync,
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { appendFile, mkdir, open as openFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { createRequire, isBuiltin } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'
import { mergeOverride, peers, srcCore, srcServer } from '../vite.config.js'
import binConfig from '../configs/src/vite.bin.config.js'
import { outputBoundary, resolveExternal } from '../configs/helpers.js'
import { encodeStudyJSON, hashStudyBytes } from '../src/server/helpers.js'
import { parseStudyProfile } from '../src/core/parsers.js'
import { buildStudySchedule } from '../src/core/helpers.js'
import { STUDY_ROLES } from '../src/core/constants.js'
import {
	isStudyCharge,
	isStudyEvidence,
	isStudyFrame,
	isStudyIdentity,
	isStudyProcessFailure,
	isStudyTrial,
} from '../src/server/processes/validators.js'
import { StudyTask } from '../src/server/processes/StudyTask.js'
import {
	buildStudyExchangeDeclaration,
	computeStudyBundleDigest,
	drainStudyChild,
	resolveStudyInstrument,
	terminateStudyChild,
} from '../src/server/processes/helpers.js'
import { ArtifactLoader } from '../src/server/artifacts/ArtifactLoader.js'
import { relocateArtifactPath } from '../src/server/artifacts/helpers.js'
import { StudyChannel } from '../src/server/processes/StudyChannel.js'
import { StudyCommand } from '../src/server/commands/StudyCommand.js'
import { STUDY_TASK_DURATION, STUDY_WORKER_OPERATION } from '../src/server/processes/constants.js'
import { STUDY_LAUNCH_BYTES } from '../src/server/launchers/constants.js'
import { createStudyInstall } from '../src/server/launchers/factories.js'
import { StudyInstall } from '../src/server/launchers/StudyInstall.js'
import {
	buildStudyFreezeOptions,
	collectStudyEvidence,
	readStudyClosure,
	resolveStudyProfile,
} from '../src/server/commands/helpers.js'
import { StudyResultStore } from '../src/server/stores/StudyResultStore.js'
import { StudyAssessmentStore } from '../src/server/stores/StudyAssessmentStore.js'
import { StudyExchangeSink } from '../src/server/stores/StudyExchangeSink.js'
import {
	buildStudyPacket,
	computeStudyPacketDigest,
	projectStudyExchangeIdentity,
	buildStudyPacketLinks,
	computeStudySealId,
	readStudyResult,
	readStudyExchanges,
	readStudyExchangeRows,
	scanStudyExecution,
} from '../src/server/stores/helpers.js'

/** Moves fixture package manifests and built bytes beneath a consumer's node_modules.
 * @remarks A root installed beneath `node_modules` keeps its nesting there, so two installed
 * copies of one package name stay distinct roots; any other root moves to its package name.
 * @param scratch - The consumer holding its profile and built runtime.
 * @param entry - The built Study executable before relocation.
 * @returns The nested Study executable, with the consumer root admitted first.
 */
export function nestStudyConsumer(scratch: ScratchInterface, entry: string): string {
	const profile = parseStudyProfile(
		parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
	)
	const roots = [...new Set([...profile.roots, dirname(dirname(dirname(entry)))])]
	const moves = roots.map((root) => {
		const manifest = readFileSync(join(root, 'package.json'), 'utf8')
		const value = parseJSON(manifest)
		if (!isRecord(value) || typeof value.name !== 'string')
			throw new Error('Missing fixture package name')
		const installed = root.indexOf(`${sep}node_modules${sep}`)
		const target = join(
			scratch.path,
			'node_modules',
			...(installed < 0
				? value.name.split('/')
				: root.slice(installed + `${sep}node_modules${sep}`.length).split(sep)),
		)
		mkdirSync(target, { recursive: true })
		cpSync(join(root, 'package.json'), join(target, 'package.json'))
		cpSync(join(root, 'dist'), join(target, 'dist'), { recursive: true })
		return { root, target }
	})
	scratch.write(
		'package.json',
		JSON.stringify({ name: 'replay-consumer', version: '1.0.0', type: 'module' }),
	)
	scratch.write('dist/index.js', 'export const consumer = true\n')
	const selections = new Map(
		[
			profile.agent,
			profile.subject,
			...(profile.provider === undefined ? [] : [profile.provider.entry]),
			entry,
		].map((path) => {
			const move = moves.find(({ root }) => path.startsWith(root + sep))
			if (move === undefined) throw new Error('Missing nested fixture selection')
			return [path, join(move.target, relative(move.root, path))]
		}),
	)
	scratch.write(
		'studies/files/profiles/local.json',
		JSON.stringify({
			...profile,
			agent: selections.get(profile.agent),
			subject: selections.get(profile.subject),
			roots: [scratch.path, ...moves.map(({ target }) => target)],
			...(profile.provider === undefined
				? {}
				: { provider: { ...profile.provider, entry: selections.get(profile.provider.entry) } }),
		}),
	)
	return requireValue(selections.get(entry))
}

/** Records an open trial through the actual command, worker, and protocol fixture.
 * @param nested - If true, places admitted packages beneath a consumer root listed first.
 * @param triage - If true, dispatches System One on both goals; if false, retains the generation control.
 * @returns The sealed recording and resources released by close.
 */
export async function createStudyReplayFixture(
	nested = false,
	triage = false,
	qualified = false,
): Promise<StudyReplayFixture> {
	const scratch = createStudyConsumer()
	const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
	const server = await createOllamaFixture({ ...STUDY_OLLAMA_FIXTURE, reply: createOllamaReply() })
	try {
		const subject = await buildStudyLibrary(
			library,
			resolve('src/server/ollama/StudyOllamaTransport.ts'),
		)
		writeStudyRecordingConsumer(scratch, server.url, subject, true, triage)
		const original = parseStudyProfile(
			parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
		)
		if (!isRecord(original.settings) || !isRecord(original.settings.metadata))
			throw new Error('Missing recording settings')
		const recorded = join(scratch.path, 'baseline')
		if (qualified) {
			const definition = parseJSON(scratch.read('studies/assessment/study.json') ?? '')
			if (!isRecord(definition)) throw new Error('Missing recording definition')
			scratch.write(
				'studies/quality/study.json',
				JSON.stringify({ ...definition, name: 'quality', purpose: 'quality' }),
			)
			scratch.write(
				'studies/quality/rubric.json',
				requireValue(scratch.read('studies/assessment/rubric.json')),
			)
		}
		scratch.write(
			'studies/files/profiles/local.json',
			JSON.stringify({
				...original,
				// The trial deadline runs from the worker fork, whose start costs seconds under a contended suite.
				bounds: {
					request: { ...original.bounds.request, duration: 10000 },
					goal: { ...original.bounds.goal, duration: 30000 },
					trial: { ...original.bounds.trial, duration: 40000 },
					series: { ...original.bounds.series, duration: 120000 },
				},
				record: { bytes: 65536, calls: 3, duration: 15000 },
				settings: { ...original.settings, metadata: { ...original.settings.metadata, calls: 8 } },
				...(qualified ? { qualification: recorded } : {}),
			}),
		)
		const built = await buildStudyCLI(scratch)
		const entry = nested ? nestStudyConsumer(scratch, built) : built
		const command = new StudyCommand({ root: scratch.path, entry })
		await command.execute(
			['execute', 'assessment', '--out', recorded],
			new AbortController().signal,
		)
		const result = await readStudyResult(recorded)
		if (result.status !== 'sealed') throw new Error('Replay fixture did not seal')
		const trial = requireValue(result.manifest.schedule[0])
		const history = await readStudyExchanges(result, trial.id)
		const profile = parseStudyProfile(
			parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
		)
		return {
			scratch,
			entry,
			command,
			server,
			recorded,
			result,
			history,
			profile,
			close: async () => {
				await server.destroy()
				library.destroy()
				scratch.destroy()
			},
		}
	} catch (error) {
		await server.destroy()
		library.destroy()
		scratch.destroy()
		throw error
	}
}

/** Names the capacity result a closure fixture's relative qualification selects from the consumer root. */
export const STUDY_CLOSURE_QUALIFICATION = 'tmp/studies/capacity'

/** Holds the text a closure fixture's declared package exports, which its adapter writes into each judgment reason. */
export const STUDY_CLOSURE_LABEL = 'declared'

/** Names the rubric a closure fixture grades with, relative to a consumer or closure root. */
export const STUDY_CLOSURE_RUBRIC = 'studies/assessment/rubric.json'

/** Freezes a consumer into two capacity closures and a quality closure and executes the capacity study under the first.
 * @remarks
 * The Study runtime declares the `study-dep` package, the profile admits it, and the adapter imports
 * it, so a grade loads it from the grading install's own roots. The profile names its qualification
 * by the relative {@link STUDY_CLOSURE_QUALIFICATION} path, and the capacity result sits there.
 * @returns The three verified closure publications, the sealed capacity result, and its teardown.
 */
export async function createStudyClosureFixture(): Promise<StudyClosureFixture> {
	const scratch = createStudyConsumer()
	try {
		const entry = await buildStudyCLI(scratch)
		scratch.write(
			'runtime/package.json',
			JSON.stringify({
				name: '@orkestrel/study',
				version: '0.0.0-runtime',
				type: 'module',
				dependencies: { 'study-dep': '1.0.0' },
			}),
		)
		scratch.write(
			'node_modules/study-dep/package.json',
			JSON.stringify({
				name: 'study-dep',
				version: '1.0.0',
				type: 'module',
				main: 'dist/index.js',
			}),
		)
		scratch.write(
			'node_modules/study-dep/dist/index.js',
			`export const label = ${JSON.stringify(STUDY_CLOSURE_LABEL)}\n`,
		)
		const adapter = requireValue(scratch.read('studies/files/index.ts'))
		scratch.write(
			'studies/files/index.ts',
			`import {label} from 'study-dep'\n${adapter.replace("reason:'Retained file observation'", "reason:'Retained file observation by '+label")}`,
		)
		const profile = parseStudyProfile(
			parseJSON(requireValue(scratch.read('studies/files/profiles/local.json'))),
		)
		scratch.write(
			'studies/files/profiles/local.json',
			JSON.stringify({
				...profile,
				roots: [...profile.roots, join(scratch.path, 'node_modules', 'study-dep')],
				qualification: STUDY_CLOSURE_QUALIFICATION,
			}),
		)
		const definition = parseJSON(requireValue(scratch.read('studies/assessment/study.json')))
		if (!isRecord(definition)) throw new Error('Missing closure fixture definition')
		scratch.write(
			'studies/quality/study.json',
			JSON.stringify({ ...definition, name: 'quality', purpose: 'quality' }),
		)
		scratch.write('studies/quality/rubric.json', requireValue(scratch.read(STUDY_CLOSURE_RUBRIC)))
		const command = new StudyCommand({ root: scratch.path, entry })
		for (const [name, target] of [
			['first', 'assessment'],
			['second', 'assessment'],
			['quality', 'quality'],
		] as const)
			await command.execute(
				['freeze', target, '--profile', 'local', '--to', join(scratch.path, name)],
				new AbortController().signal,
			)
		await command.execute(
			[
				'execute',
				'assessment',
				'--profile',
				'local',
				'--closure',
				join(scratch.path, 'first'),
				'--out',
				STUDY_CLOSURE_QUALIFICATION,
			],
			new AbortController().signal,
		)
		const capacity = await readStudyResult(
			join(scratch.path, ...STUDY_CLOSURE_QUALIFICATION.split('/')),
		)
		if (capacity.status !== 'sealed') throw new Error('Closure fixture capacity did not seal')
		return {
			scratch,
			entry,
			command,
			first: readStudyClosure(join(scratch.path, 'first')),
			second: readStudyClosure(join(scratch.path, 'second')),
			quality: readStudyClosure(join(scratch.path, 'quality')),
			capacity,
			close: async () => {
				await destroyScratch(scratch)
			},
		}
	} catch (error) {
		await destroyScratch(scratch)
		throw error
	}
}

/** Records one goal on the dedicated fixture and grows only JSON declarations for continuation.
 * @param library - The built real Study transport.
 * @param triage - If true, records and extends System One requests; if false, retains the generation control.
 * @param owned - If true, the profile declares the dedicated daemon; if false, it declares none and records against an external fixture server.
 * @returns A sealed ancestor, the grown consumer, and ownership of its fixture resources.
 */
export async function createStudyContinuationFixture(
	library: string,
	triage = false,
	owned = true,
): Promise<StudyContinuationFixture> {
	const fixture = await createStudyDaemonFixture(library, 'normal', true, triage)
	const { scratch } = fixture
	const server = owned
		? undefined
		: await createOllamaFixture({ ...STUDY_OLLAMA_FIXTURE, reply: createOllamaReply() }).catch(
				async (error: unknown) => {
					await fixture.close()
					throw error
				},
			)
	try {
		const scenario = requireValue(scratch.read('studies/files/scenarios/first.json'))
		const rubric = requireValue(scratch.read('studies/assessment/rubric.json'))
		const definition = parseJSON(requireValue(scratch.read('studies/assessment/study.json')))
		if (!isRecord(definition)) throw new Error('Missing continuation definition')
		scratch.write(
			'studies/assessment/study.json',
			JSON.stringify({ ...definition, order: [['small']] }),
		)
		scratch.write(
			'studies/files/scenarios/first.json',
			JSON.stringify({ id: 'first', goals: [{ id: 'write', input: 'remember' }] }),
		)
		const criteria = parseJSON(rubric)
		if (!isRecord(criteria) || !isArray(criteria.criteria))
			throw new Error('Missing continuation rubric')
		scratch.write(
			'studies/assessment/rubric.json',
			JSON.stringify({
				...criteria,
				criteria: criteria.criteria.filter(
					(criterion) => isRecord(criterion) && criterion.goal === 'write',
				),
			}),
		)
		const adapter = requireValue(scratch.read('studies/files/index.ts'))
		scratch.write(
			'studies/files/index.ts',
			adapter
				.replace(
					'body: request.body',
					"body: goal.id === 'write' && process.env.STUDY_EXTENSION_CHANGE === 'body' ? request.body.replace('remember', 'Remember') : request.body",
				)
				.replace(
					'if (goal.id === exchanges.declaration.goals.at(-1))',
					"if (goal.id === 'write' && process.env.STUDY_EXTENSION_CHANGE === 'extra') await transport.fetch('agent', profile.provider.url + '/api/chat', { method: 'POST', body: profile.settings.requests[0].body })\n     if (goal.id === exchanges.declaration.goals.at(-1))",
				),
		)
		const { daemon: _daemon, ...external } = requireValue(fixture.profile.provider)
		const profile = {
			...fixture.profile,
			...(server === undefined ? {} : { provider: { ...external, url: server.url } }),
			record: { bytes: 65536, calls: 1, duration: 15000 },
		}
		scratch.write('studies/files/profiles/local.json', JSON.stringify(profile))
		const entry = await buildStudyCLI(scratch)
		const command = new StudyCommand({ root: scratch.path, entry })
		const recorded = join(scratch.path, 'baseline')
		await command.execute(
			['execute', 'assessment', '--out', recorded],
			new AbortController().signal,
		)
		const result = await readStudyResult(recorded)
		if (result.status !== 'sealed') throw new Error('Continuation ancestor did not seal')
		const history = await readStudyExchanges(result, requireValue(result.manifest.schedule[0]).id)
		scratch.write('studies/files/scenarios/first.json', scenario)
		scratch.write('studies/assessment/rubric.json', rubric)
		const variant = {
			...profile,
			record: { bytes: 131072, calls: 4, duration: 30000 },
			bounds: { ...profile.bounds, series: { ...profile.bounds.series, duration: 120000 } },
		}
		scratch.write('studies/files/profiles/local.json', JSON.stringify(variant))
		return {
			...fixture,
			url: server?.url ?? fixture.url,
			profile: variant,
			server,
			entry,
			command,
			recorded,
			result,
			history,
			async close() {
				await server?.destroy()
				await fixture.close()
			},
		}
	} catch (error) {
		await server?.destroy()
		await fixture.close()
		throw error
	}
}

/** Builds continuation admission controls from independently changed public declarations.
 * @param fixture - The grown consumer and its sealed ancestor.
 * @returns Each changed file paired with the bytes restored after its refusal.
 */
export function buildStudyContinuationRefusals(
	fixture: StudyContinuationFixture,
): readonly StudyContinuationRefusal[] {
	const { scratch, profile } = fixture
	const definition = parseJSON(requireValue(scratch.read('studies/assessment/study.json')))
	if (!isRecord(definition) || !isRecord(profile.settings))
		throw new Error('Missing continuation declarations')
	const { daemon: _daemon, ...provider } = requireValue(profile.provider)
	const { record: _record, ...unrecorded } = profile
	const rows = [
		{
			name: 'definition',
			path: 'studies/assessment/study.json',
			value: { ...definition, question: 'Changed question' },
		},
		{
			name: 'trial order',
			path: 'studies/assessment/study.json',
			value: { ...definition, order: [['small'], ['small']] },
		},
		{
			name: 'driver',
			path: 'studies/assessment/study.json',
			value: { ...definition, driver: 'absent' },
		},
		{
			name: 'equal horizon',
			path: 'studies/files/scenarios/first.json',
			value: { id: 'first', goals: [{ id: 'write', input: 'remember' }] },
		},
		{
			name: 'changed prior input',
			path: 'studies/files/scenarios/first.json',
			value: {
				id: 'first',
				goals: [
					{ id: 'write', input: 'Remember' },
					{ id: 'recall', input: 'recall' },
				],
			},
		},
		{
			name: 'changed prior goal',
			path: 'studies/files/scenarios/first.json',
			value: {
				id: 'first',
				goals: [
					{ id: 'different', input: 'remember' },
					{ id: 'recall', input: 'recall' },
				],
			},
		},
		{
			name: 'scenario identity',
			path: 'studies/files/scenarios/first.json',
			value: {
				id: 'different',
				goals: [
					{ id: 'write', input: 'remember' },
					{ id: 'recall', input: 'recall' },
				],
			},
		},
		{
			name: 'absent daemon',
			path: 'studies/files/profiles/local.json',
			value: { ...profile, provider },
		},
		{ name: 'absent recording', path: 'studies/files/profiles/local.json', value: unrecorded },
		{
			name: 'declared procedure',
			path: 'studies/files/profiles/local.json',
			value: { ...profile, settings: { ...profile.settings, procedure: [buildOllamaStep()] } },
		},
		{
			name: 'stale version',
			path: 'studies/files/profiles/local.json',
			value: { ...profile, settings: { ...profile.settings, version: 'different' } },
		},
		{
			name: 'models',
			path: 'studies/files/profiles/local.json',
			value: {
				...profile,
				provider: {
					...profile.provider,
					digest: { model: 'c'.repeat(64), judge: 'b'.repeat(64) },
					daemon: {
						...profile.provider?.daemon,
						models: [
							{ name: 'model', digest: 'c'.repeat(64) },
							{ name: 'judge', digest: 'b'.repeat(64) },
						],
					},
				},
			},
		},
		{
			name: 'configuration',
			path: 'studies/files/profiles/local.json',
			value: { ...profile, settings: { ...profile.settings, observe: true } },
		},
		{
			name: 'daemon environment',
			path: 'studies/files/profiles/local.json',
			value: {
				...profile,
				provider: {
					...profile.provider,
					daemon: {
						...profile.provider?.daemon,
						environment: { ...profile.provider?.daemon?.environment, OLLAMA_NUM_PARALLEL: '2' },
					},
				},
			},
		},
	]
	return [
		...rows.map((row) => ({
			name: row.name,
			path: row.path,
			original: requireValue(scratch.read(row.path)),
			changed: JSON.stringify(row.value),
		})),
		{
			name: 'content',
			path: 'studies/files/index.ts',
			original: requireValue(scratch.read('studies/files/index.ts')),
			changed: requireValue(scratch.read('studies/files/index.ts')) + ' ',
		},
	]
}

/** Retains an ancestor control through real result custody, with optional recording and completion.
 * @param fixture - The successful recording whose public evidence is copied.
 * @param name - The absent result directory beneath the fixture.
 * @param recorded - If true, retains a complete sidecar; if false, declares no recording.
 * @param declared - If true, declares the recorded execution as an exact procedure; if false, keeps it open.
 * @param sealed - If true, seals the result; if false, leaves interrupted custody.
 * @returns The independently readable result directory.
 */
export async function retainStudyContinuationSource(
	fixture: StudyContinuationFixture,
	name: string,
	recorded: boolean,
	declared: boolean,
	sealed = true,
): Promise<string> {
	const directory = join(fixture.scratch.path, name)
	const { record: _record, ...original } = fixture.result.manifest
	const manifest = {
		...original,
		id: `${original.id}-${name}`,
		...(recorded ? { record: fixture.history.declaration.record } : {}),
	}
	const store = new StudyResultStore({ directory, manifest })
	await store.create()
	for (const trial of manifest.schedule) {
		const rows = readStudyExchangeRows(
			Buffer.from(
				requireValue(fixture.scratch.read(`baseline/execution/trials/${trial.id}/exchanges.jsonl`)),
			),
		)
		const attempt = requireValue(
			fixture.history.exchanges.find((pair) => pair.attempt.stage === 'execution'),
		).attempt
		const declaration = {
			...fixture.history.declaration,
			...(declared
				? {
						procedure: [
							{
								admission: 'exact' as const,
								ordinal: 1,
								goal: 'write',
								role: 'agent' as const,
								path: '/api/chat' as const,
								body: Buffer.from(attempt.body, 'base64').toString(),
								input: attempt.digest,
								policy: {
									model: 'model',
									options: { num_ctx: 8192, num_predict: 8 },
									think: false,
									strict: false,
									length: false,
								},
							},
						],
					}
				: {}),
		}
		if (recorded) await store.exchanges(trial, declaration)
		const sink = await store.start(trial)
		const evidence = requireValue(
			fixture.scratch.read(`baseline/execution/trials/${trial.id}/evidence.jsonl`),
		)
			.split(/\r\n|\n/)
			.filter(Boolean)
			.map((line) => parseJSON(line))
		for (const row of evidence) {
			if (!isStudyEvidence(row)) throw new Error('Invalid continuation source evidence')
			await sink.append(row)
		}
		if (recorded)
			await writeFile(
				join(directory, 'execution', 'trials', trial.id, 'exchanges.jsonl'),
				[declaration, ...rows.slice(1)].map((row) => JSON.stringify(row) + '\n').join(''),
			)
		await store.finish(
			requireValue(fixture.result.attempts.find((candidate) => candidate.trial.id === trial.id)),
		)
	}
	if (sealed) await store.seal()
	return directory
}

/** Names replay request changes with independently known cursor outcomes. */
export const STUDY_REPLAY_DIVERGENCE_CASES = Object.freeze([
	'same-length',
	'longer',
	'extra',
	'early',
] as const)

/** Names the version the recorded exchange journal's `/api/version` replies report. */
export const STUDY_OLLAMA_VERSION = '0.40.3'

/** Builds a declared complete exchange journal without using the production reader.
 * @param trial - The scheduled trial identity.
 * @param captured - If true, declares capture admission; if false, declares exact bytes.
 * @param record - The trial's complete recording bounds.
 * @returns The declaration, paired exchanges and completion.
 */
export function buildStudyExchangeRows(
	trial = 'r1-first-small',
	captured = false,
	record: StudyRecord = { bytes: 32768, calls: 256, duration: 15000 },
): readonly StudyExchangeRow[] {
	const policy = {
		model: 'model',
		options: { num_ctx: 32, num_predict: 8 },
		think: false,
		strict: false,
		length: false,
	}
	const body = JSON.stringify({
		model: 'model',
		messages: [{ role: 'user', content: 'remember' }],
		stream: true,
		think: false,
		options: policy.options,
	})
	const declaration: StudyExchangeDeclaration = {
		phase: 'declaration',
		trial,
		models: { model: { name: 'model', digest: 'a'.repeat(64) } },
		metadata: { calls: 6, bytes: 65536, duration: 5000 },
		record,
		goals: ['write', 'read'],
		configuration: 'c'.repeat(64),
		procedure: [
			captured
				? {
						admission: 'capture',
						ordinal: 1,
						goal: 'write',
						role: 'agent',
						path: '/api/chat',
						policy,
						bytes: Buffer.byteLength(body),
					}
				: {
						admission: 'exact',
						ordinal: 1,
						goal: 'write',
						role: 'agent',
						path: '/api/chat',
						policy,
						body,
						input: hashStudyBytes(Buffer.from(body)),
					},
		],
		maintenance: [],
	}
	const identities: readonly StudyExchangeIdentity[] = [
		{
			ordinal: 1,
			goal: 'write',
			role: 'metadata',
			path: '/api/version',
			method: 'GET',
			stage: 'preflight',
		},
		{
			ordinal: 2,
			goal: 'write',
			role: 'metadata',
			path: '/api/tags',
			method: 'GET',
			stage: 'preflight',
		},
		{
			ordinal: 3,
			goal: 'write',
			role: 'metadata',
			path: '/api/show',
			method: 'POST',
			stage: 'preflight',
		},
		{
			ordinal: 4,
			goal: 'write',
			role: 'agent',
			path: '/api/chat',
			method: 'POST',
			stage: 'execution',
			step: 1,
		},
		{
			ordinal: 5,
			goal: 'read',
			role: 'metadata',
			path: '/api/version',
			method: 'GET',
			stage: 'postflight',
		},
		{
			ordinal: 6,
			goal: 'read',
			role: 'metadata',
			path: '/api/tags',
			method: 'GET',
			stage: 'postflight',
		},
		{
			ordinal: 7,
			goal: 'read',
			role: 'metadata',
			path: '/api/show',
			method: 'POST',
			stage: 'postflight',
		},
	]
	return [
		declaration,
		...identities.flatMap((identity): readonly StudyExchangeRow[] => {
			const request =
				identity.stage === 'execution'
					? body
					: identity.path === '/api/show'
						? JSON.stringify({ model: 'model' })
						: ''
			const reply =
				identity.path === '/api/version'
					? JSON.stringify({ version: STUDY_OLLAMA_VERSION })
					: identity.path === '/api/tags'
						? JSON.stringify({ models: [{ name: 'model', digest: 'a'.repeat(64) }] })
						: identity.path === '/api/show'
							? JSON.stringify({
									capabilities: ['completion'],
									model_info: { 'general.architecture': 'llama', 'llama.context_length': 8192 },
								})
							: buildOllamaRow({ content: 'remember' })
			const bytes = buildStudyOllamaBytes(Buffer.from(reply))
			return [
				{ ...identity, phase: 'attempt', ...buildStudyOllamaBytes(Buffer.from(request)) },
				{
					...identity,
					phase: 'response',
					status: 200,
					headers: [['content-type', 'application/json']],
					chunks: [bytes.size],
					...bytes,
				},
			]
		}),
		{ phase: 'complete', count: identities.length },
	]
}

/** Builds independent open rows with ordered goals and configurable real sidecar load.
 * @param trial - The trial identity.
 * @param record - The sidecar bounds.
 * @param count - The execution population; Default: 3.
 * @param filler - Request and reply filler bytes; Default: 0.
 * @returns A complete open journal over the fixture's protocol bytes.
 */
export function buildOpenStudyExchangeRows(
	trial = 'r1-first-small',
	record: StudyRecord = { bytes: 32768, calls: 256, duration: 15000 },
	count = 3,
	filler = 0,
): readonly StudyExchangeRow[] {
	const rows = buildStudyExchangeRows(trial, false, record)
	const head = rows[0]
	const request = rows.find((row) => row.phase === 'attempt' && row.stage === 'execution')
	const response = rows.find((row) => row.phase === 'response' && row.stage === 'execution')
	if (
		head?.phase !== 'declaration' ||
		request?.phase !== 'attempt' ||
		response?.phase !== 'response'
	)
		throw new Error('Missing independent row fixture')
	const { procedure: _procedure, ...declaration } = head
	const body =
		filler === 0
			? Buffer.from(request.body, 'base64')
			: Buffer.from(
					JSON.stringify({
						model: 'model',
						prompt: 'x'.repeat(filler),
						options: { num_ctx: 32, num_predict: 8 },
						stream: true,
						think: false,
					}),
				)
	const reply =
		filler === 0
			? Buffer.from(response.body, 'base64')
			: Buffer.from(buildOllamaRow({ content: 'x'.repeat(filler * 3) }))
	return [
		declaration,
		...rows.filter(
			(row) => (row.phase === 'attempt' || row.phase === 'response') && row.stage === 'preflight',
		),
		...Array.from({ length: count }, (_entry, index): readonly StudyExchangeRow[] => {
			const identity: StudyExchangeIdentity = {
				...projectStudyExchangeIdentity(request),
				ordinal: index + 4,
				step: index + 1,
				goal: index === 0 ? 'write' : 'read',
				role: 'agent',
			}
			return [
				{ ...identity, phase: 'attempt', ...buildStudyOllamaBytes(body) },
				{
					...identity,
					phase: 'response',
					...buildStudyOllamaBytes(reply),
					status: 200,
					headers: response.headers,
					chunks: [reply.length],
				},
			]
		}).flat(),
		...rows.flatMap((row): readonly StudyExchangeRow[] =>
			(row.phase === 'attempt' || row.phase === 'response') && row.stage === 'postflight'
				? [{ ...row, ordinal: row.ordinal + count - 1 }]
				: [],
		),
		{ phase: 'complete', count: count + 6 },
	]
}

/** Produces malformed journals while preserving their otherwise valid independent control.
 * @param rows - The valid declaration and ordered population.
 * @param mutation - The precise refused condition.
 * @returns Exact JSONL bytes, with framing omitted only for the partial case.
 */
export function mutateStudyExchangeRows(
	rows: readonly StudyExchangeRow[],
	mutation: StudyExchangeMutation,
): Uint8Array {
	const attempt = rows.find((row) => row.phase === 'attempt')
	const response = rows.find((row) => row.phase === 'response')
	if (attempt === undefined || response === undefined)
		throw new Error('Missing exchange fixture pair')
	const selected =
		mutation === 'goals' ||
		mutation === 'record' ||
		mutation === 'outside-goal' ||
		mutation === 'backward-goal' ||
		mutation === 'postflight-goal' ||
		mutation === 'count' ||
		mutation === 'failed'
			? rows.map((row): StudyExchangeRow => {
					if (row.phase === 'declaration')
						return mutation === 'goals'
							? { ...row, goals: row.goals.map((goal) => (goal === 'read' ? 'other' : goal)) }
							: mutation === 'record'
								? { ...row, record: { ...row.record, calls: row.record.calls + 1 } }
								: row
					if (row.phase === 'complete')
						return mutation === 'count' ? { ...row, count: row.count - 1 } : row
					if (mutation === 'failed' && row.phase === 'response' && row.stage === 'execution')
						return {
							...projectStudyExchangeIdentity(row),
							phase: 'failure',
							reason: 'Fixture refusal',
						}
					return {
						...row,
						goal:
							mutation === 'goals' && row.goal === 'read'
								? 'other'
								: mutation === 'outside-goal' && row.stage === 'execution'
									? 'outside'
									: mutation === 'backward-goal' && row.step === 3
										? 'write'
										: mutation === 'postflight-goal' && row.stage === 'postflight'
											? 'write'
											: row.goal,
					}
				})
			: mutation === 'missing-response'
				? rows.filter((row) => row.phase !== 'response' || row.stage !== 'execution')
				: mutation === 'missing-metadata'
					? rows.filter((row) => row.phase !== 'response' || row.ordinal !== 2)
					: mutation === 'duplicate'
						? [rows[0], attempt, ...rows.slice(1)]
						: mutation === 'orphan'
							? [rows[0], response, ...rows.slice(1)]
							: mutation === 'open'
								? rows.slice(0, -2)
								: mutation === 'incomplete'
									? rows.filter((row) => row.phase !== 'complete')
									: mutation === 'reversed'
										? [
												rows[0],
												...rows
													.slice(1, -1)
													.reduce<ReadonlyArray<readonly StudyExchangeRow[]>>(
														(pairs, _row, index) =>
															index % 2 === 0
																? [...pairs, rows.slice(index + 1, index + 3)]
																: pairs,
														[],
													)
													.toReversed()
													.flat(),
												rows.at(-1),
											]
										: mutation === 'altered'
											? rows.map((row) =>
													row.phase === 'response' && row.stage === 'execution'
														? { ...row, body: Buffer.from('changed').toString('base64') }
														: row,
												)
											: rows
	return Buffer.from(
		selected.map((row) => JSON.stringify(row)).join('\n') + (mutation === 'partial' ? '' : '\n'),
	)
}

/** Builds a replay history from independent fixture bytes, without the strict reader.
 * @param captured - If true, declares capture admission; if false, declares exact bytes.
 * @returns A complete fixture with a pinned serialized file identity.
 */
export function buildStudyExchangeHistory(captured = false): StudyExchangeHistory {
	const rows = buildStudyExchangeRows('r1-first-small', captured)
	const declaration = rows[0]
	const completion = rows.at(-1)
	if (declaration?.phase !== 'declaration' || completion?.phase !== 'complete')
		throw new Error('Invalid fixture boundary')
	return {
		seal: 'b'.repeat(64),
		file: {
			path: `trials/${declaration.trial}/exchanges.jsonl`,
			bytes: mutateStudyExchangeRows(rows, 'complete').length,
			digest: hashStudyBytes(mutateStudyExchangeRows(rows, 'complete')),
		},
		declaration,
		completion,
		exchanges: rows.flatMap((row, index) => {
			const response = rows[index + 1]
			return row.phase === 'attempt' && response?.phase === 'response'
				? [{ attempt: row, response }]
				: []
		}),
	}
}

/** Reverses paired identities and repins the physical bytes while retaining the original declaration.
 * @returns An internally paired, renumbered but declaratively reordered replay control.
 */
export function buildReversedStudyHistory(): StudyExchangeHistory {
	const history = buildStudyExchangeHistory()
	const exchanges = [...history.exchanges].reverse().map((pair, index) => ({
		attempt: { ...pair.attempt, ordinal: index + 1 },
		response: { ...pair.response, ordinal: index + 1 },
	}))
	const bytes = Buffer.from(
		[
			history.declaration,
			...exchanges.flatMap((pair) => [pair.attempt, pair.response]),
			history.completion,
		]
			.map((row) => JSON.stringify(row) + '\n')
			.join(''),
	)
	return {
		...history,
		exchanges,
		file: { ...history.file, bytes: bytes.length, digest: hashStudyBytes(bytes) },
	}
}

/** Writes a protocol-faithful worker peer that retains its exact opening declaration.
 * @param scratch - The owned peer and receipt directory.
 * @returns The peer entry for a real process driver.
 */
export function writeStudyPreparationPeer(scratch: ScratchInterface): string {
	return scratch.write(
		'preparation-peer.cjs',
		`const fs = require('node:fs')
process.on('message', frame => {
 if (frame.operation === 'open') { fs.writeFileSync(${JSON.stringify(join(scratch.path, 'worker-opening.json'))}, JSON.stringify(frame.value)); process.send({id:frame.id, operation:'reply', value:{pid:process.pid, ...frame.value.identity}}) }
 if (frame.operation === 'close') process.send({id:frame.id, operation:'reply', value:true})
})`,
	)
}

/** Retains independent complete trial evidence with a selectable sidecar refusal control.
 * @param directory - The absent owned result directory.
 * @param mutation - The sidecar mutation; Default: complete.
 * @param recorded - If true, declares and reserves recording; if false, leaves the sidecar unrequested.
 * @param sidecar - If true, writes sidecars; if false, leaves them missing.
 * @param open - If true, retains an open sequence; if false, retains the declared control.
 * @returns The real store and manifest after every trial has terminated.
 */
export async function retainStudyExchangeFixture(
	directory: string,
	mutation: StudyExchangeMutation = 'complete',
	recorded = true,
	sidecar = true,
	open = false,
): Promise<StudyExchangeCustodyFixture> {
	const manifest = {
		...buildCompactCustodyManifest(),
		...(recorded ? { record: { bytes: 16384, calls: 256, duration: 15000 } } : {}),
	}
	const store = new StudyResultStore({ directory, manifest })
	await store.create()
	for (const trial of manifest.schedule) {
		const rows = open
			? buildOpenStudyExchangeRows(trial.id, manifest.record)
			: buildStudyExchangeRows(trial.id, false, manifest.record)
		const declaration = rows[0]
		if (declaration?.phase !== 'declaration') throw new Error('Missing fixture declaration')
		if (recorded) await store.exchanges(trial, declaration)
		const sink = await store.start(trial)
		for (const row of rows) {
			if (row.phase === 'attempt' || row.phase === 'response')
				await sink.append({
					event: row.phase === 'attempt' ? 'dispatch' : 'wire',
					goal: row.goal,
					value: { ordinal: row.ordinal, role: row.role, path: row.path },
				})
		}
		if (sidecar)
			await writeFile(
				join(directory, 'execution', 'trials', trial.id, 'exchanges.jsonl'),
				mutateStudyExchangeRows(rows, mutation),
			)
		await store.finish(buildCustodyAttempt(manifest, trial))
	}
	return { store, manifest, directory }
}

/** Writes a real transport consumer whose captured model request can replay in a fresh worker.
 * @param scratch - The owned consumer fixture.
 * @param origin - The loopback Ollama peer.
 * @param library - The built real Study server library admitted as the subject.
 * @param open - If true, declares an open role sequence; if false, keeps the capture-step control.
 * @param triage - If true, replaces the open sequence's calls other than the recall goal's agent call with System One calls.
 */
export function writeStudyRecordingConsumer(
	scratch: ScratchInterface,
	origin: string,
	library: string,
	open = false,
	triage = false,
): void {
	writeStudyConsumer(scratch)
	const original = parseJSON(scratch.read('studies/files/profiles/local.json') ?? '')
	if (!isRecord(original)) throw new Error('Missing recording profile')
	const bounds = {
		request: { duration: 3000, calls: 1, tokens: 8176, bytes: 4096 },
		goal: { duration: 5000, calls: 2, tokens: 16384, bytes: 8192 },
		trial: { duration: 10000, calls: 4, tokens: 32768, bytes: 32768 },
		series: { duration: 20000, calls: 8, tokens: 65536, bytes: 131072 },
	}
	const policy = {
		model: 'model',
		options: { num_ctx: 8192, num_predict: 8 },
		think: false,
		strict: false,
		length: false,
	}
	const body = JSON.stringify({
		model: 'model',
		messages: [{ role: 'user', content: 'remember' }],
		stream: true,
		think: false,
		options: policy.options,
	})
	const judge = {
		...policy,
		model: 'judge',
		options: { ...policy.options, num_predict: 1 },
		length: true,
	}
	const recall = {
		goal: 'recall',
		role: 'agent',
		body: JSON.stringify({
			model: 'model',
			stream: true,
			think: false,
			options: policy.options,
			messages: [{ role: 'user', content: 'summarize café 🦉' }],
		}),
	}
	const requests = [
		{ goal: 'write', role: 'agent', body },
		recall,
		{
			goal: 'recall',
			role: 'judge',
			body: JSON.stringify({
				model: 'judge',
				stream: false,
				raw: true,
				logprobs: true,
				options: judge.options,
				prompt: 'A\r\n🦉',
			}),
		},
	]
	scratch.write(
		'studies/files/profiles/local.json',
		JSON.stringify({
			...original,
			bounds,
			room: { ...buildStudyProfile().room, context: 8192, output: 8 },
			subject: library,
			roots: [
				...(isArray(original.roots) ? original.roots : []),
				dirname(dirname(library)),
				...collectStudyRoots(['@orkestrel/ollama']),
			],
			provider: {
				entry: resolveStudyEntry('@orkestrel/ollama'),
				url: origin,
				model: 'model',
				...(triage ? { triage: 'decision' } : open ? { judge: 'judge' } : {}),
				digest: {
					model: 'a'.repeat(64),
					...(triage ? { triage: 'c'.repeat(64) } : open ? { judge: 'b'.repeat(64) } : {}),
				},
			},
			record: { bytes: 32768, calls: 256, duration: 15000 },
			settings: {
				metadata: { calls: open ? 16 : 8, bytes: 65536, duration: 5000 },
				...(open
					? {
							roles: {
								agent: policy,
								...(triage ? { triage: { model: 'decision', tokens: 128 } } : { judge }),
							},
							requests: triage
								? requests.map((request) =>
										request === recall
											? request
											: {
													goal: request.goal,
													role: 'triage',
													body: JSON.stringify({
														model: 'decision',
														state: request.goal,
														questions: {},
													}),
												},
									)
								: requests,
						}
					: {
							procedure: [
								{
									admission: 'capture',
									ordinal: 1,
									goal: 'write',
									role: 'agent',
									path: '/api/chat',
									policy,
									bytes: Buffer.byteLength(body),
								},
							],
						}),
				body,
			},
		}),
	)
	scratch.write(
		'studies/files/scenarios/first.json',
		JSON.stringify({
			id: 'first',
			goals: [
				{ id: 'write', input: 'remember' },
				...(open ? [{ id: 'recall', input: 'recall' }] : []),
			],
		}),
	)
	scratch.write(
		'studies/assessment/rubric.json',
		JSON.stringify({
			version: '1',
			criteria: [
				{
					id: 'first-write',
					scenario: 'first',
					goal: 'write',
					method: 'state',
					critical: true,
					assertion: { equals: 'remember' },
				},
				...(open
					? [
							{
								id: 'first-recall',
								scenario: 'first',
								goal: 'recall',
								method: 'state',
								critical: true,
								assertion: { equals: 'recall' },
							},
						]
					: []),
			],
		}),
	)
	scratch.write(
		'studies/files/index.ts',
		`import { appendFileSync } from 'node:fs'
export function createStudyAdapter() { return {
 validate() { appendFileSync(${JSON.stringify(join(scratch.path, 'validations.log'))}, String(process.pid) + '\\n') },
 driver({ subject, provider, profile, exchanges, replay }) { return { async open(trial, signal) {
  appendFileSync(${JSON.stringify(join(scratch.path, 'workers.log'))}, String(process.pid) + '\\n')
  const transport = new subject.StudyOllamaTransport({ url: profile.provider.url, room: profile.room, limit: profile.bounds.request, models: { model: { name: profile.provider.model, digest: profile.provider.digest.model }, ...(profile.provider.judge === undefined ? {} : { judge: { name: profile.provider.judge, digest: profile.provider.digest.judge } }), ...(profile.provider.triage === undefined ? {} : { triage: { name: profile.provider.triage, digest: profile.provider.digest.triage } }) }, roles: profile.settings.roles ?? { agent: profile.settings.procedure[0].policy }, metadata: profile.settings.metadata, exchanges, signal, observe: false, extract: provider.extractMetrics, ...(replay === undefined ? {} : { replay }) })
  return {
   async execute(goal, context) {
    transport.prepare({ goal: goal.id, context })
    try {
     if (goal.id === exchanges.declaration.goals[0]) await transport.verify()
     const values = []
     for (const request of (profile.settings.requests ?? [{ goal: 'write', role: 'agent', body: profile.settings.body }]).filter(request => request.goal === goal.id)) {
      const response = await transport.fetch(request.role, profile.provider.url + (request.role === 'triage' ? '/v1/systemone' : request.role === 'judge' ? '/api/generate' : '/api/chat'), { method: 'POST', body: request.body })
      const text = await response.text()
      const row = JSON.parse(text.trim())
      values.push(request.role === 'triage' ? JSON.stringify(row.answers) : row.message?.content ?? row.response)
     }
     if (goal.id === exchanges.declaration.goals.at(-1)) await transport.verify()
     transport.check()
     const value = values.join('\\n')
     return { value, partial: false }
    } finally { transport.clear() }
   },
   async close() { await transport.close() }
  }
 } } },
 grade() { return [] }
} }
`,
	)
}

/** Names the version the protocol daemon reports until its version file names another. */
export const STUDY_DAEMON_VERSION = 'fixture-version'

/** Names a later version a test writes to the protocol daemon's version file, as after an update. */
export const STUDY_DAEMON_NEXT_VERSION = 'fixture-next'

/** Names the file beside the daemon's pid file whose text, when present, the daemon reports as its version. */
export const STUDY_DAEMON_VERSION_FILE = 'daemon.version'

/** Creates an execution consumer with a dedicated protocol daemon and declared process receipts.
 * @param library - The built real Study transport.
 * @param mode - The protocol outcome to exercise.
 * @param open - If true, records the write and recall agent calls without declared steps; if false, keeps the capture control.
 * @param triage - If true, pins and unloads the System One model and dispatches its requests.
 * @returns The owned consumer; close releases only its recorded fixture processes.
 */
export async function createStudyDaemonFixture(
	library?: string,
	mode = 'normal',
	open = false,
	triage = false,
): Promise<StudyDaemonFixture> {
	const scratch = createStudyConsumer()
	try {
		const port = createPortServer()
		await new Promise<void>((fulfill) => port.listen(0, '127.0.0.1', fulfill))
		const address = port.address()
		if (address === null || typeof address === 'string') throw new Error('Missing dedicated port')
		const url = `http://127.0.0.1:${address.port}`
		await new Promise<void>((fulfill, reject) =>
			port.close((error) => (error ? reject(error) : fulfill())),
		)
		writeStudyRecordingConsumer(
			scratch,
			url,
			library ??
				(await buildStudyLibrary(scratch, resolve('src/server/ollama/StudyOllamaTransport.ts'))),
			open,
			triage,
		)
		const original = parseJSON(scratch.read('studies/files/profiles/local.json') ?? '')
		if (!isRecord(original) || !isRecord(original.provider) || !isRecord(original.settings))
			throw new Error('Missing daemon consumer profile')
		const profile = parseStudyProfile({
			...original,
			settings: {
				...original.settings,
				...(open && isArray(original.settings.requests)
					? {
							requests: original.settings.requests.filter(
								(request) => isRecord(request) && request.role !== 'judge',
							),
						}
					: {}),
				metadata: { calls: 16, bytes: 65536, duration: 20000 },
			},
			bounds: {
				request: { duration: 10000, calls: 1, tokens: 8176, bytes: 4096 },
				goal: { duration: 20000, calls: 2, tokens: 16384, bytes: 8192 },
				trial: { duration: 40000, calls: 4, tokens: 32768, bytes: 32768 },
				series: { duration: 80000, calls: 16, tokens: 131072, bytes: 262144 },
			},
			provider: {
				...original.provider,
				...(triage ? { triage: 'decision' } : { judge: 'judge' }),
				digest: {
					model: 'a'.repeat(64),
					...(triage ? { triage: 'c'.repeat(64) } : { judge: 'b'.repeat(64) }),
				},
				daemon: {
					executable: realpathSync(process.execPath),
					environment: {
						NODE_OPTIONS: `--import=${pathToFileURL(resolve('tests/src/server/commands/fixtures/daemon.mjs')).href}`,
						ollama_host: '127.0.0.1:1',
						STUDY_DAEMON_MODE: mode,
						STUDY_DAEMON_PID: join(scratch.path, 'daemon.pid'),
						STUDY_DAEMON_RUNNER: join(scratch.path, 'runner.pid'),
						STUDY_DAEMON_REQUESTS: join(scratch.path, 'daemon-requests.jsonl'),
						STUDY_DAEMON_EVIDENCE: join(
							scratch.path,
							mode === 'normal' ? 'live' : 'result',
							'execution',
							'trials',
						),
					},
					models: [
						{ name: 'model', digest: 'a'.repeat(64) },
						triage
							? { name: 'decision', digest: 'c'.repeat(64) }
							: { name: 'judge', digest: 'b'.repeat(64) },
					],
				},
			},
		})
		scratch.write('studies/files/profiles/local.json', JSON.stringify(profile))
		const definition = parseJSON(scratch.read('studies/assessment/study.json') ?? '')
		if (!isRecord(definition)) throw new Error('Missing daemon study')
		scratch.write(
			'studies/assessment/study.json',
			JSON.stringify({ ...definition, order: [['small'], ['small']] }),
		)
		return {
			scratch,
			profile,
			url,
			async close() {
				await releaseStudyPid(readStudyPid(scratch, 'runner.pid'))
				await releaseStudyPid(readStudyPid(scratch, 'daemon.pid'))
				scratch.destroy()
			},
		}
	} catch (error) {
		scratch.destroy()
		throw error
	}
}

/** Copies the running Node executable into a scratch folder with trailing bytes, as an updated daemon.
 * @param scratch - The owned consumer that holds the copy.
 * @param release - The folder name and the bytes appended, so each release has its own digest.
 * @returns The copy's canonical absolute path; it runs as Node does and hashes differently.
 */
export function createStudyDaemonExecutable(scratch: ScratchInterface, release: string): string {
	const path = join(scratch.ensure(release), basename(process.execPath))
	copyFileSync(process.execPath, path)
	appendFileSync(path, Buffer.from(release))
	return realpathSync(path)
}

/** Builds daemon session options over a fixture's profile with an executable copy and no recording.
 * @param fixture - The daemon consumer whose provider and workspace the session uses.
 * @param executable - The canonical executable copy the daemon starts from.
 * @param replace - The fixture daemon replaces that copy at its first version request: `bytes` appends bytes, so its digest changes; `shell` writes a shell script, which Ollama's re-hash refuses as `invalid`. Absent leaves the copy alone.
 * @returns Options for a session whose profile records nothing, so preparation unloads directly.
 */
export function buildStudyDaemonSessionOptions(
	fixture: StudyDaemonFixture,
	executable: string,
	replace?: 'bytes' | 'shell',
): StudyDaemonSessionOptions {
	const { record: _record, ...profile } = fixture.profile
	const provider = requireValue(profile.provider)
	const daemon = requireValue(provider.daemon)
	return {
		profile: {
			...profile,
			provider: {
				...provider,
				daemon: {
					...daemon,
					executable,
					environment: {
						...daemon.environment,
						...(replace === undefined ? {} : { STUDY_DAEMON_REPLACE: replace }),
					},
				},
			},
		},
		scenarios: [buildStudyScenario()],
		workspace: fixture.scratch.path,
		signal: new AbortController().signal,
	}
}

/** Names daemon endings whose real process-tree cleanup the staging proof observes. */
export const STUDY_DAEMON_ENDS: readonly string[] = Object.freeze([
	'start-failure',
	'trial-failure',
	'cancel',
	'unload-failure',
])

/** Names the adapter environment changes that must stop a continuation inside its ancestor. */
export const STUDY_CONTINUATION_DIVERGENCES: readonly string[] = Object.freeze(['body', 'extra'])

/** Names continuation operations that independently prepare executing declarations. */
export const STUDY_CONTINUATION_COMMANDS: readonly string[] = Object.freeze(['check', 'execute'])

/** Names worker identities checked before opening replay and continuation resources. */
export const STUDY_WORKER_IDENTITIES = Object.freeze(['runtime', 'content'] as const)

/** Names complete and interrupted ancestor controls with their admission outcomes. */
export const STUDY_CONTINUATION_SOURCES: readonly StudyContinuationSource[] = Object.freeze([
	{ name: 'unrecorded', recorded: false, declared: false, sealed: true, code: 'CONFIG' },
	{ name: 'declared', recorded: true, declared: true, sealed: true, code: 'CONFIG' },
	{ name: 'interrupted', recorded: true, declared: false, sealed: false, code: 'CUSTODY' },
])

/** Supplies the validation request a task sends to its adapter child. */
export function buildStudyTaskRequest(): StudyTaskRequest {
	return {
		operation: 'validate',
		input: {
			definition: buildStudyDefinition(),
			scenarios: [buildStudyScenario(), buildStudyScenario('second')],
			rubric: buildStudyRubric(),
			profile: buildStudyProfile(),
		},
	}
}

/** Builds the options of a task bound to one adapter entry that reads no package roots.
 * @param entry - The absolute adapter entry, used as both the entry and the adapter.
 * @param duration - The task deadline in milliseconds; Default: 5000.
 * @returns The task options rooted at the workspace.
 */
export function buildStudyTaskOptions(entry: string, duration = 5000): StudyTaskOptions {
	return { entry, root: resolve('.'), adapter: entry, roots: [], duration }
}

/** Builds the options of a session over the first scheduled custody trial.
 * @param scratch - The owned temporary resource holding the worker and the trial directory.
 * @param entry - The absolute worker entry.
 * @param signal - The parent cancellation.
 * @returns The session options bound to the in-memory driver.
 */
export function buildStudySessionOptions(
	scratch: ScratchInterface,
	entry: string,
	signal: AbortSignal,
): StudyProcessSessionOptions {
	const manifest = buildCustodyManifest()
	return {
		entry,
		root: scratch.path,
		directory: scratch.ensure('trials'),
		adapter: scratch.path,
		driver: 'memory',
		profile: { ...buildStudyProfile(), bounds: manifest.bounds, roots: ['dist'] },
		identity: { ...manifest.identity },
		trial: requireValue(manifest.schedule[0]),
		signal,
	}
}

/** Builds a shape-valid recorded opening for independent reader admission tests.
 * @param scratch - The owned worker and sidecar directory.
 * @param entry - The real worker or protocol peer entry.
 * @param signal - The parent cancellation.
 * @returns Session options whose declaration matches every held profile member.
 */
export function buildStudyRecordedSessionOptions(
	scratch: ScratchInterface,
	entry: string,
	signal: AbortSignal,
): StudyProcessSessionOptions {
	const options = buildStudySessionOptions(scratch, entry, signal)
	const declaration = buildOllamaDeclaration()
	const profile = {
		...options.profile,
		provider: buildStudyDaemonProvider(),
		record: declaration.record,
		settings: { metadata: { ...declaration.metadata } },
	}
	return {
		...options,
		profile,
		exchanges: {
			[options.trial.id]: {
				path: join(scratch.path, 'exchanges.jsonl'),
				declaration: buildStudyExchangeDeclaration(
					profile,
					options.trial,
					buildStudyScenario(),
					false,
				),
			},
		},
	}
}

/** Supplies every exported process guard for hostile-boundary proofs. */
export const STUDY_PROCESS_GUARDS = Object.freeze([
	isStudyFrame,
	isStudyProcessFailure,
	isStudyCharge,
	isStudyEvidence,
	isStudyTrial,
	isStudyIdentity,
])

/** Supplies distinct native package roots with one shared package name and different module bytes. */
export const ARTIFACT_NATIVE_FILES = Object.freeze({
	'subject/package.json':
		'{"name":"same-name","version":"1.0.0","type":"module","exports":"./dist/index.js"}\n',
	'subject/dist/index.js': 'export const value = 11\n',
	'subject/node_modules/same-name/package.json':
		'{"name":"same-name","version":"1.0.0","type":"module","exports":"./dist/index.js"}\n',
	'subject/node_modules/same-name/dist/index.js':
		"import { writeFileSync } from 'node:fs'; writeFileSync(new URL('../evaluated.txt', import.meta.url), 'installed'); export const value = 22\n",
	'subject/node_modules/provider/package.json':
		'{"name":"provider","version":"1.0.0","type":"module","exports":"./dist/index.js","dependencies":{"same-name":"1.0.0"}}\n',
	'subject/node_modules/provider/dist/index.js': "export { value } from 'same-name'\n",
})

/** Supplies a physical forest with duplicate package copies, source modules, and exact asset bytes. */
export const ARTIFACT_CLOSURE_FILES = Object.freeze({
	...ARTIFACT_NATIVE_FILES,
	'subject/node_modules/same-name/dist/index.js': 'export const value = 22\n',
	'subject/studies/adapter/index.ts': 'export const value: number = 7\n',
	'subject/studies/adapter/helper.ts': 'export const helper: number = 3\n',
	'subject/studies/adapter/caf\u00e9/e\u0301.txt': '\ufeffline\r\n\ud83d\ude00 ',
	'subject/studies/adapter/rubric.json': '{"value":9}\n',
	'subject/assets/custody.js': 'export const value = 9\n',
})

/** Supplies benign credential-like segments and their uppercase controls. */
export const ARTIFACT_BENIGN_NAMES = Object.freeze([
	'monkey',
	'keyboard',
	'tokenizer',
	'hotkeys',
	'run-aKeY9x',
	'run-aToKeN9x',
	'.environment',
	'.envoy',
	'.npmrc-copy',
	'auth.json.bak',
	'identity.key.txt',
	'certificate.pem.txt',
	'id_rsa.pub',
	'id_dsa.pub',
	'id_ecdsa.pub',
	'id_ed25519.pub',
	'api-tokens.txt',
	'pretoken.json',
	'tokenized',
])

/** Supplies inert credential names without creating credential fixtures. */
export const ARTIFACT_CREDENTIAL_NAMES = Object.freeze([
	'.env',
	'.env.local',
	'.env.production.local',
	'.npmrc',
	'auth.json',
	'identity.key',
	'identity.pem',
	'identity.p12',
	'identity.pfx',
	'.key',
	'.pem',
	'.p12',
	'.pfx',
	'id_rsa',
	'id_dsa',
	'id_ecdsa',
	'id_ed25519',
	'token',
	'token.json',
	'api-token.txt',
	'.token',
	'api_token.txt',
	'token-cache',
])

/** Supplies inert credential and unsafe keys; no credential fixture is opened. */
export const ARTIFACT_REFUSED_KEYS = Object.freeze([
	'../outside',
	'C:/outside',
	'part\\outside',
	'CON.txt',
	'trail.',
	'x//y',
	'x/./y',
	...ARTIFACT_CREDENTIAL_NAMES,
])

/** Names the distinct populations that a copied census must retain. */
export const ARTIFACT_MEMBER_SUFFIXES = Object.freeze([
	'helper.ts',
	'same-name/dist/index.js',
	'e\u0301.txt',
])

/** Selects the duplicate package forest and its custody-only Unicode asset.
 * @param scratch - The scratch seeded with the closure files.
 * @returns Canonical package, source, and asset selections.
 */
export function buildArtifactClosureOptions(scratch: ScratchInterface): ArtifactLoaderOptions {
	const subject = join(scratch.path, 'subject')
	return {
		entries: [
			join(subject, 'dist', 'index.js'),
			join(subject, 'node_modules', 'provider', 'dist', 'index.js'),
		],
		roots: [
			subject,
			join(subject, 'node_modules', 'same-name'),
			join(subject, 'node_modules', 'provider'),
		],
		source: {
			root: join(subject, 'studies', 'adapter'),
			entry: join(subject, 'studies', 'adapter', 'index.ts'),
		},
		assets: [join(subject, 'studies', 'adapter', 'caf\u00e9', 'e\u0301.txt')],
	}
}

/** Writes a native child entry that loads the source library before driving artifacts.
 * @param scratch - The owned temporary resource.
 * @param body - The child's assertions and selected artifact operations.
 * @returns The absolute child entry path.
 */
export function createArtifactWorker(scratch: ScratchInterface, body: string): string {
	const library = new URL('../src/', import.meta.url).href
	return scratch.write(
		'worker.mts',
		`import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
registerHooks({ resolve(specifier, context, next) {
 if (context.parentURL?.startsWith(${JSON.stringify(library)}) && specifier === '@src/core') return next(${JSON.stringify(new URL('core/index.ts', library).href)}, context)
 if (context.parentURL?.startsWith(${JSON.stringify(library)}) && (specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.js')) return next(new URL(specifier.slice(0, -3) + '.ts', context.parentURL).href, context)
 return next(specifier, context)
} })
const { ArtifactLoader } = await import(${JSON.stringify(`${library}server/artifacts/ArtifactLoader.ts`)})
${body}
`,
	)
}

/** Holds one written opening fixture: its loader options, its runtime root, and its child entry. */
export interface StudyArtifactOpenFixture {
	readonly scratch: ScratchInterface
	readonly options: StudyArtifactLoaderOptions
	readonly runtime: string
	readonly worker: string
}

/** Holds one opening's outcome: the refused step and its error, and the evaluated roles. */
export interface StudyArtifactOpenResult {
	readonly phase: string | undefined
	readonly error: StudyArtifactOpenError | undefined
	readonly evaluated: readonly string[]
}

/** Holds the constructor name, code, and message of an opening's refusal. */
export interface StudyArtifactOpenError {
	readonly type: string
	readonly code: string
	readonly message: string
}

/** Declares one refusing step of an opening and the roles evaluated before it refuses. */
export interface StudyArtifactDriftStep {
	readonly phase: string
	readonly evaluated: readonly string[]
}

/** Declares one drift point of an opening, with the step that refuses forest drift and the step that refuses instrument entry drift. */
export interface StudyArtifactDriftPoint {
	readonly point: string
	readonly forest: StudyArtifactDriftStep
	readonly entry: StudyArtifactDriftStep
}

/** Declares one drifting file class: the fixture-relative path and its replacement bytes, or undefined to remove it. */
export interface StudyArtifactDrift {
	readonly kind: string
	readonly path: string
	readonly content: string | undefined
}

/** Lists the opening's drift points: before `load`, in a microtask the agent entry schedules, between `load` and `adapter`, and before the closing `verify`; `load` refuses microtask instrument entry drift at its trailing `verify`. */
export const STUDY_ARTIFACT_DRIFT_POINTS: readonly StudyArtifactDriftPoint[] = Object.freeze([
	Object.freeze({
		point: 'before-load',
		forest: Object.freeze({ phase: 'load', evaluated: Object.freeze([]) }),
		entry: Object.freeze({ phase: 'load', evaluated: Object.freeze([]) }),
	}),
	Object.freeze({
		point: 'microtask',
		forest: Object.freeze({ phase: 'load', evaluated: Object.freeze(['agent']) }),
		entry: Object.freeze({
			phase: 'load',
			evaluated: Object.freeze(['agent', 'provider', 'subject']),
		}),
	}),
	Object.freeze({
		point: 'between',
		forest: Object.freeze({
			phase: 'adapter',
			evaluated: Object.freeze(['agent', 'provider', 'subject']),
		}),
		entry: Object.freeze({
			phase: 'adapter',
			evaluated: Object.freeze(['agent', 'provider', 'subject']),
		}),
	}),
	Object.freeze({
		point: 'before-close',
		forest: Object.freeze({
			phase: 'verify',
			evaluated: Object.freeze(['adapter', 'agent', 'provider', 'subject']),
		}),
		entry: Object.freeze({
			phase: 'verify',
			evaluated: Object.freeze(['adapter', 'agent', 'provider', 'subject']),
		}),
	}),
])

/** Holds the agent root's manifest, whose `dependencies` member is install intent outside every digest. */
export const STUDY_ARTIFACT_AGENT_MANIFEST = Object.freeze({
	name: 'fixture-agent',
	version: '1.0.0',
	type: 'module',
	dependencies: Object.freeze({ 'fixture-dependency': '^1.0.0' }),
})

/** Lists the drifting file classes of an opening fixture. */
export const STUDY_ARTIFACT_DRIFTS: readonly StudyArtifactDrift[] = Object.freeze([
	Object.freeze({
		kind: 'imported',
		path: 'agent/dist/member.js',
		content: 'export const value = 8\n',
	}),
	Object.freeze({
		kind: 'not imported',
		path: 'agent/dist/unused.js',
		content: 'export const unused = false\n',
	}),
	Object.freeze({
		kind: 'kept manifest member',
		path: 'agent/package.json',
		content: JSON.stringify({ ...STUDY_ARTIFACT_AGENT_MANIFEST, version: '1.0.1' }),
	}),
	Object.freeze({
		kind: 'intent manifest member',
		path: 'agent/package.json',
		content: JSON.stringify({
			...STUDY_ARTIFACT_AGENT_MANIFEST,
			dependencies: { 'fixture-dependency': '^2.0.0' },
		}),
	}),
	Object.freeze({
		kind: 'adapter source',
		path: 'adapter/index.ts',
		content: 'export const changed = true\n',
	}),
	Object.freeze({
		kind: 'instrument entry',
		path: 'runtime/bin/main.js',
		content: 'throw new Error("changed instrument")\n',
	}),
	Object.freeze({
		kind: 'added',
		path: 'agent/dist/added.js',
		content: 'export const added = true\n',
	}),
	Object.freeze({ kind: 'removed', path: 'agent/dist/unused.js', content: undefined }),
])

/** Writes a Study runtime, agent, subject, and provider roots, a strip-only adapter, and a child that opens them through the source loader.
 * @remarks
 * Each selected entry and the adapter write a marker under `markers/` when evaluated. The instrument
 * entry sits outside the runtime's `dist` forest, so only the instrument entry check reads it. The child
 * inspects, loads, loads the adapter, and verifies, applying the drift its argument names at the named
 * point, then prints one JSON outcome line.
 * @param scratch - The owned temporary resource the fixture fills.
 * @returns The fixture's loader options, runtime root, and child entry.
 */
export function writeStudyArtifactOpen(scratch: ScratchInterface): StudyArtifactOpenFixture {
	const markers = scratch.ensure('markers')
	scratch.write(
		'runtime/package.json',
		JSON.stringify({ name: '@orkestrel/study', version: '1.0.0', type: 'module' }),
	)
	const entry = scratch.write(
		'runtime/bin/main.js',
		'throw new Error("instrument must not execute")\n',
	)
	scratch.write('runtime/dist/src/server/index.js', 'export const server = 1\n')
	scratch.write('agent/package.json', JSON.stringify(STUDY_ARTIFACT_AGENT_MANIFEST))
	const agent = scratch.write(
		'agent/dist/index.js',
		`import { rmSync, writeFileSync } from 'node:fs'
import { value } from './member.js'
writeFileSync(${JSON.stringify(join(markers, 'agent'))}, String(value))
const drift = JSON.parse(process.argv[2] ?? '{}')
if (drift.point === 'microtask') queueMicrotask(() => drift.content === undefined ? rmSync(drift.path) : writeFileSync(drift.path, drift.content))
export const role = 'agent'
`,
	)
	scratch.write('agent/dist/member.js', 'export const value = 7\n')
	scratch.write('agent/dist/unused.js', 'export const unused = true\n')
	const [subject, provider] = ['subject', 'provider'].map((role) => {
		scratch.write(
			`${role}/package.json`,
			JSON.stringify({ name: `fixture-${role}`, version: '1.0.0', type: 'module' }),
		)
		return scratch.write(
			`${role}/dist/index.js`,
			`import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(join(markers, role))}, 'ran')\nexport const role = ${JSON.stringify(role)}\n`,
		)
	})
	if (subject === undefined || provider === undefined) throw new Error('Missing role entry')
	const adapter = scratch.write(
		'adapter/index.ts',
		`import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(join(markers, 'adapter'))}, 'ran')
export function createStudyAdapter(): object {
	return { validate() {}, driver() { return { async open() { throw new Error('unused') } } }, grade() { return [] } }
}
`,
	)
	const options = {
		entry,
		adapter,
		root: scratch.path,
		profile: {
			...buildStudyProfile(),
			agent,
			subject,
			provider: { ...buildStudyDaemonProvider(), entry: provider },
			roots: ['agent', 'subject', 'provider'].map((role) => join(scratch.path, role)),
		},
	}
	const loader = new URL('../src/server/processes/StudyArtifactLoader.ts', import.meta.url).href
	const worker = createArtifactWorker(
		scratch,
		`import { readdirSync, rmSync } from 'node:fs'
const { StudyArtifactLoader } = await import(${JSON.stringify(loader)})
const drift = JSON.parse(process.argv[2] ?? '{}')
const apply = (point) => { if (drift.point === point) drift.content === undefined ? rmSync(drift.path) : writeFileSync(drift.path, drift.content) }
const artifacts = new StudyArtifactLoader(${JSON.stringify(options)})
const state = { phase: 'inspect' }
const outcome = await (async () => {
 try {
  await artifacts.inspect()
  apply('before-load')
  state.phase = 'load'
  await artifacts.load()
  apply('between')
  state.phase = 'adapter'
  await artifacts.adapter()
  apply('before-close')
  state.phase = 'verify'
  artifacts.verify()
  return {}
 } catch (error) {
  return { phase: state.phase, error: { type: error.constructor.name, code: error.code, message: error.message } }
 }
})()
console.log(JSON.stringify({ ...outcome, evaluated: readdirSync(${JSON.stringify(markers)}).sort() }))
`,
	)
	return { scratch, options, runtime: join(scratch.path, 'runtime'), worker }
}

/** Runs one opening of a written fixture in a fresh process.
 * @param fixture - The fixture `writeStudyArtifactOpen` wrote.
 * @param point - The drift point the child applies the drift at; Default: no drift.
 * @param drift - The drifting file class; Default: no drift.
 * @returns The opening's outcome the child printed.
 * @throws Error - Thrown when the child exits nonzero or prints no outcome.
 */
export function driveStudyArtifactOpen(
	fixture: StudyArtifactOpenFixture,
	point?: StudyArtifactDriftPoint,
	drift?: StudyArtifactDrift,
): StudyArtifactOpenResult {
	const change =
		point === undefined || drift === undefined
			? {}
			: {
					point: point.point,
					path: join(fixture.scratch.path, ...drift.path.split('/')),
					content: drift.content,
				}
	const child = spawnSync(process.execPath, [fixture.worker, JSON.stringify(change)], {
		encoding: 'utf8',
		timeout: 30000,
	})
	if (child.status !== 0) throw new Error(`Opening child failed: ${child.stderr}`)
	const value = parseJSON(child.stdout.trim().split('\n').at(-1) ?? '')
	if (!isRecord(value) || !isArray(value.evaluated) || !value.evaluated.every(isString))
		throw new Error(`Opening child printed no outcome: ${child.stdout}`)
	const error = value.error
	const refusal =
		isRecord(error) && isString(error.type) && isString(error.code) && isString(error.message)
			? Object.freeze({ type: error.type, code: error.code, message: error.message })
			: undefined
	if (error !== undefined && (refusal === undefined || !isString(value.phase)))
		throw new Error(`Opening child printed a malformed refusal: ${child.stdout}`)
	return Object.freeze({
		phase: isString(value.phase) ? value.phase : undefined,
		error: refusal,
		evaluated: Object.freeze(value.evaluated.filter(isString)),
	})
}

/** Writes the declarations the `freeze` command captures beside an opening fixture and returns the selection that command builds for it.
 * @remarks
 * The declarations hold inert bytes: the selection copies them as assets, and no inventory parses them.
 * @param fixture - The fixture `writeStudyArtifactOpen` wrote.
 * @returns The role entries, the profile roots with the runtime root, the adapter source, and the instrument entry and declarations as assets.
 */
export function writeStudyArtifactFreeze(fixture: StudyArtifactOpenFixture): ArtifactLoaderOptions {
	const definition = buildStudyDefinition()
	const profile = fixture.options.profile
	for (const path of [
		'studies/fixture/study.json',
		`studies/fixture/${definition.rubric}`,
		`adapter/profiles/${profile.name}.json`,
		...definition.scenarios.map((id) => `adapter/scenarios/${id}.json`),
	])
		fixture.scratch.write(path, '{}\n')
	return buildStudyFreezeOptions(
		fixture.scratch.path,
		fixture.options.entry,
		{ target: 'fixture', profile: profile.name },
		{ bundle: dirname(fixture.options.adapter), definition, profile },
	)
}

/** Materializes a selection of an opening fixture into the `closure` directory of its scratch and returns loader options that open the relocated bytes.
 * @remarks
 * The adapter keeps its original path when the selection holds no source. The closure record's
 * identities and fingerprint are inert, because the artifact loader reads only its physical closure.
 * @param fixture - The fixture `writeStudyArtifactOpen` wrote.
 * @param selection - The population to copy, such as the one `writeStudyArtifactFreeze` returns.
 * @returns The loader options that select the closure.
 */
export async function freezeStudyArtifactOpen(
	fixture: StudyArtifactOpenFixture,
	selection: ArtifactLoaderOptions,
): Promise<StudyArtifactLoaderOptions> {
	const options = fixture.options
	const closure = await new ArtifactLoader(selection).materialize(
		join(fixture.scratch.path, 'closure'),
	)
	const root = relocateArtifactPath(closure, options.root)
	const entry = relocateArtifactPath(closure, options.entry)
	const digest = 'a'.repeat(64)
	const identity: StudyIdentity = {
		runtime: digest,
		content: digest,
		agent: digest,
		subject: digest,
		provider: digest,
		instrument: digest,
		fixtures: digest,
		profile: digest,
	}
	// The `resolveStudyProfile` helper refuses the inert daemon executable, which no artifact inventory reads.
	const { daemon: _daemon, ...provider } = requireValue(options.profile.provider)
	return {
		entry,
		root,
		adapter:
			selection.source === undefined
				? options.adapter
				: relocateArtifactPath(closure, options.adapter),
		profile: resolveStudyProfile(options.root, { ...options.profile, provider }, closure),
		closure: {
			closure,
			root,
			entry,
			target: 'fixture',
			profile: options.profile.name,
			source: identity,
			identity,
			fingerprint: digest,
		},
	}
}

/** Declares one native execution population a bench reads: its name, the trial population, and the work each goal does. */
export interface StudyBenchPopulation {
	readonly name: string
	readonly arms: number
	readonly scenarios: number
	readonly repetitions: number
	readonly goals: number
	/** Counts the model requests per goal; each appends a dispatch, a wire, and a context row. */
	readonly requests: number
	/** Counts the bytes a goal's checkpoint row grows by; 0 writes no checkpoint. */
	readonly checkpoint: number
}

/** Lists the native execution populations of the artifact-capture bench: spawn cost alone, and the realistic trial shape. */
export const STUDY_BENCH_POPULATIONS: readonly StudyBenchPopulation[] = Object.freeze([
	Object.freeze({
		name: 'overhead-workers-bare',
		arms: 2,
		scenarios: 1,
		repetitions: 4,
		goals: 1,
		requests: 0,
		checkpoint: 0,
	}),
	Object.freeze({
		name: 'native-real-t6',
		arms: 3,
		scenarios: 2,
		repetitions: 1,
		goals: 24,
		requests: 4,
		checkpoint: 10240,
	}),
])

/** Lists a package root and every package root its runtime dependencies resolve to, sorted.
 * @param root - The canonical package root whose `dependencies` the walk follows.
 * @returns The canonical roots of the runtime forest.
 */
export function collectStudyForest(root: string): readonly string[] {
	const visited = new Set<string>()
	const pending = [root]
	for (const next of pending) {
		if (visited.has(next)) continue
		visited.add(next)
		const manifest = join(next, 'package.json')
		const value = parseJSON(readFileSync(manifest, 'utf8'))
		const dependencies = isRecord(value) && isRecord(value.dependencies) ? value.dependencies : {}
		const resolver = createRequire(manifest)
		pending.push(
			...Object.keys(dependencies).map((name) =>
				dirname(realpathSync(resolver.resolve(`${name}/package.json`))),
			),
		)
	}
	return [...visited].sort()
}

/** Writes a consumer workspace whose strip-only adapter appends each goal's request and checkpoint rows, admitting the runtime forest.
 * @param scratch - The owned temporary workspace.
 * @param population - The trial population and the work each goal does.
 * @param roots - The admitted package roots, which hold the agent entry.
 * @param agent - The built agent and subject entry.
 */
export function writeStudyBenchConsumer(
	scratch: ScratchInterface,
	population: StudyBenchPopulation,
	roots: readonly string[],
	agent: string,
): void {
	const arms = [...Array(population.arms).keys()].map((index) => `arm${String(index + 1)}`)
	const scenarios = [...Array(population.scenarios).keys()].map((scenario) => ({
		id: `scenario${String(scenario + 1)}`,
		goals: [...Array(population.goals).keys()].map((goal) => ({
			id: `goal${String(goal + 1)}`,
			input: { prompt: `Recall the fact recorded for item ${String(goal + 1)}. `.repeat(6) },
		})),
	}))
	const trials = population.arms * population.scenarios * population.repetitions
	const calls = Math.max(1, population.requests)
	const allowance = 65536 * (calls + 1) + 2 * population.checkpoint * population.goals
	const trial = allowance * population.goals
	scratch.write(
		'studies/census/study.json',
		JSON.stringify({
			name: 'census',
			version: '1',
			question: 'Does the remembered fact survive the session?',
			purpose: 'capacity',
			driver: 'census',
			arms,
			scenarios: scenarios.map((scenario) => scenario.id),
			order: [...Array(population.repetitions).keys()].map((repetition) =>
				arms.map((_arm, index) => arms[(index + repetition) % arms.length]),
			),
			retries: 0,
			rubric: 'rubric.json',
		}),
	)
	scratch.write(
		'studies/census/rubric.json',
		JSON.stringify({
			version: '1',
			criteria: scenarios.flatMap((scenario) =>
				scenario.goals.map((entry) => ({
					id: `${scenario.id}-${entry.id}`,
					scenario: scenario.id,
					goal: entry.id,
					method: 'state',
					critical: true,
					assertion: { equals: `answer ${entry.id}` },
				})),
			),
		}),
	)
	for (const scenario of scenarios)
		scratch.write(`studies/census/scenarios/${scenario.id}.json`, JSON.stringify(scenario))
	scratch.write(
		'studies/census/profiles/local.json',
		JSON.stringify({
			...buildStudyProfile(),
			agent,
			subject: agent,
			roots,
			room: { context: 65536, output: 512, safety: 512, think: false },
			settings: { requests: population.requests, checkpoint: population.checkpoint },
			bounds: {
				request: { duration: 60000, calls: 1, tokens: 8192, bytes: 65536 },
				goal: { duration: 600000, calls, tokens: 8192 * calls, bytes: allowance },
				trial: {
					duration: 3600000,
					calls: calls * population.goals,
					tokens: 8192 * calls * population.goals,
					bytes: trial,
				},
				series: {
					duration: 86400000,
					calls: calls * population.goals * trials,
					tokens: 8192 * calls * population.goals * trials,
					bytes: trial * trials * 2 + 16 * 1048576,
				},
			},
		}),
	)
	scratch.write(
		'studies/census/index.ts',
		`export function createStudyAdapter() { return {
 validate() {},
 driver(options) {
  const requests = options.profile.settings?.requests ?? 0
  const checkpoint = options.profile.settings?.checkpoint ?? 0
  return { async open() { const state = { ordinal: 1 }; return {
   async execute(goal, context) {
    const index = Number(goal.id.replace(/\\D+/gu, '')) - 1
    for (let request = 0; request < requests; request++) {
     const ticket = await context.meter.admit({ role: 'agent', tokens: 8192, bytes: 65536 })
     await context.evidence.append({ event: 'dispatch', goal: goal.id, value: { role: 'agent', path: '/api/chat', ordinal: state.ordinal, bytes: 18432 } })
     await context.evidence.append({ event: 'wire', goal: goal.id, value: { role: 'agent', path: '/api/chat', ordinal: state.ordinal, prompt: 4096 + state.ordinal, completion: 212, bytes: 61440, elapsed: 1830 } })
     await context.evidence.append({ event: 'context', goal: goal.id, value: { ordinal: state.ordinal, messages: 12 + state.ordinal, roles: [{ role: 'system', tokens: 610 }, { role: 'user', tokens: 1450 }, { role: 'assistant', tokens: 1720 }] } })
     ticket.finish({ role: 'agent', calls: 1, tokens: 4308, bytes: 61440, duration: 1830 })
     state.ordinal += 1
    }
    if (checkpoint > 0) await context.evidence.append({ event: 'checkpoint', goal: goal.id, value: { messages: Array.from({ length: Math.max(1, Math.round((checkpoint * (index + 1)) / 480)) }, (_, item) => ({ role: item % 2 === 0 ? 'user' : 'assistant', content: ('Message ' + item + ' keeps the recorded fact and its surrounding context. ').repeat(5) })) } })
    await context.evidence.append({ event: 'answer', goal: goal.id, value: 'answer ' + goal.id })
    return { value: 'answer ' + goal.id, partial: false }
   },
   async close() {},
  } } }
 },
 grade() { return [] },
} }
`,
	)
}

/** Forks a scripted protocol peer whose exit the fixture bounds on release.
 * @param scratch - The owned temporary resource holding the peer source.
 * @param source - The CommonJS peer program.
 * @returns The live peer and its bounded release.
 */
export function createStudyPeer(scratch: ScratchInterface, source: string): StudyPeerFixture {
	const child = fork(scratch.write('peer.cjs', source), [], {
		execArgv: [],
		silent: true,
		windowsHide: true,
	})
	return Object.freeze({
		child,
		async close(): Promise<void> {
			if (child.exitCode !== null || child.signalCode !== null) return
			const exited = waitForEvent(
				(listener: () => void) => {
					child.once('close', listener)
					return () => {
						child.off('close', listener)
					}
				},
				'study peer exit',
				{ budget: 2000 },
			)
			child.kill()
			await exited
		},
	})
}

/** Starts real source accounting behind a native IPC channel and waits for its readiness.
 * @param scratch - The owned temporary directory holding the self-contained child entry.
 * @returns The parent-accounting peer with bounded native process cleanup.
 */
export async function createStudyAccountingPeer(
	scratch: ScratchInterface,
): Promise<StudyPeerFixture> {
	const library = new URL('../src/', import.meta.url).href
	const entry = createArtifactWorker(
		scratch,
		`
const { StudyControl, StudyScope, StudyMeter } = await import(${JSON.stringify(`${library}core/index.ts`)})
const { StudyChannel } = await import(${JSON.stringify(`${library}server/processes/StudyChannel.ts`)})
const control = new StudyControl()
const scope = new StudyScope({ control, label: 'IPC goal', limit: { duration: 15000, calls: 8, tokens: 1048576, bytes: 8388608 } })
const meter = new StudyMeter({ control, scopes: [scope], request: { duration: 5000, calls: 1, tokens: 32640, bytes: 1048576 } })
const tickets = new Map()
const operations = []
new StudyChannel({
 endpoint: process,
 handle: async (operation, value) => {
  if (operation === 'evidence') {
   meter.close()
   return { pending: tickets.size, operations, usage: meter.usage.map(({ role, calls, tokens, bytes }) => ({ role, calls, tokens: tokens ?? null, bytes: bytes ?? null })), failure: control.failure ?? null }
  }
  operations.push(operation)
  if (operation === 'admit') {
   if (tickets.has(value.id)) throw new Error('Repeated admission')
   tickets.set(value.id, meter.admit(value.charge))
   return { id: value.id }
  }
  const ticket = tickets.get(value.id)
  if (ticket === undefined) throw new Error('Missing admitted ticket')
  if (operation === 'fail') ticket.fail(value.failure)
  else if (operation === 'finish') ticket.finish(value.usage)
  else throw new Error('Unexpected accounting operation')
  tickets.delete(value.id)
  return true
 },
 abort: () => { throw new Error('Unexpected parent cancellation') }
})
process.send({ ready: true })
`,
	)
	const peer = createStudyPeer(scratch, `void import(${JSON.stringify(pathToFileURL(entry).href)})`)
	try {
		const [message] = await waitForEvent<readonly [unknown]>(
			(listener) => {
				peer.child.once('message', listener)
				return () => peer.child.off('message', listener)
			},
			'IPC accounting readiness',
			{ budget: 5000 },
		)
		if (!isRecord(message) || message.ready !== true)
			throw new Error('Invalid accounting readiness')
		return peer
	} catch (error) {
		await peer.close()
		throw error
	}
}

/** Opens a direct parent channel to the built worker without driver or session admission.
 * @param entry - The built real Study executable.
 * @param execArgv - Optional runtime flags passed to the forked worker; defaults to none.
 * @returns The worker, its protocol channel, and release of its recorded tree.
 */
export function createStudyWorker(
	entry: string,
	execArgv: readonly string[] = [],
): StudyWorkerFixture {
	const child = fork(entry, [STUDY_WORKER_OPERATION], {
		execArgv: [...execArgv],
		silent: true,
		windowsHide: true,
	})
	drainStudyChild(child)
	child.stdout?.resume()
	child.stderr?.resume()
	const channel = new StudyChannel({
		endpoint: child,
		handle: () => {
			throw new Error('Worker requested parent work before readiness')
		},
		abort: () => {
			throw new Error('Worker requested parent cancellation')
		},
	})
	return {
		child,
		channel,
		async close() {
			channel.close()
			if (child.exitCode !== null || child.signalCode !== null) return
			const exited = waitForEvent(
				(listener: () => void) => {
					child.once('close', listener)
					return () => {
						child.off('close', listener)
					}
				},
				'direct Study worker exit',
				{ budget: 5000 },
			)
			terminateStudyChild(child)
			await exited
		},
	}
}

/** Spawns a finite Node child that runs one inline program with piped output.
 * @param source - The CommonJS program the child evaluates.
 * @returns The live child; the caller subscribes before any of its events can fire.
 */
export function spawnStudyScript(source: string): ChildProcess {
	return spawn(process.execPath, ['-e', source], {
		stdio: ['ignore', 'pipe', 'pipe'],
		windowsHide: true,
	})
}

/** Supplies the instrument identity a valid fixture adapter answers with. */
export const STUDY_TASK_INSTRUMENT = 'a'.repeat(64)

/** Exercises the task's duration refusals before any process starts. */
export const STUDY_TASK_INVALID_DURATIONS = [0, STUDY_TASK_DURATION + 1, Number.NaN] as const

/** Pairs adapter response populations with their expected operational refusal. */
export const STUDY_TASK_RESPONSES = [
	{ mode: 'valid', expected: undefined },
	{ mode: 'malformed', expected: 'Adapter response is malformed' },
	{ mode: 'repeated', expected: 'Adapter response is oversized or repeated' },
	{ mode: 'combined-output', expected: 'Adapter output exceeds the log allowance' },
] as const

/** Pairs an adapter error response's returned code with the code the task refuses with. */
export const STUDY_TASK_REFUSALS = [
	{ mode: 'config', code: 'CONFIG' },
	{ mode: 'custody', code: 'CUSTODY' },
	{ mode: 'evidence', code: 'FAULT' },
] as const

/** Exercises native deadline and caller-cancellation termination. */
export const STUDY_TASK_STOPS = ['deadline', 'abort'] as const

/** Names the scratch file where a task adapter records its pid. */
export const STUDY_TASK_PID = 'task-pid.txt'

/** Supplies a real consumer adapter module that accepts every declaration and projects each target's trial, goal, and row count. */
export const STUDY_TASK_WORKER_ADAPTER = `export function createStudyAdapter() {
	return {
		validate() {},
		driver() {
			throw new Error('The task worker never opens a driver')
		},
		grade() {
			return []
		},
		progress(target) {
			return { trial: target.trial.id, goal: target.goal, rows: target.evidence.length }
		},
	}
}
`

/** Writes a consumer adapter whose import writes a marker file before it exports anything.
 * @param scratch - The owned temporary resource holding the adapter and its marker.
 * @param name - The adapter directory under the scratch.
 * @returns The adapter entry and the marker path its import writes.
 */
export function writeStudyMarkerAdapter(
	scratch: ScratchInterface,
	name: string,
): StudyMarkerFixture {
	const marker = join(scratch.path, `${name}.marker`)
	const adapter = scratch.write(
		`${name}/index.ts`,
		`import {writeFileSync} from 'node:fs'
writeFileSync(${JSON.stringify(marker)}, 'imported')
export function createStudyAdapter() { return {
 validate() {},
 driver() { throw new Error('The marker adapter opens no driver') },
 grade() { return [] },
} }
`,
	)
	return { adapter, marker }
}

/** Builds a custody manifest whose role entry keys and agent and subject identities match a grading child's bundle under one scratch root.
 * @param scratch - The owned root a grading child resolves the entry keys against.
 * @param entry - The built Study executable the grading child runs.
 * @param adapter - The grading adapter entry.
 * @returns The manifest and the package roots a grading request admits.
 */
export function buildStudyBundleFixture(
	scratch: ScratchInterface,
	entry: string,
	adapter: string,
): StudyBundleFixture {
	scratch.write(
		'bundle/package.json',
		JSON.stringify({ name: 'bundle-fixture', version: '1.0.0', type: 'module' }),
	)
	const agent = scratch.write('bundle/dist/index.js', 'export const bundle = true\n')
	const roots = [join(scratch.path, 'bundle')]
	const instrument = resolveStudyInstrument(entry)
	const digest = computeStudyBundleDigest(
		new ArtifactLoader({
			entries: [],
			roots: [...roots, instrument],
			instrument,
			source: { root: dirname(adapter), entry: adapter },
		}).inspect(),
		agent,
	)
	const manifest = buildCustodyManifest()
	return {
		roots,
		manifest: {
			...manifest,
			identity: { ...manifest.identity, agent: digest, subject: digest, provider: undefined },
			host: {
				...manifest.host,
				entry: JSON.stringify({ agent: 'bundle/dist/index.js', subject: 'bundle/dist/index.js' }),
			},
		},
	}
}

/** Supplies the scheduled trial a task worker progress target names. */
export const STUDY_TASK_WORKER_TRIAL = Object.freeze({
	id: 'r1-first-small',
	scenario: 'first',
	arm: 'small',
	repetition: 0,
})

/** Writes a finite adapter that records its pid on its first request and answers by mode.
 * @param scratch - The owned temporary resource holding the adapter and its pid record.
 * @param mode - How the adapter answers; a held adapter never answers.
 * @returns The absolute adapter entry path.
 */
export function writeStudyTaskAdapter(scratch: ScratchInterface, mode: StudyTaskMode): string {
	const instrument = JSON.stringify(STUDY_TASK_INSTRUMENT)
	return scratch.write(
		`adapter-${mode}.cjs`,
		`const fs = require('node:fs')
setTimeout(() => process.exit(0), 20000)
process.on('message', () => {
 fs.writeFileSync(${JSON.stringify(join(scratch.path, STUDY_TASK_PID))}, String(process.pid))
 const mode = ${JSON.stringify(mode)}
 if (mode === 'valid') process.send({instrument:${instrument},value:true})
 if (mode === 'malformed') process.send({instrument:'invalid',value:true})
 if (mode === 'repeated') { process.send({instrument:${instrument},value:true}); process.send({instrument:${instrument},value:'second'}) }
 if (mode === 'combined-output') { process.stdout.write('x'.repeat(40000)); process.stderr.write('y'.repeat(40000)) }
 const codes = {config:'CONFIG',custody:'CUSTODY',evidence:'EVIDENCE'}
 if (mode in codes) process.send({error:'Declared refusal',code:codes[mode]})
})`,
	)
}

/** Writes a finite adapter and binds a task to it, recording the adapter pid on its first request.
 * @param scratch - The owned temporary resource holding the adapter and its pid record.
 * @param mode - How the adapter answers; a held adapter never answers.
 * @param duration - The task deadline in milliseconds.
 * @returns The task and the scratch path of the recorded pid.
 */
export function createStudyTaskFixture(
	scratch: ScratchInterface,
	mode: StudyTaskMode,
	duration: number,
): StudyTaskFixture {
	return Object.freeze({
		task: new StudyTask(buildStudyTaskOptions(writeStudyTaskAdapter(scratch, mode), duration)),
		pid: STUDY_TASK_PID,
	})
}

/** Writes a finite root that leaves a detached leaf holding its inherited output after the root exits.
 *
 * The root exits on its own deadline when no IPC message arrives. On its first IPC message it
 * spawns the leaf with inherited stdout and stderr and an IPC readiness handshake; only after
 * readiness does it record both pids atomically and exit.
 * @param scratch - The owned temporary resource holding the scripts and the pid receipt.
 * @param lifetime - The leaf's natural lifetime in milliseconds.
 * @returns The absolute root entry path.
 */
export function writeStudyOrphan(scratch: ScratchInterface, lifetime: number): string {
	const leaf = scratch.write(
		'orphan-leaf.cjs',
		`setTimeout(() => process.exit(0), ${String(lifetime)})
process.send({ ready: true })`,
	)
	const receipt = scratch.ensure('orphan')
	return scratch.write(
		'orphan-root.cjs',
		`const { spawn } = require('node:child_process')
const fs = require('node:fs')
setTimeout(() => process.exit(0), 20000)
process.once('message', () => {
 const leaf = spawn(process.execPath, [${JSON.stringify(leaf)}], { detached: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true })
 leaf.once('message', () => {
  fs.writeFileSync(${JSON.stringify(join(receipt, 'pids.tmp'))}, JSON.stringify({ root: process.pid, leaf: leaf.pid }))
  fs.renameSync(${JSON.stringify(join(receipt, 'pids.tmp'))}, ${JSON.stringify(join(receipt, 'pids.json'))})
  process.exit(0)
 })
})`,
	)
}

/** Reads the pid a fixture process recorded.
 * @param scratch - The owned temporary resource.
 * @param path - The scratch path of the pid record.
 * @returns The recorded pid, or undefined before a valid record exists.
 */
export function readStudyPid(scratch: ScratchInterface, path: string): number | undefined {
	const pid = Number(scratch.read(path))
	return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
}

/** Reads the atomic receipt of a fixture orphan.
 * @param scratch - The owned temporary resource holding the receipt.
 * @returns Both recorded pids, or undefined before the receipt exists.
 */
export function readStudyOrphan(scratch: ScratchInterface): StudyOrphanReceipt | undefined {
	const text = scratch.read('orphan/pids.json')
	if (text === undefined) return undefined
	const value: unknown = JSON.parse(text)
	if (!isRecord(value) || !isInteger(value.root) || !isInteger(value.leaf)) return undefined
	return { root: value.root, leaf: value.leaf }
}

/** Kills exactly one recorded fixture process and awaits its exit.
 * @param pid - The recorded pid; absent when nothing was recorded.
 */
export async function releaseStudyPid(pid: number | undefined): Promise<void> {
	if (pid === undefined || !isRunning(pid)) return
	try {
		// Fixture processes record their own pid and spawn no descendants of their own.
		process.kill(pid, 'SIGKILL')
	} catch {
		// The process may have exited between the liveness read and the kill.
	}
	await waitForCondition(`recorded fixture process ${String(pid)} stopped`, () => !isRunning(pid), {
		budget: 3000,
		interval: 10,
	})
}

/** Names the scratch file where a launcher entry records its pid. */
export const STUDY_LAUNCHER_PID = 'launcher-pid.txt'

/** Names the scratch file where a launcher entry appends each command it receives. */
export const STUDY_LAUNCHER_LOG = 'launcher-commands.log'

/** Supplies the execution fingerprint a fixture check answers with. */
export const STUDY_CHECK_FINGERPRINT = 'a'.repeat(64)

/** Selects a finite offline command in launcher fixtures. */
export const STUDY_CHECK_ARGUMENTS = ['check', 'files', '--profile', 'local'] as const

/** Selects the supervised execution path in launcher fixtures. */
export const STUDY_EXECUTE_ARGUMENTS = ['execute', 'files', '--profile', 'local'] as const

/** Writes a finite command entry that records its pid and command before running a body.
 *
 * The body runs after the records and sees `command`, the first command token, and
 * `finish(code, text)`, which clears the natural deadline, writes the optional text, and exits.
 * @param scratch - The owned temporary resource holding the entry and its records.
 * @param lifetime - The entry's natural lifetime in milliseconds.
 * @param body - The CommonJS statements the entry runs; an empty body holds until its lifetime ends.
 * @returns The absolute entry path.
 */
export function writeStudyLauncherEntry(
	scratch: ScratchInterface,
	lifetime: number,
	body: string,
): string {
	const pid = join(scratch.path, STUDY_LAUNCHER_PID)
	return scratch.write(
		'launcher-entry.cjs',
		`const fs = require('node:fs')
const command = process.argv[3]
const lifetime = setTimeout(() => process.exit(0), ${String(lifetime)})
function finish(code, text) { clearTimeout(lifetime); if (text === undefined) process.exit(code); else process.stdout.write(text, () => process.exit(code)) }
fs.appendFileSync(${JSON.stringify(join(scratch.path, STUDY_LAUNCHER_LOG))}, process.argv.slice(3).join(' ') + '\\n')
fs.writeFileSync(${JSON.stringify(`${pid}.tmp`)}, String(process.pid))
fs.renameSync(${JSON.stringify(`${pid}.tmp`)}, ${JSON.stringify(pid)})
${body}
`,
	)
}

/** Builds the text a fixture check prints for a valid profile.
 * @param duration - The series duration, in milliseconds, the reply declares.
 * @returns The JSON reply carrying the bounds and the fixture fingerprint.
 */
export function buildStudyCheckReply(duration: number, fingerprint = true): string {
	const bounds = buildStudyProfile().bounds
	return JSON.stringify({
		bounds: { ...bounds, series: { ...bounds.series, duration } },
		...(fingerprint ? { fingerprint: STUDY_CHECK_FINGERPRINT } : {}),
	})
}

/** Writes a finite command entry that answers check with a valid reply and exits 0 for any command.
 * @param scratch - The owned temporary resource holding the entry and its records.
 * @param duration - The series duration, in milliseconds, the check reply declares.
 * @returns The absolute entry path.
 */
export function writeStudyCheckEntry(
	scratch: ScratchInterface,
	duration: number,
	fingerprint = true,
): string {
	return writeStudyLauncherEntry(
		scratch,
		20000,
		`finish(0, command === 'check' ? ${JSON.stringify(buildStudyCheckReply(duration, fingerprint))} : undefined)`,
	)
}

/** Selects the launch whose check holds before it answers in overlapping-launch fixtures. */
export const STUDY_HOLD_ARGUMENTS = ['execute', 'files', '--profile', 'hold'] as const

/** Selects the launch whose check overflows the host output allowance in overlapping-launch fixtures. */
export const STUDY_BURST_ARGUMENTS = ['execute', 'files', '--profile', 'burst'] as const

/** Writes a command entry whose check outcome follows the profile it was asked to check.
 *
 * A check for profile `burst` prints one byte past the host output allowance. A check for any other
 * profile holds briefly, then answers with a valid reply. Any other command exits 0.
 * @param scratch - The owned temporary resource holding the entry and its records.
 * @returns The absolute entry path.
 */
export function writeStudyBurstEntry(scratch: ScratchInterface): string {
	return writeStudyLauncherEntry(
		scratch,
		20000,
		`if (command !== 'check') finish(0)
else if (process.argv[6] === 'burst') process.stdout.write(Buffer.alloc(${String(STUDY_LAUNCH_BYTES + 1)}), () => finish(0))
else setTimeout(() => finish(0, ${JSON.stringify(buildStudyCheckReply(60000))}), 1200)`,
	)
}

/** Reads the commands a launcher entry received, in arrival order.
 * @param scratch - The owned temporary resource holding the entry's records.
 * @returns Each received command as its space-joined tokens.
 */
export function readStudyCommands(scratch: ScratchInterface): readonly string[] {
	return (scratch.read(STUDY_LAUNCHER_LOG) ?? '').split(/\r\n|\n/).filter((line) => line !== '')
}

/** Writes an isolated wrapper that interrupts a built launcher once its command entry is ready.
 *
 * The wrapper emits the interruption inside its own process, waits for the entry's pid record
 * through a directory watch, and prints the launcher's exit code.
 * @param scratch - The owned temporary resource holding the wrapper and the entry's records.
 * @param library - The built server library entry that exports the launcher.
 * @param entry - The command entry the launcher supervises.
 * @param tokens - The public command tokens the launcher executes.
 * @returns The absolute wrapper path.
 */
export function writeStudyInterruptor(
	scratch: ScratchInterface,
	library: string,
	entry: string,
	tokens: readonly string[],
): string {
	return scratch.write(
		'interruptor.mjs',
		`import { existsSync, watch } from 'node:fs'
import { StudyLauncher } from ${JSON.stringify(pathToFileURL(library).href)}
const ready = new Promise((resolve) => {
 const watcher = watch(${JSON.stringify(scratch.path)}, () => {
  if (!existsSync(${JSON.stringify(join(scratch.path, STUDY_LAUNCHER_PID))})) return
  watcher.close()
  resolve()
 })
})
const running = new StudyLauncher({ root: ${JSON.stringify(scratch.path)}, entry: ${JSON.stringify(entry)} }).execute(${JSON.stringify(tokens)})
await ready
process.emit('SIGINT')
const code = await running
process.stdout.write(String(code) + '\\n', () => process.exit(0))
`,
	)
}

/**
 * Builds supplied neutral labels for a real sealed semantic packet.
 * @param result - The sealed fixture execution
 * @param rubric - The independently retained rubric
 * @param labeler - The supplied accountable labeler; Default: human-v1
 * @returns Original imported neutral labels ready for exact-byte custody
 */
export function buildCustodyPacketLabels(
	result: StudySealedResult,
	rubric: StudyRubric,
	labeler = 'human-v1',
): StudyLabelSheet {
	const original = buildCustodyLabels(result, labeler)
	const packet = buildStudyPacket(result, rubric, hashStudyBytes(encodeStudyJSON(rubric)))
	const link = buildStudyPacketLinks(result, rubric).find(
		(entry) =>
			entry.source.trial === original.judgments[0]?.trial &&
			entry.source.criterion === original.judgments[0]?.criterion,
	)
	if (packet === undefined || link === undefined) throw new Error('Missing semantic packet fixture')
	return {
		...original,
		packet: hashStudyBytes(packet.content),
		judgments: original.judgments.map((judgment) => ({
			...judgment,
			trial: link.trial,
			criterion: link.criterion,
		})),
	}
}

/** Lists evidence values whose number tokens parse to a non-finite value, alone and inside records and arrays. */
export const STUDY_OVERFLOW_VALUES: readonly string[] = Object.freeze([
	'1e999',
	'-1e999',
	`2${'0'.repeat(308)}`,
	'{"n":[1,{"m":1e999}]}',
	'[[[-1e999]]]',
])

/** Lists evidence lines whose text differs from the JSON text of the row they parse to, each holding JSON. */
export const STUDY_NONCANONICAL_ROWS: readonly string[] = Object.freeze([
	'{"event":"saved","goal":"write","value":{"10":1,"9":2}}',
	'{ "event": "saved", "goal": "write", "value": 1 }',
	'{"event":"saved","goal":"write","value":-0}',
	'{"event":"saved","goal":"write","value":"\\u0061"}',
	'{"event":"saved","goal":"write","value":1.0}',
	'{"event":"saved","goal":"write","value":{"n":1,"n":2}}',
])

/**
 * Seals a retained result again over its current execution bytes, so a proof can read evidence a store would refuse to append.
 * @param directory - The retained result directory
 * @param manifest - The result's manifest
 * @returns The seal written to `seal.json`
 */
export async function resealStudyFixture(
	directory: string,
	manifest: StudyManifest,
): Promise<StudySeal> {
	const files = await scanStudyExecution(join(directory, 'execution'), manifest)
	const seal: StudySeal = { result: manifest.id, id: computeStudySealId(manifest.id, files), files }
	await writeFile(join(directory, 'seal.json'), encodeStudyJSON(seal))
	return seal
}

/** Supplies the one evidence row a retained fixture trial holds by default. */
export const STUDY_FIXTURE_ROWS: readonly StudyEvidence[] = Object.freeze([
	{ event: 'saved', goal: 'write', value: 'remember' },
])

/**
 * Builds one `wire` evidence row as an Ollama transport writes it, for the role's own model.
 * @param role - The request's role
 * @param elapsed - The observed send-to-settlement milliseconds; undefined writes an unobserved row
 * @param gpu - The Ollama `num_gpu` placement the row's options carry; undefined carries none
 * @returns The inert row
 */
export function buildStudyWireRow(role: StudyRole, elapsed?: number, gpu?: number): StudyEvidence {
	return {
		event: 'wire',
		goal: 'write',
		value: {
			role,
			path: '/api/chat',
			model: `${role}-model`,
			options: { num_ctx: 32, num_predict: 8, ...(gpu === undefined ? {} : { num_gpu: gpu }) },
			finish: 'stop',
			prompt: 3,
			completion: 2,
			bytes: 64,
			...(elapsed === undefined ? {} : { started: 1, sent: 2, elapsed }),
		},
	}
}

/** Supplies one trial's observed source rows: two agent calls, one judge call placed on the CPU, one triage call, and a serving version. */
export const STUDY_SOURCE_ROWS: readonly StudyEvidence[] = Object.freeze([
	{ event: 'version', goal: 'write', value: { version: '0.13.0' } },
	buildStudyWireRow('agent', 1000.5),
	buildStudyWireRow('judge', 300, 0),
	buildStudyWireRow('agent', 2000.25),
	buildStudyWireRow('triage', 40),
])

/** Supplies the startup identity a daemon-owning execution records under the manifest's `host.daemon`. */
export const STUDY_DAEMON_STARTUP = JSON.stringify({
	executable: { path: '/opt/ollama/bin/ollama', digest: 'a'.repeat(64) },
	url: 'http://127.0.0.1:11500',
	pid: 4100,
	version: '0.13.0',
	models: [],
})

/**
 * Retains a complete fixture through the real append-only execution store.
 * @param directory - The nonexistent result directory inside an owned scratch resource
 * @param manifest - The execution declaration; Default: a fresh custody manifest
 * @param rows - The evidence rows appended to every trial in order; Default: one saved write row
 * @param attempt - Builds each trial's terminal record; Default: a complete zero-duration record
 * @returns The independently verified sealed execution
 */
export async function retainStudyFixture(
	directory: string,
	manifest: StudyManifest = buildCustodyManifest(),
	rows: readonly StudyEvidence[] = STUDY_FIXTURE_ROWS,
	attempt: StudyAttemptFunction = buildCustodyAttempt,
): Promise<StudySealedResult> {
	const results = new StudyResultStore({ directory, manifest })
	await results.create()
	for (const trial of manifest.schedule) {
		const sink = await results.start(trial)
		for (const row of rows) await sink.append(row)
		await results.finish(attempt(manifest, trial))
	}
	await results.seal()
	const result = await readStudyResult(directory)
	if (result.status !== 'sealed') throw new Error('Fixture execution did not seal')
	return result
}

/**
 * Builds a view of a sealed result that calls `observe` before each read of its directory, so a proof counts a store's reads of the execution and can change the execution at a chosen read.
 * @param result - The sealed result the view forwards
 * @param observe - Called before each read of the view's `directory`
 * @returns The view, equal to the result in every other member
 */
export function buildStudyObservedResult(
	result: StudySealedResult,
	observe: () => void,
): StudySealedResult {
	return {
		...result,
		get directory() {
			observe()
			return result.directory
		},
	}
}

/**
 * Appends a fabricated row to the first trial's evidence while any grading version under the result holds its `grading.json`, so the change lands only after a write publishes.
 * @param result - The sealed result whose execution changes
 */
export function changeStudyPublishedResult(result: StudySealedResult): void {
	const root = join(result.directory, 'grades')
	const [trial] = result.manifest.schedule
	if (
		trial !== undefined &&
		existsSync(root) &&
		readdirSync(root).some((name) => existsSync(join(root, name, 'grading.json')))
	)
		appendFileSync(
			join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl'),
			'{"event":"saved","goal":"write","value":"saved:fabricated"}\n',
		)
}

/**
 * Retains a sealed result whose trials each hold checkpoint-sized nested rows, the load a verification of a realistic result reads.
 * @param directory - The nonexistent result directory inside an owned scratch resource
 * @returns The independently verified sealed execution
 */
export async function retainStudyWideFixture(directory: string): Promise<StudySealedResult> {
	const manifest = buildCompactCustodyManifest()
	const bounds = {
		request: manifest.bounds.request,
		goal: { ...manifest.bounds.goal, bytes: 16777216 },
		trial: { ...manifest.bounds.trial, bytes: 16777216 },
		series: { ...manifest.bounds.series, bytes: 67108864 },
	}
	const rows = Array.from({ length: 64 }, (_, goal): StudyEvidence => ({
		event: 'saved',
		goal: 'write',
		value: {
			goal,
			checkpoint: Array.from({ length: 256 }, (__, step) => ({
				step,
				text: 'remember the recorded fact '.repeat(4),
			})),
		},
	}))
	return retainStudyFixture(directory, { ...manifest, bounds }, rows)
}

/** Holds a sealed result whose rubric judges each goal by one semantic criterion, and a grading that imports a label for every packet row. */
export interface StudyLabeledFixture {
	readonly result: StudySealedResult
	readonly rubric: Uint8Array
	readonly labels: Uint8Array
	readonly packet: StudyPacketBundle
	readonly assessment: StudyAssessment
}

/**
 * Retains a sealed two-trial result over one scenario of the given goal count and labels every row of its semantic packet.
 * @param directory - The nonexistent result directory inside an owned scratch resource
 * @param goals - The scenario's goal count; each goal has one semantic criterion, so the packet holds twice as many rows
 * @returns The sealed result, the exact rubric, labels, and packet bytes, and the grading that imports every label
 */
export async function retainStudyLabeledFixture(
	directory: string,
	goals: number,
): Promise<StudyLabeledFixture> {
	const base = buildStudyRepetitionManifest()
	const names = Array.from({ length: goals }, (_entry, index) => `goal-${String(index + 1)}`)
	const scenarios = [{ id: 'first', goals: names.map((id) => ({ id, input: { text: 'recall' } })) }]
	const result = await retainStudyFixture(
		directory,
		{
			...base,
			scenarios,
			schedule: buildStudySchedule(base.definition, scenarios),
			bounds: { ...base.bounds, series: { ...base.bounds.series, bytes: 4 * 1024 * 1024 } },
		},
		[{ event: 'saved', goal: 'goal-1', value: 'remember' }],
	)
	const rubric: StudyRubric = {
		version: '1',
		criteria: names.map((goal) => ({
			id: `first-${goal}`,
			scenario: 'first',
			goal,
			method: 'semantic',
			critical: false,
			assertion: { criterion: `Fictional recall of ${goal}` },
		})),
	}
	const bytes = encodeStudyJSON(rubric)
	const digest = hashStudyBytes(bytes)
	const packet = requireValue(buildStudyPacket(result, rubric, digest))
	const links = buildStudyPacketLinks(result, rubric)
	const labels: StudyLabelSheet = {
		packet: hashStudyBytes(packet.content),
		labeler: 'model-v1',
		version: '1',
		created: '2026-11-19T12:00:00.000Z',
		usage: [],
		judgments: links.map((link) => ({
			trial: link.trial,
			criterion: link.criterion,
			verdict: 'achieved',
			method: 'model',
			reason: 'Supplied relevant recall label',
			references: [`trials/${link.source.trial}/attempt.json`],
		})),
	}
	const encoded = encodeStudyJSON(labels)
	return {
		result,
		rubric: bytes,
		labels: encoded,
		packet,
		assessment: {
			result: result.seal.id,
			rubric: digest,
			grader: 'predicate',
			instrument: 'b'.repeat(64),
			attempts: result.manifest.schedule.map((trial) => trial.id),
			labels: hashStudyBytes(encoded),
			judgments: links.map((link) => ({
				trial: link.source.trial,
				criterion: link.source.criterion,
				verdict: 'achieved',
				method: 'model',
				reason: 'Supplied relevant recall label',
				references: [`trials/${link.source.trial}/attempt.json`],
			})),
			packet: computeStudyPacketDigest(packet),
		},
	}
}

/**
 * Writes a labeled fixture's grading through a fresh store and measures the construction and the write.
 * @param fixture - The labeled fixture, whose grading no store has retained yet
 * @returns The elapsed milliseconds
 */
export async function measureStudyLabeledWrite(fixture: StudyLabeledFixture): Promise<number> {
	const started = performance.now()
	await new StudyAssessmentStore({
		result: fixture.result,
		rubric: fixture.rubric,
		labels: fixture.labels,
		packet: fixture.packet,
	}).write(fixture.assessment)
	return performance.now() - started
}

/**
 * Describes the sealed results a history fixture holds, each under its own directory name.
 * @remarks
 * Every result runs the compact two-trial custody horizon. `agent` replaces the identity's agent
 * digest, so `early`, `later`, and `last` share one identity and `other` holds another. Each trial
 * takes `duration` milliseconds and spends `usage` on its first goal. The directory names sort
 * apart from the creation order, and `later` carries one replayed request that no cost counts.
 */
export const STUDY_HISTORY_RUNS: readonly StudyHistoryRun[] = Object.freeze([
	{
		name: 'early',
		result: '6f1d2c4e-0a51-4c1e-9d07-1b7e2f3a4c01',
		agent: '1'.repeat(64),
		created: '2026-11-01T09:00:00.000Z',
		duration: 1000,
		usage: [{ role: 'agent', calls: 2, duration: 600 }],
	},
	{
		name: 'other',
		result: '6f1d2c4e-0a51-4c1e-9d07-1b7e2f3a4c02',
		agent: '2'.repeat(64),
		created: '2026-11-01T10:00:00.000Z',
		duration: 400,
		usage: [{ role: 'agent', calls: 1, duration: 300 }],
	},
	{
		name: 'later',
		result: '6f1d2c4e-0a51-4c1e-9d07-1b7e2f3a4c03',
		agent: '1'.repeat(64),
		created: '2026-11-02T09:00:00.000Z',
		duration: 1500,
		usage: [
			{ role: 'agent', calls: 3, duration: 900 },
			{ role: 'judge', calls: 1, duration: 100 },
			{ role: 'agent', calls: 1, duration: 50, replayed: true },
		],
	},
	{
		name: 'last',
		result: '6f1d2c4e-0a51-4c1e-9d07-1b7e2f3a4c04',
		agent: '1'.repeat(64),
		created: '2026-11-03T09:00:00.000Z',
		duration: 1200,
		usage: [{ role: 'agent', calls: 2, duration: 700 }],
	},
])

/** Names the history fixture's interrupted result, its directory that holds no result, and its loose file. */
export const STUDY_HISTORY_EXTRAS = Object.freeze({
	unsealed: 'running',
	refused: 'labels',
	file: 'tally.json',
})

/**
 * Builds a history run's compact custody manifest under its result id, creation time, and agent digest.
 * @param run - The described run
 * @returns The independently owned manifest
 */
export function buildStudyHistoryManifest(run: StudyHistoryRun): StudyManifest {
	const manifest = buildCompactCustodyManifest()
	return {
		...manifest,
		id: run.result,
		created: run.created,
		identity: { ...manifest.identity, agent: run.agent },
	}
}

/**
 * Builds the terminal record builder of a history run: a complete record whose duration and first-goal usage the run names.
 * @param run - The described run
 * @returns The builder `retainStudyFixture` calls for each trial
 */
export function buildStudyHistoryAttempt(run: StudyHistoryRun): StudyAttemptFunction {
	return (manifest, trial) => {
		const attempt = buildCustodyAttempt(manifest, trial)
		return {
			...attempt,
			duration: run.duration,
			observations: attempt.observations.map((observation, index) =>
				index === 0 ? { ...observation, usage: run.usage } : observation,
			),
		}
	}
}

/**
 * Writes a history fixture: each sealed result `STUDY_HISTORY_RUNS` describes, an interrupted result, a directory that holds no result, and a loose file.
 * @param directory - The nonexistent directory inside an owned scratch resource, created with its parents
 * @returns The sealed results in `STUDY_HISTORY_RUNS` order
 */
export async function writeStudyHistoryFixture(
	directory: string,
): Promise<readonly StudySealedResult[]> {
	await mkdir(directory, { recursive: true })
	const sealed: StudySealedResult[] = []
	for (const run of STUDY_HISTORY_RUNS)
		sealed.push(
			await retainStudyFixture(
				join(directory, run.name),
				buildStudyHistoryManifest(run),
				STUDY_FIXTURE_ROWS,
				buildStudyHistoryAttempt(run),
			),
		)
	const manifest = buildCompactCustodyManifest()
	const interrupted = new StudyResultStore({
		directory: join(directory, STUDY_HISTORY_EXTRAS.unsealed),
		manifest: { ...manifest, id: 'interrupted' },
	})
	await interrupted.create()
	await interrupted.close()
	await mkdir(join(directory, STUDY_HISTORY_EXTRAS.refused))
	await writeFile(join(directory, STUDY_HISTORY_EXTRAS.refused, 'sheet.json'), '{}\n')
	await writeFile(join(directory, STUDY_HISTORY_EXTRAS.file), '{}\n')
	return sealed
}

/**
 * Builds an expected cost with every role in `STUDY_ROLES` order, a role the list omits at zero.
 * @param duration - The wall time
 * @param roles - The roles with nonzero readings
 * @returns The expected cost
 */
export function buildStudyCostFixture(
	duration: number,
	roles: readonly StudyRoleCost[] = [],
): StudyCost {
	return {
		duration,
		roles: STUDY_ROLES.map(
			(role) => roles.find((entry) => entry.role === role) ?? { role, calls: 0, duration: 0 },
		),
	}
}

/**
 * Builds an expected spread with every role in `STUDY_ROLES` order, a role the list omits at a zero spread.
 * @param duration - The wall time spread
 * @param roles - The roles with nonzero spreads
 * @returns The expected spread
 */
export function buildStudySpreadFixture(
	duration: StudySpread,
	roles: ReadonlyArray<StudyRoleCost<StudySpread>> = [],
): StudyCost<StudySpread> {
	const zero = { minimum: 0, median: 0, maximum: 0 }
	return {
		duration,
		roles: STUDY_ROLES.map(
			(role) => roles.find((entry) => entry.role === role) ?? { role, calls: zero, duration: zero },
		),
	}
}

/**
 * Builds the grading input over an inert declaration, its attempts and its evidence.
 * @param manifest - The declaration; Default: the compact custody manifest
 * @param attempts - The retained terminal records; Default: one complete record per scheduled trial
 * @param evidence - The retained rows keyed by trial; Default: none
 * @returns The adjudication paired with the predicate rubric
 */
export function buildStudyAdjudication(
	manifest: StudyManifest = buildCompactCustodyManifest(),
	attempts: readonly StudyAttempt[] = manifest.schedule.map((trial) =>
		buildCustodyAttempt(manifest, trial),
	),
	evidence: Readonly<Record<string, readonly StudyEvidence[]>> = {},
): StudyAdjudication {
	return { manifest, rubric: STUDY_PREDICATE_RUBRIC, attempts, evidence }
}

/**
 * Reads the grading input of a sealed execution through the real custody evidence reader.
 * @param result - The independently verified sealed execution
 * @returns The adjudication over its retained attempts and evidence rows
 */
export async function readStudyAdjudication(result: StudySealedResult): Promise<StudyAdjudication> {
	return buildStudyAdjudication(
		result.manifest,
		result.attempts,
		await collectStudyEvidence(result),
	)
}

/**
 * Builds an inert sealed reading over supplied attempts for report computation.
 * @param attempts - The terminal records the report partitions
 * @param manifest - The declaration the attempts belong to; Default: a fresh custody manifest
 * @returns A sealed reading with an empty inventory, never written to custody
 */
export function buildStudyReportResult(
	attempts: readonly StudyAttempt[],
	manifest: StudyManifest = buildCustodyManifest(),
): StudySealedResult {
	return {
		status: 'sealed',
		directory: '',
		manifest,
		attempts,
		seal: { result: manifest.id, id: 'e'.repeat(64), files: [] },
	}
}

/**
 * Builds complete predicate judgments while preserving unknown semantic grades.
 * @param result - The verified execution
 * @param rubric - The independently held rubric
 * @param labels - The optional imported semantic labels
 * @returns The complete grading bound to exact imported bytes
 */
export function buildCustodyAssessment(
	result: StudySealedResult,
	rubric: StudyRubric = buildStudyRubric(),
	labels?: StudyLabelSheet,
): StudyAssessment {
	return {
		result: result.seal.id,
		rubric: hashStudyBytes(encodeStudyJSON(rubric)),
		grader: 'predicate',
		instrument: 'b'.repeat(64),
		attempts: result.manifest.schedule.map((trial) => trial.id),
		labels: labels === undefined ? undefined : hashStudyBytes(encodeStudyJSON(labels)),
		judgments: result.manifest.schedule.flatMap((trial) =>
			rubric.criteria
				.filter((criterion) => criterion.scenario === trial.scenario)
				.map((criterion) => {
					const imported = labels?.judgments.find(
						(judgment) => judgment.trial === trial.id && judgment.criterion === criterion.id,
					)
					if (imported !== undefined) return imported
					return {
						trial: trial.id,
						criterion: criterion.id,
						verdict: criterion.method === 'semantic' ? 'unknown' : 'achieved',
						method: criterion.method === 'semantic' ? 'human' : criterion.method,
						reason:
							criterion.method === 'semantic'
								? 'No imported semantic labels'
								: 'Recorded fixture state',
						references:
							criterion.method === 'semantic' ? [] : [`trials/${trial.id}/evidence.jsonl#1`],
					}
				}),
		),
	}
}

/**
 * Builds an attributable imported semantic judgment without a generated timestamp.
 * @param result - The sealed execution supplying a scheduled trial
 * @param labeler - The supplied accountable labeler
 * @returns The inert labels artifact
 */
export function buildCustodyLabels(
	result: StudySealedResult,
	labeler = 'human-v1',
): StudyLabelSheet {
	const trial = result.manifest.schedule[0]
	if (trial === undefined) throw new Error('Fixture has no trial')
	return {
		packet: result.seal.id,
		labeler,
		version: '1',
		created: '2026-10-14T12:00:00.000Z',
		usage: [],
		judgments: [
			{
				trial: trial.id,
				criterion: `${trial.scenario}-read`,
				verdict: 'achieved',
				method: 'human',
				reason: 'Supplied relevant recall label',
				references: [`trials/${trial.id}/attempt.json`],
			},
		],
	}
}

/** Supplies a rubric whose criteria exercise a whole-attempt predicate, a retained-row predicate and a semantic label for each scenario. */
export const STUDY_PREDICATE_RUBRIC: StudyRubric = Object.freeze({
	version: '1',
	criteria: Object.freeze(
		['first', 'second'].flatMap((scenario): readonly StudyCriterion[] => [
			{
				id: `${scenario}-operational`,
				scenario,
				goal: 'write',
				method: 'state',
				critical: true,
				assertion: { observation: 'operational' },
			},
			{
				id: `${scenario}-saved`,
				scenario,
				goal: 'write',
				method: 'trace',
				critical: false,
				assertion: { observation: 'saved', equals: 'remember' },
			},
			{
				id: `${scenario}-read`,
				scenario,
				goal: 'read',
				method: 'semantic',
				critical: false,
				assertion: { relevant: true },
			},
		]),
	),
})

export const STUDY_STRICT_RUBRIC_PATH = 'studies/assessment/strict.json'

export const STUDY_STRICT_RUBRIC: StudyRubric = Object.freeze({
	version: 'strict-1',
	criteria: Object.freeze<readonly StudyCriterion[]>([
		{
			id: 'first-write',
			scenario: 'first',
			goal: 'write',
			method: 'state',
			critical: false,
			assertion: { equals: 'remember' },
		},
		{
			id: 'first-forget',
			scenario: 'first',
			goal: 'write',
			method: 'trace',
			critical: true,
			assertion: { equals: 'forget' },
		},
		{
			id: 'first-recall',
			scenario: 'first',
			goal: 'read',
			method: 'state',
			critical: false,
			assertion: { equals: 'recall' },
		},
	]),
})

export function readStudySealDigests(
	result: StudySealedResult,
): ReadonlyArray<readonly [string, string]> {
	return result.seal.files.map((file): readonly [string, string] => [
		file.path,
		hashStudyBytes(readFileSync(join(result.directory, 'execution', ...file.path.split('/')))),
	])
}

/**
 * Builds an inert predicate shaped like the memory consumer's grading policy.
 * @returns A predicate that requires whole-attempt success for the operational assertion, cites the first matching row for an event assertion, and leaves semantic criteria unknown
 */
export function createStudyAttemptGrade(): StudyGradeFunction {
	return ({ criterion, attempt, evidence }) => {
		if (criterion.method === 'semantic')
			return {
				verdict: 'unknown',
				method: 'human',
				reason: 'Requires an independent blind semantic label',
				references: [],
			}
		const assertion = criterion.assertion
		const observation = attempt?.observations.find((entry) => entry.goal === criterion.goal)
		if (attempt === undefined || observation === undefined || !isRecord(assertion))
			return {
				verdict: 'unknown',
				method: criterion.method,
				reason: 'No retained observation for the declared mechanism',
				references: [],
			}
		const complete = observation.failure === undefined && observation.product !== undefined
		if (assertion.observation === 'operational')
			return {
				verdict: complete && attempt.failure === undefined ? 'achieved' : 'unsuccessful',
				method: criterion.method,
				reason: 'Retained observable mechanism evidence',
				references: [{ file: 'attempt' }],
			}
		const row = evidence.findIndex(
			(entry) => entry.goal === criterion.goal && entry.event === assertion.observation,
		)
		if (row >= 0)
			return {
				verdict: 'achieved',
				method: criterion.method,
				reason: 'Retained observable mechanism evidence',
				references: [{ file: 'evidence', row }],
			}
		return complete
			? {
					verdict: 'unsuccessful',
					method: criterion.method,
					reason: 'Retained observable mechanism evidence',
					references: [{ file: 'attempt' }, { file: 'evidence' }],
				}
			: {
					verdict: 'unknown',
					method: criterion.method,
					reason: 'No retained observation for the declared mechanism',
					references: [],
				}
	}
}

/**
 * Builds one retained saved-evidence row of the declared write goal.
 * @param value - The observed value the row carries
 * @returns The retained evidence row
 */
export function buildStudyEvidenceRow(value: string): StudyEvidence {
	return { event: 'saved', goal: 'write', value }
}

/**
 * Builds typed evidence arrays whose retained positions are absent rather than undefined rows.
 * @returns A lone absent slot, an absent tail after one row, and an absent interior between two rows
 */
export function buildStudySparseEvidence(): StudySparseEvidence {
	const lone = new Array<StudyEvidence>(1)
	const tail = new Array<StudyEvidence>(2)
	tail[0] = buildStudyEvidenceRow('a')
	const interior = new Array<StudyEvidence>(3)
	interior[0] = buildStudyEvidenceRow('a')
	interior[2] = buildStudyEvidenceRow('c')
	return { lone, tail, interior }
}

/** Values a hostile untyped caller may supply where a grading reference record belongs. */
export const STUDY_HOSTILE_REFERENCES: readonly unknown[] = Object.freeze([
	null,
	undefined,
	'evidence',
	1,
	[],
])

/**
 * Builds an inert predicate shaped like the tools consumer's grading policy.
 * @returns A predicate that reads the latest retained row of a goal's declared event against the criterion's expected value, and leaves unretained trials unknown
 */
export function createStudyRowGrade(): StudyGradeFunction {
	return ({ criterion, evidence }) => {
		const assertion = criterion.assertion
		if (criterion.method === 'semantic' || !isRecord(assertion))
			return {
				verdict: 'unknown',
				method: 'human',
				reason: 'Requires an independent blind semantic label',
				references: [],
			}
		const row = evidence.findLastIndex(
			(entry) => entry.goal === criterion.goal && entry.event === assertion.observation,
		)
		if (row === -1)
			return {
				verdict: 'unknown',
				method: criterion.method,
				reason: 'No retained observation for the declared predicate',
				references: [],
			}
		return {
			verdict: evidence[row]?.value === assertion.equals ? 'achieved' : 'unsuccessful',
			method: criterion.method,
			reason: 'Retained observation is compared with the independent predicate',
			references: [{ file: 'evidence', row }],
		}
	}
}

/** Builds the actual installed CLI route in an exclusively owned package fixture.
 * @param scratch - The owned temporary consumer and runtime package.
 * @returns The actual built executable.
 */
export async function buildStudyCLI(
	scratch: ScratchInterface,
	directory = 'runtime',
): Promise<string> {
	const output = scratch.ensure(`${directory}/dist/bin`)
	const core = scratch.ensure(`${directory}/dist/src/core`)
	const server = scratch.ensure(`${directory}/dist/src/server`)
	scratch.write(
		`${directory}/package.json`,
		JSON.stringify({ name: '@orkestrel/study', version: '0.0.0-runtime', type: 'module' }),
	)
	await build({
		...srcCore({
			plugins: [outputBoundary(relative(resolve('.'), core).replaceAll('\\', '/'))],
			build: {
				outDir: core,
				lib: { entry: resolve('src/core/index.ts'), formats: ['es'] },
				rolldownOptions: {
					external: (id) => resolveExternal(id, { peers, refused: [], siblings: [] }),
					output: { entryFileNames: 'index.js' },
				},
			},
		}),
		configFile: false,
		logLevel: 'warn',
	})
	await build({
		...srcServer({
			plugins: [outputBoundary(relative(resolve('.'), server).replaceAll('\\', '/'))],
			build: { outDir: server },
		}),
		configFile: false,
		logLevel: 'warn',
	})
	await build({
		...mergeOverride(binConfig, {
			plugins: [outputBoundary(relative(resolve('.'), output).replaceAll('\\', '/'))],
			build: {
				outDir: output,
			},
		}),
		configFile: false,
		logLevel: 'warn',
	})
	return join(output, 'main.js')
}

/** Builds the actual library source as a separate admitted package, as a consumer would import it.
 * @param scratch - The owned temporary package parent inside the workspace.
 * @param source - The real source entry; Default: the core library.
 * @returns The built library entry under the package's dist directory.
 */
export async function buildStudyLibrary(
	scratch: ScratchInterface,
	source = resolve('src/core/index.ts'),
): Promise<string> {
	const output = scratch.ensure('library/dist')
	scratch.write(
		'library/package.json',
		JSON.stringify({ name: 'study-library', version: '0.0.1', type: 'module' }),
	)
	await build({
		...srcCore({
			plugins: [outputBoundary(relative(resolve('.'), output).replaceAll('\\', '/'))],
			build: {
				outDir: output,
				emptyOutDir: false,
				sourcemap: false,
				lib: { entry: source, formats: ['es'] },
				rolldownOptions: {
					platform: 'node',
					external: isBuiltin,
					output: { entryFileNames: 'index.js' },
				},
			},
		}),
		configFile: false,
		logLevel: 'warn',
	})
	return join(output, 'index.js')
}

/** Admits a separately built library package to a written consumer's local profile roots.
 * @param consumer - The consumer `writeStudyConsumer` wrote.
 * @param library - The scratch `buildStudyLibrary` built its package under.
 */
export function admitStudyLibrary(consumer: ScratchInterface, library: ScratchInterface): void {
	const profile = parseJSON(consumer.read('studies/files/profiles/local.json') ?? '')
	if (!isRecord(profile) || !isArray(profile.roots)) throw new Error('Missing consumer profile')
	consumer.write(
		'studies/files/profiles/local.json',
		JSON.stringify({ ...profile, roots: [...profile.roots, join(library.path, 'library')] }),
	)
}

/** Writes one installed Agent runtime package whose entry records each evaluation.
 * @param scratch - The owned temporary consumer.
 * @param name - The package directory and log name.
 * @param marker - The value the entry exports so a driver can tell which occurrence it received.
 * @returns The package root, built entry, and evaluation log path.
 */
export function writeStudyAgent(
	scratch: ScratchInterface,
	name: string,
	marker: string,
): StudyAgentFixture {
	const log = join(scratch.path, `${name}.log`)
	scratch.write(
		`${name}/package.json`,
		JSON.stringify({ name: 'fixture-agent', version: '1.0.0', type: 'module' }),
	)
	const entry = scratch.write(
		`${name}/dist/index.js`,
		`import {appendFileSync} from 'node:fs'; appendFileSync(${JSON.stringify(log)}, String(process.pid)+'\\n'); export const marker = ${JSON.stringify(marker)};`,
	)
	return { root: join(scratch.path, name), entry, log }
}

/** Reads the agent identity and fingerprint from a supervisor check's printed report.
 * @param output - The check command's standard output.
 * @returns The printed agent identity and execution fingerprint.
 */
export function readStudyCheck(output: string): StudyCheckResult {
	const value = parseJSON(output)
	if (
		!isRecord(value) ||
		!isRecord(value.identity) ||
		typeof value.identity.agent !== 'string' ||
		typeof value.fingerprint !== 'string'
	)
		throw new Error(`Missing check identity: ${output}`)
	return { agent: value.identity.agent, fingerprint: value.fingerprint }
}

/** Creates an owned scratch after creating its parent directories.
 * @param parent - The directory in which to allocate the scratch.
 * @param prefix - The name fragment that starts the allocated directory name.
 * @returns The owned scratch; the caller destroys it.
 * @example
 * const scratch = createStudyScratch(resolve('tmp/units'), 'study-')
 * scratch.destroy()
 */
export function createStudyScratch(parent: string, prefix: string): ScratchInterface {
	mkdirSync(parent, { recursive: true })
	return createScratch({ parent, prefix })
}

/** Creates an owned temporary consumer holding the real file-operation adapter and subject package.
 * @param write - Writes the consumer into the scratch; Default: the real file-operation adapter and subject package.
 * @returns The consumer scratch; the caller destroys it.
 * @throws Error - Thrown when the writer fails, after the scratch is destroyed.
 */
export function createStudyConsumer(
	write: (scratch: ScratchInterface) => void = writeStudyConsumer,
): ScratchInterface {
	const scratch = createStudyScratch(resolve('tmp/units'), 'runtime-consumer-')
	try {
		write(scratch)
		return scratch
	} catch (error) {
		scratch.destroy()
		throw error
	}
}

/** Writes a real file-operation adapter and a separately selected subject package.
 * @param scratch - The owned temporary consumer; its capacity study needs no qualification.
 */
export function writeStudyConsumer(scratch: ScratchInterface): void {
	const definition = {
		...buildStudyDefinition(),
		name: 'assessment',
		purpose: 'capacity',
		driver: 'files',
		scenarios: ['first'],
		arms: ['small'],
		order: [['small']],
		rubric: 'rubric.json',
	}
	const profile = {
		...buildStudyProfile(),
		room: { ...buildStudyProfile().room, context: 4096 },
		agent: join(scratch.path, 'subject/dist/index.js'),
		subject: join(scratch.path, 'subject/dist/index.js'),
		roots: [join(scratch.path, 'subject')],
		bounds: {
			request: { duration: 3000, calls: 1, tokens: 1000, bytes: 4096 },
			goal: { duration: 5000, calls: 2, tokens: 2000, bytes: 8192 },
			trial: { duration: 10000, calls: 4, tokens: 4000, bytes: 32768 },
			series: { duration: 20000, calls: 8, tokens: 8000, bytes: 65536 },
		},
	}
	scratch.write(
		'subject/package.json',
		JSON.stringify({ name: 'file-subject', version: '1.0.0', type: 'module' }),
	)
	scratch.write(
		'subject/dist/index.js',
		`import {appendFileSync} from 'node:fs'; appendFileSync(${JSON.stringify(join(scratch.path, 'imports.log'))}, String(process.pid)+'\\n'); export const prefix = 'saved:';`,
	)
	scratch.write('studies/assessment/study.json', JSON.stringify(definition))
	scratch.write(
		'studies/assessment/rubric.json',
		JSON.stringify({
			...buildStudyRubric(),
			criteria: buildStudyRubric().criteria.filter((criterion) => criterion.scenario === 'first'),
		}),
	)
	scratch.write('studies/files/profiles/local.json', JSON.stringify(profile))
	scratch.write(
		'studies/files/scenarios/first.json',
		JSON.stringify({
			...buildStudyScenario(),
			goals: [
				{ id: 'write', input: 'remember' },
				{ id: 'read', input: 'recall' },
			],
		}),
	)
	scratch.write(
		'studies/files/index.ts',
		`import {writeFileSync, readFileSync, appendFileSync} from 'node:fs'
import {join} from 'node:path'
export function createStudyAdapter() { return {
 validate(input) { if (input.scenarios.some(scenario => scenario.goals.some(goal => typeof goal.input !== 'string'))) throw new Error('File adapter requires text input') },
 driver(options) { if ('rubric' in options || 'definition' in options) throw new Error('Grader truth entered driver'); return { async open(trial) { const file = join(options.directory, 'result.txt'); return {
  async execute(goal, context) { const ticket = await context.meter.admit({role:'tool',tokens:1,bytes:64}); writeFileSync(file, options.subject.prefix+goal.input); const value = readFileSync(file,'utf8'); await context.evidence.append({event:'saved',goal:goal.id,value}); ticket.finish({role:'tool',calls:1,tokens:1,bytes:64,duration:0}); return {value,partial:false} },
  async close() {}
 } } } },
 grade(input) { return input.manifest.schedule.flatMap(trial => input.rubric.criteria.filter(criterion => criterion.scenario===trial.scenario).map(criterion => { const rows = input.evidence[trial.id] ?? []; const index = rows.findIndex(row => row.event === 'saved' && row.goal === criterion.goal); const row = rows[index]; return {trial:trial.id,criterion:criterion.id,verdict:criterion.method==='semantic'||row===undefined?'unknown':row.value==='saved:'+criterion.assertion.equals?'achieved':'unsuccessful',method:criterion.method==='semantic'?'human':criterion.method,reason:'Retained file observation',references:criterion.method==='semantic'||row===undefined?[]:['trials/'+trial.id+'/evidence.jsonl#'+(index+1)]} })) }
} }
`,
	)
}

export const STUDY_INSTALL_PRIVATE = 'studies/files/sources/private/answers.json'

export function writeStudyInstallConsumer(scratch: ScratchInterface): void {
	writeStudyConsumer(scratch)
	const profile = parseJSON(scratch.read('studies/files/profiles/local.json') ?? '')
	if (!isRecord(profile)) throw new Error('Missing install profile')
	scratch.write(
		'studies/files/profiles/local.json',
		JSON.stringify({
			...profile,
			agent: 'subject/dist/index.js',
			subject: 'subject/dist/index.js',
			roots: ['.', 'subject'],
		}),
	)
	scratch.write(
		'package.json',
		JSON.stringify({ name: 'install-consumer', version: '1.0.0', type: 'module' }),
	)
	scratch.write('dist/index.js', 'export const consumer = true\n')
	scratch.write(STUDY_INSTALL_PRIVATE, JSON.stringify({ answer: 'withheld' }))
	scratch.write(
		'node_modules/@orkestrel/study/package.json',
		JSON.stringify({ name: '@orkestrel/study', version: '0.0.0-install', type: 'module' }),
	)
	scratch.write('node_modules/@orkestrel/study/dist/bin/main.js', 'export {}\n')
}

export function writeStudyInstallProfile(
	scratch: ScratchInterface,
	change: Readonly<Record<string, unknown>>,
): void {
	const profile = parseJSON(scratch.read('studies/files/profiles/local.json') ?? '')
	if (!isRecord(profile)) throw new Error('Missing install profile')
	scratch.write('studies/files/profiles/local.json', JSON.stringify({ ...profile, ...change }))
}

export const STUDY_INSTALL_DEPENDENCY = 'node_modules/dep/package.json'

export function writeStudyInstallDependency(scratch: ScratchInterface, module: boolean): void {
	scratch.write(
		'package.json',
		JSON.stringify({
			name: 'install-consumer',
			version: '1.0.0',
			type: 'module',
			dependencies: { dep: '*' },
		}),
	)
	scratch.write(
		STUDY_INSTALL_DEPENDENCY,
		JSON.stringify({ name: 'dep', version: '1.0.0', ...(module ? { type: 'module' } : {}) }),
	)
	scratch.write('node_modules/dep/dist/index.js', 'export const dep = true\n')
}

export function collectStudyInstallFiles(directory: string): readonly string[] {
	return Object.keys(readInventory(directory, readdirSync(directory))).toSorted()
}

export async function createStudyInstallFixture(): Promise<StudyInstallFixture> {
	const scratch = createStudyConsumer(writeStudyInstallConsumer)
	try {
		writeStudyRefusalConsumer(scratch)
		await buildStudyCLI(scratch, 'node_modules/@orkestrel/study')
		const install = await createStudyInstall({
			root: scratch.path,
			directory: join(scratch.path, 'install'),
			studies: ['assessment', 'ungraded'],
			profiles: ['local', 'failing'],
		})
		return { scratch, install }
	} catch (error) {
		scratch.destroy()
		throw error
	}
}

export function writeStudyRefusalConsumer(scratch: ScratchInterface): void {
	const adapter = requireValue(scratch.read('studies/files/index.ts'))
	if (!adapter.includes('async open(trial) {') || !adapter.includes(' grade(input) {'))
		throw new Error('Missing file adapter open or grade')
	scratch.write(
		'studies/files/index.ts',
		adapter
			.replace(
				'async open(trial) {',
				"async open(trial) { if (options.profile.settings?.open === 'refuse') throw new Error('Declared open refusal');",
			)
			.replace(
				' grade(input) {',
				" grade(input) { if (input.manifest.definition.name === 'ungraded') throw new Error('Declared grade refusal');",
			),
	)
	const profile = parseJSON(requireValue(scratch.read('studies/files/profiles/local.json')))
	const definition = parseJSON(requireValue(scratch.read('studies/assessment/study.json')))
	if (!isRecord(profile) || !isRecord(definition)) throw new Error('Missing install declarations')
	scratch.write(
		'studies/files/profiles/failing.json',
		JSON.stringify({ ...profile, name: 'failing', settings: { open: 'refuse' } }),
	)
	scratch.write('studies/ungraded/study.json', JSON.stringify({ ...definition, name: 'ungraded' }))
	scratch.write(
		'studies/ungraded/rubric.json',
		requireValue(scratch.read('studies/assessment/rubric.json')),
	)
}

export function writeStudyReplyEntry(
	install: StudyInstall,
	command: string,
	reply: string,
): string {
	const entry = join(dirname(install.entry), `${command}-reply.mjs`)
	writeFileSync(
		entry,
		`import { fileURLToPath } from 'node:url'
import { StudyCLI } from '../src/server/index.js'
if (process.argv[2] === ${JSON.stringify(command)}) process.stdout.write(${JSON.stringify(reply)})
else process.exitCode = await new StudyCLI({ root: process.cwd(), entry: fileURLToPath(import.meta.url) }).execute(process.argv.slice(2))
`,
	)
	return entry
}

export class StudyInstallRecorder extends StudyInstall {
	readonly #calls: RecorderInterface<readonly [readonly string[], number | undefined]>

	constructor(
		options: StudyCommandOptions,
		calls: RecorderInterface<readonly [readonly string[], number | undefined]>,
	) {
		super(options)
		this.#calls = calls
	}

	override execute(arguments_: readonly string[], duration?: number): Promise<StudyInstallResult> {
		this.#calls.handler(arguments_, duration)
		return super.execute(arguments_, duration)
	}
}

/** Builds the transport configuration the fixture server serves: agent and a one-token judge.
 * @param url - The fixture origin.
 * @param change - Members replacing the defaults.
 * @returns A complete transport configuration.
 */
export function buildOllamaTransportOptions(
	url: string,
	change: StudyOllamaTransportChange = {},
): StudyOllamaTransportOptions {
	return {
		url,
		room: { context: 32768, safety: 128 },
		limit: { duration: 2000, bytes: 1048576 },
		metadata: { calls: 32, bytes: 16777216, duration: 15000 },
		models: {
			model: { name: 'model', digest: 'a'.repeat(64) },
			judge: { name: 'judge', digest: 'b'.repeat(64) },
		},
		roles: {
			agent: {
				model: 'model',
				options: STUDY_OLLAMA_OPTIONS,
				think: false,
				strict: false,
				length: false,
			},
			judge: {
				model: 'judge',
				options: STUDY_JUDGE_OPTIONS,
				think: false,
				strict: false,
				length: true,
			},
		},
		signal: new AbortController().signal,
		observe: false,
		extract: extractMetrics,
		...change,
	}
}

/** Supplies native stream abandonment with recording disabled and enabled. */
export const STUDY_OLLAMA_ABANDONMENT_CASES = Object.freeze([
	{ recorded: false },
	{ recorded: true },
])

/** Crosses real recording with branded budget and operational EOF cancellation. */
export const STUDY_OLLAMA_EOF_CANCELLATION_CASES = Object.freeze([
	{ recorded: false, budget: true },
	{ recorded: false, budget: false },
	{ recorded: true, budget: true },
	{ recorded: true, budget: false },
])

/** Supplies disk sidecar pressure cases and fitting response controls. */
export const STUDY_OLLAMA_SIDECAR_CASES = Object.freeze([
	{ bytes: 8192, status: 200 },
	{ bytes: 65536, status: 200 },
	{ bytes: 8192, status: 500 },
	{ bytes: 65536, status: 500 },
])

/** Supplies the exact encoded agent chat body the default transport policy admits. */
export const STUDY_OLLAMA_CHAT_BODY = JSON.stringify({
	model: 'model',
	stream: true,
	think: false,
	options: STUDY_OLLAMA_OPTIONS,
})

/** Builds fresh mutable caller role declarations whose agent policy is strict.
 * @returns Role declarations a test may mutate after construction without sharing state.
 */
export function buildOllamaStrictRoles(): OllamaStrictRolesFixture {
	return {
		agent: {
			model: 'model',
			options: { ...STUDY_OLLAMA_OPTIONS },
			think: false,
			strict: true,
			length: false,
		},
	}
}

/** Records every supplied exchange row without implementing production sink validation. */
export class OllamaExchangeRecorder implements StudyExchangeSinkInterface {
	readonly #rows: StudyExchangeRow[] = []
	readonly #declaration: StudyExchangeDeclaration

	/** Retains the supplied declaration at the recorder boundary.
	 * @param declaration - The inert declaration, kept live for malformed-input tests.
	 */
	constructor(declaration: StudyExchangeDeclaration = buildOllamaDeclaration()) {
		this.#declaration = declaration
		this.#rows.push(declaration)
	}

	/** Holds the declaration supplied to the recorder. */
	get declaration(): StudyExchangeDeclaration {
		return this.#declaration
	}

	/** Holds all rows in append order. */
	get rows(): readonly StudyExchangeRow[] {
		return this.#rows
	}

	/** Reports the next HTTP ordinal from accepted attempts. */
	get next(): number {
		return this.#rows.filter((row) => row.phase === 'attempt').length + 1
	}

	/** Retains one row as an owned snapshot.
	 * @param row - The supplied exchange row.
	 * @returns Completion after the row is retained.
	 */
	async append(row: StudyExchangeRow): Promise<void> {
		this.#rows.push(structuredClone(row))
	}

	/** Closes this inert recorder.
	 * @returns Immediate completion.
	 */
	async close(): Promise<void> {}
}

/** Builds a declared model step over the fixture's exact role policy.
 * @param admission - The exact or capture admission contract.
 * @param body - The body whose bytes the declaration bounds.
 * @param role - The responsible model role.
 * @param ordinal - The contiguous model-step ordinal.
 * @param goal - The declared goal.
 * @returns The complete step declaration.
 */
export function buildOllamaStep(
	admission: 'exact' | 'capture' = 'capture',
	body = STUDY_OLLAMA_CHAT_BODY,
	role: StudyOllamaGenerationRole = 'agent',
	ordinal = 1,
	goal = 'first',
): StudyOllamaStep {
	const policy = requireValue(buildOllamaTransportOptions('http://127.0.0.1:1').roles[role])
	const identity = {
		ordinal,
		goal,
		role,
		path: role === 'judge' ? ('/api/generate' as const) : ('/api/chat' as const),
		policy: { ...policy, options: { ...policy.options } },
	}
	return admission === 'exact'
		? { ...identity, admission, body, input: hashStudyBytes(body) }
		: { ...identity, admission, bytes: Buffer.byteLength(body) }
}

/** Supplies distinct agent and raw judge body bytes under their declared policies.
 * @returns Model-role and body pairs in the declared execution order.
 */
export function buildOllamaRoleBodies(): ReadonlyArray<
	readonly [StudyOllamaGenerationRole, string]
> {
	return [
		['agent', STUDY_OLLAMA_CHAT_BODY],
		[
			'judge',
			JSON.stringify({
				model: 'judge',
				stream: false,
				raw: true,
				logprobs: true,
				options: STUDY_JUDGE_OPTIONS,
				prompt: 'A\r\n🦉',
			}),
		],
	]
}

/** Builds an independent opening row for transport protocol fixtures.
 * @param procedure - The declared execution population; undefined selects open recording.
 * @param change - Members replacing the fixture declaration.
 * @returns The complete opening row, which names no serving version.
 */
export function buildOllamaDeclaration(
	procedure: readonly StudyOllamaStep[] | undefined = [buildOllamaStep()],
	change: StudyExchangeDeclarationChange = {},
): StudyExchangeDeclaration {
	const options = buildOllamaTransportOptions('http://127.0.0.1:1')
	return {
		phase: 'declaration',
		trial: 'r1-first-small',
		models: options.models,
		metadata: options.metadata,
		record: { bytes: 32768, calls: 256, duration: 15000 },
		goals: [...new Set(['first', ...(procedure ?? []).map((step) => step.goal)])],
		configuration: 'c'.repeat(64),
		maintenance: [],
		...(procedure === undefined ? {} : { procedure }),
		...change,
	}
}

/** Creates a recording transport whose sink retains every row for independent assertions.
 * @param procedure - The declared model-step population.
 * @param replies - The loopback server's protocol responses.
 * @param change - Explicit transport overrides.
 * @returns The transport fixture and retained exchange rows.
 */
export async function createOllamaRecordingFixture(
	procedure: readonly StudyOllamaStep[] = [buildOllamaStep()],
	replies: readonly OllamaWireReplyFixture[] = [],
	change: StudyOllamaTransportChange = {},
): Promise<OllamaRecordingFixture> {
	const sink = new OllamaExchangeRecorder(
		buildOllamaDeclaration(procedure, {
			...(change.metadata === undefined ? {} : { metadata: change.metadata }),
			...(change.models === undefined ? {} : { models: change.models }),
		}),
	)
	const fixture = await createOllamaTransportFixture(replies, {
		exchanges: sink,
		...change,
	})
	return { ...fixture, sink, rows: sink.rows }
}

/** Creates an open recording over the real transport, meter and loopback protocol server.
 * @param replies - The peer's queued response bytes and timing.
 * @param change - Transport policies and independent metadata bounds.
 * @param declaration - Opening-row members replacing the open defaults.
 * @returns The prepared transport and the recorder's complete append log.
 */
export async function createOpenOllamaRecordingFixture(
	replies: readonly OllamaWireReplyFixture[] = [],
	change: StudyOllamaTransportChange = {},
	declaration: StudyExchangeDeclarationChange = {},
): Promise<OllamaRecordingFixture> {
	const { procedure: _procedure, ...base } = buildOllamaDeclaration()
	const sink = new OllamaExchangeRecorder({
		...base,
		...(change.metadata === undefined ? {} : { metadata: change.metadata }),
		...(change.models === undefined ? {} : { models: change.models }),
		...declaration,
	})
	const fixture = await createOllamaTransportFixture(replies, { exchanges: sink, ...change })
	return { ...fixture, sink, rows: sink.rows }
}

/** Opens a native transport with optional real disk recording and ordered, exhaustive cleanup.
 * @param recorded - If true, retains an open declaration in an exclusive sidecar; if false, records no sidecar.
 * @param replies - The loopback peer's exact queued responses.
 * @param change - Transport overrides that preserve the selected recording boundary.
 * @returns The real transport, accounting, optional descriptor and sink, and their shared cleanup.
 */
export async function createOllamaDiskFixture(
	recorded: boolean,
	replies: readonly OllamaWireReplyFixture[] = [],
	change: StudyOllamaTransportChange = {},
): Promise<OllamaDiskFixture> {
	const teardown = createTeardown()
	const scratch = createScratch()
	teardown.add(() => scratch.destroy())
	const path = join(scratch.path, 'exchanges.jsonl')
	try {
		const { procedure: _procedure, ...declaration } = buildOllamaDeclaration()
		const file = recorded ? await openFile(path, 'wx') : undefined
		if (file !== undefined) teardown.add(() => file.close())
		const sink =
			file === undefined ? undefined : new StudyExchangeSink({ file, record: declaration.record })
		if (sink !== undefined) {
			await sink.append(declaration)
		}
		const fixture = await createOllamaTransportFixture(replies, {
			...change,
			...(sink === undefined ? {} : { exchanges: sink }),
		})
		teardown.add(() => fixture.server.destroy())
		teardown.add(() => fixture.goal.close())
		// The sink remains open until every transport continuation has drained.
		teardown.add(() => sink?.close())
		teardown.add(() => fixture.transport.close())
		return { ...fixture, path, file, sink, close: () => teardown.destroy() }
	} catch (error) {
		try {
			await teardown.destroy()
		} catch (cleanup) {
			throw new AggregateError([error, cleanup], 'Disk transport construction failed', {
				cause: cleanup,
			})
		}
		throw error
	}
}

/** Creates real goal accounting and an append-only evidence recorder sized for the fixture transport.
 * @param signal - The goal's cancellation.
 * @returns The context, its evidence, the real meter, and one cleanup boundary.
 */
export function createOllamaContext(signal = new AbortController().signal): OllamaContextFixture {
	const meter = createStudyMeterFixture(
		{
			request: { duration: 2000, calls: 1, tokens: 32640, bytes: 1048576 },
			goal: { duration: 15000, calls: 64, tokens: 8388608, bytes: 268435456 },
			trial: { duration: 15000, calls: 64, tokens: 8388608, bytes: 268435456 },
			series: { duration: 15000, calls: 64, tokens: 8388608, bytes: 268435456 },
		},
		signal,
	)
	const appended = new StudyLog<StudyEvidence>()
	return {
		context: {
			signal,
			meter: meter.meter,
			evidence: {
				append: async (row) => {
					appended.append(row)
				},
			},
		},
		evidence: appended.entries,
		meter,
		usage: () =>
			meter.meter.usage.map(({ role, calls, tokens, bytes }) => ({ role, calls, tokens, bytes })),
		close: () => meter.close(),
	}
}

/** Creates an exchange over real goal accounting, an admitted ticket and an empty response reader.
 * @param bytes - The encoded request bytes the exchange's tally starts from; Default: 10.
 * @returns The exchange, its goal accounting and one cleanup boundary.
 */
export async function createOllamaExchange(bytes = 10): Promise<OllamaExchangeFixture> {
	const goal = createOllamaContext()
	try {
		return {
			exchange: new StudyOllamaExchange({
				served: false,
				slot: Symbol('exchange'),
				identity: undefined,
				headers: [],
				ceiling: 1048576,
				activity: { goal: 'first', context: goal.context, checkpoint: undefined },
				request: {
					role: 'agent',
					path: '/api/chat',
					model: 'model',
					output: 8,
					bytes,
					options: {},
					strict: false,
					length: false,
				},
				ticket: await goal.context.meter.admit({ role: 'agent', tokens: 1, bytes: 1 }),
				signal: goal.context.signal,
				reader: requireValue(new Response('').body).getReader(),
				decoder: new TextDecoder('utf-8', { fatal: true }),
				status: 200,
				started: 0,
				id: 1,
				sent: 0,
				dispatch: undefined,
				bytes,
			}),
			goal,
			close: () => goal.close(),
		}
	} catch (error) {
		goal.close()
		throw error
	}
}

/** Creates a transport over a fresh loopback fixture and prepares it for one goal with real accounting.
 * @param replies - The fixture's queued replies.
 * @param change - Transport configuration members replacing the defaults.
 * @param checkpoint - The goal's retained public view; undefined retains neither it nor request bodies.
 * @returns The server, goal accounting, the transport prepared for goal `first`, and one cleanup boundary that closes the transport and so ends its goal.
 */
export async function createOllamaTransportFixture(
	replies: readonly OllamaWireReplyFixture[] = [],
	change: StudyOllamaTransportChange = {},
	checkpoint?: JSONValue,
): Promise<OllamaTransportFixture> {
	const server = await createOllamaFixture({
		...STUDY_OLLAMA_FIXTURE,
		reply: createOllamaReply(new OllamaReplyQueue(replies)),
	})
	const goal = createOllamaContext()
	try {
		const transport = new StudyOllamaTransport(buildOllamaTransportOptions(server.url, change))
		transport.prepare({ goal: 'first', context: goal.context, checkpoint })
		const teardown = createTeardown()
		teardown.add(() => server.destroy())
		teardown.add(() => goal.close())
		teardown.add(() => transport.close())
		return {
			server,
			goal,
			transport,
			close: () => teardown.destroy(),
		}
	} catch (error) {
		goal.close()
		await server.destroy()
		throw error
	}
}

/** Creates a real published Ollama provider whose every request goes through the transport under one role.
 * @param transport - The admitting transport.
 * @param url - The fixture origin.
 * @param role - The responsibility each request is admitted under. Default: agent.
 * @param dispatch - The canonical dispatch each request joins.
 * @returns The real provider.
 */
export function createOllamaTransportProvider(
	transport: StudyOllamaTransport,
	url: string,
	role: 'agent' = 'agent',
	dispatch?: StudyAgentDispatch,
): ProviderInterface {
	return createOllama({
		model: 'model',
		url,
		think: false,
		timeout: 2000,
		options:
			role === 'agent' ? STUDY_OLLAMA_OPTIONS : { ...STUDY_OLLAMA_OPTIONS, num_predict: 256 },
		fetch: (input: string | URL | Request, init?: RequestInit) =>
			transport.fetch(role, input, init, dispatch),
	})
}

/** Supplies the human message of the live Ollama 0.40.3 context refusal. */
export const STUDY_OLLAMA_NATIVE_MESSAGE =
	'request (8204 tokens) exceeds the available context size (2048 tokens), try increasing it'

/** Supplies the structured error that live refusal carried. */
export const STUDY_OLLAMA_NATIVE_ERROR = Object.freeze({
	code: 400,
	message: STUDY_OLLAMA_NATIVE_MESSAGE,
	type: 'exceed_context_size_error',
	n_prompt_tokens: 8204,
	n_ctx: 2048,
})

/** Supplies the exact outer body recorded from that live refusal: `error` is a string that holds the structured JSON, not a nested object. */
export const STUDY_OLLAMA_NATIVE_BODY =
	'{"error":"{\\"error\\":{\\"code\\":400,\\"message\\":\\"request (8204 tokens) exceeds the available context size (2048 tokens), try increasing it\\",\\"type\\":\\"exceed_context_size_error\\",\\"n_prompt_tokens\\":8204,\\"n_ctx\\":2048}}"}'

/** Supplies native error values and the failure each must read as, with the substrings its readable reason must keep. */
export const STUDY_OLLAMA_FAILURE_CASES: readonly OllamaFailureFixture[] = Object.freeze([
	{
		name: 'a structured error object',
		value: { error: STUDY_OLLAMA_NATIVE_ERROR },
		code: 'CAPACITY',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE, 'exceed_context_size_error'],
	},
	{
		name: 'the exact live string-wrapped body',
		value: parseJSON(STUDY_OLLAMA_NATIVE_BODY),
		code: 'CAPACITY',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE, 'exceed_context_size_error'],
	},
	{
		name: 'the exact live string-wrapped body on HTTP 400',
		value: parseJSON(STUDY_OLLAMA_NATIVE_BODY),
		status: 400,
		code: 'CAPACITY',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE, 'exceed_context_size_error', 'HTTP 400'],
	},
	{
		name: 'a string holding the bare error object',
		value: { error: JSON.stringify(STUDY_OLLAMA_NATIVE_ERROR) },
		code: 'CAPACITY',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE, 'exceed_context_size_error'],
	},
	{
		name: 'an object that wraps the error object once',
		value: { error: { error: STUDY_OLLAMA_NATIVE_ERROR } },
		code: 'CAPACITY',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'an error object without a code',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, code: undefined } },
		code: 'CAPACITY',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'plain text that mentions the context',
		value: { error: 'the prompt exceeds the available context size' },
		code: 'FAULT',
		reason: ['the prompt exceeds the available context size'],
	},
	{
		name: 'context text under another native type',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, type: 'invalid_request_error' } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE, 'invalid_request_error'],
	},
	{
		name: 'a type that only resembles the capacity type',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, type: 'exceed_context_size_errors' } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE, 'exceed_context_size_errors'],
	},
	{
		name: 'the capacity type in another case',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, type: 'Exceed_Context_Size_Error' } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'an error object without a type',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, type: undefined } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'a prompt count equal to the context',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, n_prompt_tokens: 2048 } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'a zero context count',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, n_ctx: 0 } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'a fractional prompt count',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, n_prompt_tokens: 8204.5 } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'a prompt count written as text',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, n_prompt_tokens: '8204' } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'a NaN context count',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, n_ctx: Number.NaN } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'an infinite prompt count',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, n_prompt_tokens: Number.POSITIVE_INFINITY } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'an error code other than 400',
		value: { error: { ...STUDY_OLLAMA_NATIVE_ERROR, code: 500 } },
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE],
	},
	{
		name: 'the live body on another HTTP status',
		value: parseJSON(STUDY_OLLAMA_NATIVE_BODY),
		status: 500,
		code: 'FAULT',
		reason: [STUDY_OLLAMA_NATIVE_MESSAGE, 'HTTP 500'],
	},
	{
		name: 'a string that wraps a string that wraps the error',
		value: {
			error: JSON.stringify({ error: JSON.stringify({ error: STUDY_OLLAMA_NATIVE_ERROR }) }),
		},
		code: 'FAULT',
		reason: ['Ollama error'],
	},
	{
		name: 'a numeric error member',
		value: { error: 7 },
		code: 'FAULT',
		reason: ['Malformed Ollama error'],
	},
	{
		name: 'a null error member',
		value: { error: null },
		code: 'FAULT',
		reason: ['Malformed Ollama error'],
	},
	{
		name: 'a blank error string',
		value: { error: '  ' },
		code: 'FAULT',
		reason: ['Malformed Ollama error'],
	},
	{
		name: 'an empty error object on HTTP 500',
		value: { error: {} },
		status: 500,
		code: 'FAULT',
		reason: ['Malformed Ollama HTTP 500 error'],
	},
])

/** Supplies values that carry no `error` member and so read as no failure at all. */
export const STUDY_OLLAMA_NO_FAILURES: readonly unknown[] = Object.freeze([
	undefined,
	null,
	'error',
	['error'],
	{},
	{ done: true },
	{ model: 'model', done: false, message: { role: 'assistant', content: 'error' } },
])

/** Supplies 200 response bodies a 2048-byte wire allowance must refuse while reading, with the failure each latches. */
export const STUDY_OLLAMA_STREAM_FAILURES: readonly OllamaStreamFailureFixture[] = Object.freeze([
	{
		name: 'the response byte allowance',
		body: buildOllamaStream(['x'.repeat(4096)]),
		message: 'Ollama wire byte allowance exceeded',
		cause: 'capacity',
	},
	{
		name: 'malformed usage',
		body: buildOllamaRow({ fields: { eval_count: -1 } }),
		message: 'Malformed Ollama usage',
		cause: 'infrastructure',
	},
	{
		name: 'a native context error row',
		body: `${STUDY_OLLAMA_PARTIAL_ROW}${STUDY_OLLAMA_NATIVE_BODY}\n`,
		message: STUDY_OLLAMA_NATIVE_MESSAGE,
		cause: 'capacity',
	},
])

/** Supplies non-2xx responses a 2048-byte wire allowance reads once, with the failure each throws. */
export const STUDY_OLLAMA_STATUS_FAILURES: readonly OllamaStatusFailureFixture[] = Object.freeze([
	{
		name: 'the live context refusal on HTTP 400',
		status: 400,
		body: STUDY_OLLAMA_NATIVE_BODY,
		code: 'CAPACITY',
		message: 'exceed_context_size_error',
	},
	{
		name: 'an unparsable body on HTTP 500',
		status: 500,
		body: 'daemon unavailable',
		code: 'FAULT',
		message: 'Ollama HTTP response refused: 500',
	},
	{
		name: 'an oversized body on HTTP 500',
		status: 500,
		body: 'x'.repeat(4096),
		code: 'CAPACITY',
		message: 'Ollama wire byte allowance exceeded',
	},
	{
		name: 'a multi-line JSON body on HTTP 500',
		status: 500,
		body: JSON.stringify({ error: 'model runner crashed' }, null, 2),
		code: 'FAULT',
		message: 'Ollama HTTP 500 error: model runner crashed',
	},
	{
		name: 'an empty body on HTTP 502',
		status: 502,
		body: '',
		code: 'FAULT',
		message: 'Ollama HTTP response refused: 502',
	},
	{
		name: 'an overlong error reason on HTTP 500',
		status: 500,
		body: JSON.stringify({ error: `model runner crashed: ${'x'.repeat(300)}` }),
		code: 'FAULT',
		message: 'Ollama HTTP 500 error: model runner crashed',
	},
])

/** Supplies 200 response bodies that break the row protocol, with the failure each latches without a role. */
export const STUDY_OLLAMA_ROW_FAULTS: readonly OllamaStreamFailureFixture[] = Object.freeze([
	{
		name: 'a stream with no terminal row',
		body: STUDY_OLLAMA_PARTIAL_ROW,
		message: 'Ollama response has no terminal row',
		cause: 'infrastructure',
	},
	{
		name: 'a row after the terminal',
		body: `${buildOllamaRow()}${buildOllamaRow()}`,
		message: 'Ollama emitted a row after its terminal',
		cause: 'infrastructure',
	},
	{
		name: 'an unparsable stream row',
		body: '{broken\n',
		message: 'JSON',
		cause: 'infrastructure',
	},
])

/** Resolves the canonical root of an installed package as Node resolves it from a directory.
 * @param from - The directory whose package manifest anchors resolution.
 * @param name - The package name.
 * @returns The canonical package root.
 */
export function resolveStudyPackage(from: string, name: string): string {
	return dirname(
		realpathSync(createRequire(join(from, 'package.json')).resolve(`${name}/package.json`)),
	)
}

/** Resolves the built core entry of an installed package from the workspace.
 * @param name - The package name.
 * @returns The canonical absolute path of its `dist/src/core/index.js`.
 */
export function resolveStudyEntry(name: string): string {
	return join(resolveStudyPackage(resolve('.'), name), 'dist', 'src', 'core', 'index.js')
}

/** Sums the calls an observation recorded under one role.
 * @param observation - The retained goal observation.
 * @param role - The responsibility to total.
 * @returns The total calls, zero when the role was never used.
 */
export function sumStudyCalls(observation: StudyObservation, role: StudyRole): number {
	return observation.usage
		.filter((usage) => usage.role === role)
		.reduce((total, usage) => total + usage.calls, 0)
}

/** Collects the canonical roots of installed packages and their declared runtime dependencies.
 * @param names - The package names selected from the workspace.
 * @returns Each distinct canonical root, admitted as captured package inventory.
 */
export function collectStudyRoots(names: readonly string[]): readonly string[] {
	const roots = new Set<string>()
	const stack = names.map((name) => resolveStudyPackage(resolve('.'), name))
	while (stack.length > 0) {
		const root = stack.pop()
		if (root === undefined || roots.has(root)) continue
		roots.add(root)
		const manifest = parseJSON(readFileSync(join(root, 'package.json'), 'utf8'))
		if (!isRecord(manifest) || !isRecord(manifest.dependencies)) continue
		for (const dependency of Object.keys(manifest.dependencies))
			stack.push(resolveStudyPackage(root, dependency))
	}
	return [...roots]
}

/** Starts a real MCP server over a real tool on an ephemeral loopback port, as an external service.
 *
 * The server is composed from the installed MCP core server, the MCP HTTP routes, the router and
 * the HTTP server. Its bytes are never captured by a Study inventory.
 * @param outcomes - One outcome per `lookup` call, in order: a string is the tool's result and an error is its refusal.
 * @returns The endpoint, the recorded receipts and one bounded teardown.
 */
export async function createMCPFixture(
	outcomes: ReadonlyArray<string | Error>,
): Promise<StudyMCPFixture> {
	// The sequence is the fixture's own copy, so a caller changing its array later changes no outcome.
	const sequence = Object.freeze([...outcomes])
	const executed = new StudyLog<Readonly<Record<string, unknown>>>()
	const posted = new StudyLog<string>()
	const tools = createToolManager()
	tools.add(
		createTool({
			name: 'lookup',
			description: 'Reads an order record',
			parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
			execute: (args) => {
				// The recorded calls are the fixture's own record, so the next outcome is the one past them.
				const outcome = sequence[executed.entries.length]
				executed.append({ ...args })
				if (outcome === undefined) throw new Error('No scripted outcome remains')
				if (outcome instanceof Error) throw outcome
				return outcome
			},
		}),
	)
	const dispatcher = createDispatcher<unknown>()
	dispatcher.add(
		createMCPRoutes(
			createMCPLegacy(createMCPServer({ identity: { name: 'orders', version: '1.0.0' }, tools })),
		),
	)
	const server = createHost<unknown>({
		dispatcher,
		state: () => undefined,
		host: '127.0.0.1',
		port: 0,
	})
	server.use(async (request, _context, next) => {
		if (request.method === 'POST') {
			const message = parseJSON(await request.clone().text())
			if (isRecord(message) && typeof message.method === 'string') posted.append(message.method)
		}
		return next()
	})
	try {
		const port = await server.start()
		return {
			url: `http://127.0.0.1:${port}/mcp`,
			calls: executed.entries,
			methods: posted.entries,
			close: async () => {
				await server.stop()
				await server.destroy()
				tools.destroy()
			},
		}
	} catch (error) {
		await server.destroy()
		tools.destroy()
		throw error
	}
}

/** Starts a loopback proxy in front of an MCP endpoint that forwards every request except `tools/call`.
 * @param target - The real MCP endpoint every other request is forwarded to.
 * @param interference - How each `tools/call` fails; none reaches the target.
 * @returns The proxy endpoint, the interfered request ids and one bounded teardown.
 */
export async function createMCPProxy(
	target: string,
	interference: StudyMCPInterference,
): Promise<StudyMCPProxy> {
	const interfered = new StudyLog<unknown>()
	const proxy = createServer(async (request, response) => {
		const chunks: Buffer[] = []
		for await (const chunk of request)
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
		const body = Buffer.concat(chunks).toString('utf8')
		const message = parseJSON(body)
		if (isRecord(message) && message.method === 'tools/call') {
			interfered.append(message.id)
			if (interference === 'reset') request.socket.destroy()
			else if (interference === 'status') {
				response.writeHead(503, { 'content-type': 'text/plain' })
				response.end('Unavailable')
			} else if (interference !== 'held') {
				response.writeHead(200, { 'content-type': 'application/json' })
				response.end(
					JSON.stringify(
						interference === 'invalid'
							? { jsonrpc: '2.0', id: message.id, result: 7 }
							: {
									jsonrpc: '2.0',
									id: message.id,
									error: { code: -32000, message: 'Remote unavailable' },
								},
					),
				)
			}
			return
		}
		const headers = new Headers(
			Object.fromEntries(
				Object.entries(request.headers).flatMap(([name, value]) =>
					value === undefined || name === 'host' || name === 'content-length'
						? []
						: [[name, Array.isArray(value) ? value.join(', ') : value] as const],
				),
			),
		)
		const reply = await fetch(target, {
			method: request.method ?? 'POST',
			headers,
			...(request.method === 'GET' || request.method === 'HEAD' ? {} : { body }),
		})
		response.writeHead(reply.status, {
			'content-type': reply.headers.get('content-type') ?? 'application/json',
		})
		response.end(await reply.text())
	})
	await new Promise<void>((ready, reject) => {
		proxy.once('error', reject)
		proxy.listen(0, '127.0.0.1', ready)
	})
	const address = proxy.address()
	if (address === null || typeof address === 'string') throw new Error('Missing MCP proxy address')
	return {
		url: `http://127.0.0.1:${address.port}/mcp`,
		intercepted: interfered.entries,
		close: () =>
			new Promise<void>((done, reject) => {
				proxy.closeAllConnections()
				proxy.close((error) => (error === undefined ? done() : reject(error)))
			}),
	}
}

/** Answers a chat request as a deterministic Ollama protocol peer: it asks for `lookup` until the last message is a tool receipt, then answers from that receipt.
 * @param path - The requested path.
 * @param body - The exact request bytes.
 * @returns The terminal row, or undefined for any path but chat.
 */
export function answerStudyMCP(path: string, body: string): string | undefined {
	if (path !== '/api/chat') return undefined
	const request = parseJSON(body)
	if (!isRecord(request) || !isArray(request.messages)) throw new Error('Invalid chat request')
	const last: unknown = request.messages.at(-1)
	if (!isRecord(last) || typeof last.role !== 'string') throw new Error('Invalid chat message')
	if (last.role !== 'tool') return buildOllamaCall()
	if (typeof last.content !== 'string') throw new Error('Invalid tool receipt')
	return buildOllamaRow({ content: `Order status: ${last.content}` })
}

/** Names the goals the MCP consumer declares, in order. */
export const STUDY_MCP_GOALS = Object.freeze(['shipped', 'delayed', 'refused'] as const)

/** Supplies the adapter that drives the admitted Agent over the admitted MCP core client.
 *
 * It evaluates nothing during validation: the selected namespaces arrive only through `driver`.
 */
export const STUDY_MCP_ADAPTER = `import { AsyncLocalStorage } from 'node:async_hooks'
export function createStudyAdapter() { return {
 validate(input) {
  if (input.scenarios.some(scenario => scenario.goals.some(goal => typeof goal.input !== 'string'))) throw new Error('Order adapter requires text input')
  if (input.profile.provider === undefined || typeof input.profile.settings?.endpoint !== 'string') throw new Error('Order adapter requires a provider and an endpoint')
 },
 driver(options) {
  if ('rubric' in options || 'definition' in options) throw new Error('Grader truth entered driver')
  const { agent, subject, provider, profile } = options
  return { async open(trial, signal) {
   const goal = new AsyncLocalStorage()
   const metered = async (role, charge, run) => {
    const ticket = await goal.getStore().meter.admit({ role, ...charge })
    const started = performance.now()
    try {
     const outcome = await run(ticket)
     ticket.finish({ role, calls: 1, tokens: outcome.tokens, bytes: outcome.bytes, duration: Math.ceil(performance.now() - started) })
     return outcome.value
    } catch (error) {
     if (!ticket.settled) ticket.fail({ cause: 'infrastructure', message: String(error?.message ?? error), role })
     throw error
    }
   }
   const wire = async (input, init) => metered('agent', { tokens: 4096, bytes: 262144 }, async (ticket) => {
    const response = await fetch(input, { ...init, signal: init?.signal === undefined || init.signal === null ? ticket.signal : AbortSignal.any([ticket.signal, init.signal]) })
    const text = await response.text()
    const row = text.trim().split('\\n').at(-1)
    const counts = JSON.parse(row)
    return { value: new Response(text, { status: response.status }), tokens: counts.prompt_eval_count + counts.eval_count, bytes: Buffer.byteLength(text) }
   })
   const client = subject.createMCPClient({ transport: new subject.HTTPClientTransport({ url: profile.settings.endpoint, timeout: 4000 }), timeout: 4000 })
   const runner = agent.createAgent(provider.createOllama({ model: profile.provider.model, url: profile.provider.url, think: false, timeout: 4000, fetch: wire, options: { num_ctx: profile.room.context, num_predict: profile.room.output, temperature: 0, seed: 0 } }), { authority: agent.createAuthority({ fallback: { zone: 'default', verdict: 'allow' } }), limit: 4, timeout: 8000, signal })
   try {
    await client.connect()
    for (const remote of await client.tools())
     runner.context.tools.add({ name: remote.name, description: remote.description, parameters: remote.parameters, execute: async (args, context) => {
      const ticket = await goal.getStore().meter.admit({ role: 'tool', tokens: 0, bytes: 4096 })
      const started = performance.now()
      try {
       const value = await remote.execute(args, context)
       const bytes = Buffer.byteLength(JSON.stringify(value) ?? '')
       ticket.finish({ role: 'tool', calls: 1, tokens: undefined, bytes, duration: Math.ceil(performance.now() - started) })
       return value
      } catch (error) {
       if (ticket.settled || ticket.signal.aborted) throw error
       try {
        if (subject.isMCPToolError(error)) ticket.finish({ role: 'tool', calls: 1, tokens: undefined, bytes: undefined, duration: Math.ceil(performance.now() - started) })
        else ticket.fail({ cause: 'infrastructure', message: String(error?.message ?? error), role: 'tool' })
       } catch (settlement) {
        if (!ticket.settled && !ticket.signal.aborted) ticket.fail({ cause: 'infrastructure', message: String(settlement?.message ?? settlement), role: 'tool' })
        throw settlement
       }
       throw error
      }
     } })
   } catch (error) {
    runner.emitter.destroy()
    await client.disconnect()
    throw error
   }
   return {
    async execute(declared, context) {
     const receipts = []
     const onTool = (call, result) => receipts.push({ name: call.name, success: result.success, ...(result.success ? { value: result.value ?? null } : { error: result.error }) })
     runner.emitter.on('tool', onTool)
     try {
      runner.context.messages.clear()
      runner.context.messages.add({ role: 'user', content: declared.input })
      const result = await goal.run(context, () => runner.generate({ signal: context.signal }))
      for (const receipt of receipts) await context.evidence.append({ event: 'tool', goal: declared.id, value: receipt })
      await context.evidence.append({ event: 'answered', goal: declared.id, value: result.content })
      return { value: result.content, partial: result.partial }
     } finally { runner.emitter.off('tool', onTool) }
    },
    async close() {
     runner.emitter.destroy()
     runner.context.tools.destroy()
     await client.disconnect()
    },
   }
  } }
 },
 grade(input) { return input.manifest.schedule.flatMap(trial => input.rubric.criteria.filter(criterion => criterion.scenario === trial.scenario).map(criterion => { const rows = input.evidence[trial.id] ?? []; const index = rows.findIndex(row => row.event === 'answered' && row.goal === criterion.goal); return { trial: trial.id, criterion: criterion.id, verdict: index < 0 ? 'unknown' : 'achieved', method: criterion.method, reason: 'Retained answer observation', references: index < 0 ? [] : ['trials/' + trial.id + '/evidence.jsonl#' + (index + 1)] } })) }
} }
`

/** Writes a mechanism consumer whose subject is the admitted MCP core client and whose runtime is the admitted Agent.
 *
 * The profile declares a provider without a judge.
 * @param scratch - The owned temporary consumer.
 * @param endpoint - The parent-owned MCP endpoint, passed through explicit profile settings.
 * @param origin - The parent-owned Ollama protocol origin.
 */
export function writeStudyMCP(scratch: ScratchInterface, endpoint: string, origin: string): void {
	const limit = { duration: 5000, calls: 1, tokens: 4096, bytes: 1048576 }
	const profile = {
		name: 'local',
		agent: resolveStudyEntry('@orkestrel/agent'),
		subject: resolveStudyEntry('@orkestrel/mcp'),
		roots: collectStudyRoots(['@orkestrel/agent', '@orkestrel/mcp', '@orkestrel/ollama']),
		bounds: {
			request: limit,
			goal: { ...limit, duration: 20000, calls: 8, tokens: 65536, bytes: 4194304 },
			trial: { ...limit, duration: 60000, calls: 32, tokens: 262144, bytes: 16777216 },
			series: { ...limit, duration: 90000, calls: 64, tokens: 524288, bytes: 33554432 },
		},
		room: { context: 8192, output: 512, safety: 64, think: false },
		provider: {
			entry: resolveStudyEntry('@orkestrel/ollama'),
			url: origin,
			model: 'model',
			digest: { model: 'a'.repeat(64) },
		},
		settings: { endpoint },
	}
	scratch.write(
		'studies/orders/study.json',
		JSON.stringify({
			...buildStudyDefinition(),
			name: 'orders',
			purpose: 'mechanism',
			driver: 'mcp',
			scenarios: ['lookups'],
			arms: ['remote'],
			order: [['remote']],
			rubric: 'rubric.json',
		}),
	)
	scratch.write(
		'studies/orders/rubric.json',
		JSON.stringify({
			version: '1',
			criteria: STUDY_MCP_GOALS.map((goal): StudyCriterion => ({
				id: `${goal}-answered`,
				scenario: 'lookups',
				goal,
				method: 'trace',
				critical: false,
				assertion: { observation: 'answered' },
			})),
		}),
	)
	scratch.write('studies/mcp/profiles/local.json', JSON.stringify(profile))
	scratch.write(
		'studies/mcp/scenarios/lookups.json',
		JSON.stringify({
			id: 'lookups',
			goals: STUDY_MCP_GOALS.map((goal) => ({ id: goal, input: `Where is order-1 (${goal})?` })),
		}),
	)
	scratch.write('studies/mcp/index.ts', STUDY_MCP_ADAPTER)
}

/** Constructs an error through the budget package's independently evaluated CommonJS entry.
 * @param context - The foreign source's readings.
 * @returns A branded error whose constructor differs from the ESM class.
 */
export function createForeignBudgetError(
	context: BudgetErrorContext = { id: 'foreign', max: 1, consumed: 2 },
): BudgetError {
	const module: unknown = createRequire(import.meta.url)('@orkestrel/budget')
	if (!isObject(module)) throw new Error('Invalid CommonJS budget entry')
	const constructor: unknown = Reflect.get(module, 'BudgetError')
	if (typeof constructor !== 'function' || constructor === LocalBudgetError)
		throw new Error('Expected a foreign budget constructor')
	const error: unknown = Reflect.construct(constructor, [context])
	if (!isBudgetError(error)) throw new Error('Expected branded foreign error')
	return error
}

/** Constructs an unbranded error carrying the budget error's public-looking fields.
 * @returns The negative recognition control.
 */
export function createBudgetLookalike(): Error {
	return Object.assign(new Error('budget reached its ceiling'), {
		name: 'BudgetError',
		code: 'exhaust',
		context: { id: 'foreign', max: 1, consumed: 2 },
	})
}

/** Names the consumer's ESM core identity driver. */
export const CORE_ESM_DRIVER = 'core.mjs'
/** Names the consumer's CommonJS core identity driver. */
export const CORE_CJS_DRIVER = 'core.cjs'
/** Drives the server's refusal through the ESM root class. */
export const CORE_ESM_DRIVER_SOURCE = `import { StudyError } from '@orkestrel/study'
import { parseStudyArguments } from '@orkestrel/study/server'
try { parseStudyArguments([]) } catch (error) {
 process.stdout.write(JSON.stringify({ shared: error instanceof StudyError, code: error.code }))
}
`
/** Drives the server's refusal through the CommonJS root class. */
export const CORE_CJS_DRIVER_SOURCE = `const { StudyError } = require('@orkestrel/study')
const { parseStudyArguments } = require('@orkestrel/study/server')
try { parseStudyArguments([]) } catch (error) {
 process.stdout.write(JSON.stringify({ shared: error instanceof StudyError, code: error.code }))
}
`

/** Checks that server refusals share the root error class in each module format.
 * @param stage - The installed consumer.
 * @returns The observed core identities and codes.
 */
export function readStudyDistributionCore(stage: DistributionStage): readonly unknown[] {
	return [
		[CORE_ESM_DRIVER, CORE_ESM_DRIVER_SOURCE],
		[CORE_CJS_DRIVER, CORE_CJS_DRIVER_SOURCE],
	].map(([driver, source]) => {
		if (driver === undefined || source === undefined) throw new Error('Missing core driver')
		const path = join(stage.consumer, driver)
		writeDistributionFile(path, source)
		const result = runDistributionNode([path], stage.consumer)
		if (result.status !== 0) throw new Error(readDistributionOutput(result))
		return JSON.parse(result.stdout)
	})
}

/** Reads the installed command's version through its npm shim.
 * @param stage - The installed consumer.
 * @returns The command output and the manifest's declared version.
 */
export function readStudyDistributionVersion(stage: DistributionStage): DistributionObservation {
	const manifest = readDistributionJSON(join(stage.installed, 'package.json'))
	if (!isRecord(manifest) || typeof manifest.version !== 'string')
		throw new Error('The installed manifest declares no version')
	const executable = join(
		stage.consumer,
		'node_modules',
		'.bin',
		process.platform === 'win32' ? 'study.cmd' : 'study',
	)
	const result = runDistributionNpm(
		['exec', '--offline', '--no', '--loglevel=silent', '--', executable, '--version'],
		stage.consumer,
		stage.consumer,
	)
	return {
		actual: { code: result.status, stdout: result.stdout, stderr: result.stderr },
		expected: { code: 0, stdout: manifest.version + '\n', stderr: '' },
	}
}

/** Checks the nominal control contract under every published consumer resolution.
 * @param stage - The installed consumer.
 * @returns The diagnostics and silent negative controls.
 */
export function checkStudyDistributionControl(stage: DistributionStage): readonly string[] {
	return DISTRIBUTION_RESOLUTIONS.flatMap((driver) =>
		DISTRIBUTION_FORMATS.flatMap(([extension, format]) => {
			if (filterDistributionEntries(stage.entries, driver.conditions[format]).length === 0)
				return []
			const label = driver.label + '.' + extension
			const valid = 'study-control.' + label
			const invalid = 'study-invalid-control.' + label
			writeDistributionFile(
				join(stage.consumer, valid),
				"import { StudyControl } from '@orkestrel/study'\nimport type { StudyChannel, StudyRemoteMeterOptions } from '@orkestrel/study/server'\ndeclare const channel: StudyChannel\nexport const options: StudyRemoteMeterOptions = { channel, control: new StudyControl() }\n",
			)
			writeDistributionFile(
				join(stage.consumer, invalid),
				"import type { StudyChannel, StudyRemoteMeterOptions } from '@orkestrel/study/server'\ndeclare const channel: StudyChannel\nexport const options: StudyRemoteMeterOptions = { channel, control: new Map() }\n",
			)
			return [
				...checkDistributionProject(
					stage,
					writeDistributionProject(stage, valid, driver, ['./' + valid]),
				).map((message) => label + ': ' + message),
				...(checkDistributionProject(
					stage,
					writeDistributionProject(stage, invalid, driver, ['./' + invalid]),
				).length === 0
					? [label + ': invalid control accepted']
					: []),
			]
		}),
	)
}

/** Defines the consumer's error recognition checks across formats and duplicate paths. */
export const STUDY_DISTRIBUTION_ERROR_SOURCE = `import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
const require = createRequire(import.meta.url)
const imported = await import('@orkestrel/study')
const required = require('@orkestrel/study')
const server = await import('@orkestrel/study/server')
const common = require('@orkestrel/study/server')
const duplicate = process.argv[2]
const coreCopy = await import(pathToFileURL(join(duplicate, 'dist/src/core/index.js')).href)
const coreRequired = require(join(duplicate, 'dist/src/core/index.cjs'))
const serverCopy = await import(pathToFileURL(join(duplicate, 'dist/src/server/index.js')).href)
const serverRequired = require(join(duplicate, 'dist/src/server/index.cjs'))
for (const constructors of [
 [imported.StudyError, required.StudyError, coreCopy.StudyError, coreRequired.StudyError],
 [server.ArtifactError, common.ArtifactError, serverCopy.ArtifactError, serverRequired.ArtifactError],
]) assert.equal(new Set(constructors).size, constructors.length)
const pairs = [
	[imported, required, 'StudyError', 'isStudyError', ['CONFIG', 'Refused'], '@orkestrel/study.StudyError'],
	[imported, coreCopy, 'StudyError', 'isStudyError', ['CONFIG', 'Refused'], '@orkestrel/study.StudyError'],
	[required, coreRequired, 'StudyError', 'isStudyError', ['CONFIG', 'Refused'], '@orkestrel/study.StudyError'],
	[server, common, 'ArtifactError', 'isArtifactError', ['Refused', 'DRIFT'], '@orkestrel/study.ArtifactError'],
	[server, serverCopy, 'ArtifactError', 'isArtifactError', ['Refused', 'DRIFT'], '@orkestrel/study.ArtifactError'],
	[common, serverRequired, 'ArtifactError', 'isArtifactError', ['Refused', 'DRIFT'], '@orkestrel/study.ArtifactError'],
]
const checks = pairs.flatMap(([first, second, name, guard, args, brand]) => [[first, second], [second, first]].map(([owner, reader]) => {
	const error = new owner[name](...args)
	class Derived extends owner[name] { constructor() { super(...args); this.name = 'Derived' } }
	const lookalike = Object.assign(new Error('Look-alike'), { code: error.code })
	const plain = {}
	Object.defineProperty(plain, Symbol.for(brand), { value: plain })
	return { cross: reader[guard](error), subclass: reader[guard](new Derived()), lookalike: reader[guard](lookalike), proxy: reader[guard](new Proxy(error, {})), plain: reader[guard](plain) }
}))
for (const entry of [imported, required, coreCopy, coreRequired]) {
 const callable = Object.assign(() => undefined, { cause: 'capacity', message: 'Callable attribution', role: undefined, stop: undefined })
 const stop = Object.assign(() => undefined, { layer: 'model', id: '', max: NaN, consumed: Infinity })
 const error = new entry.StudyError('CAPACITY', 'Callable failure', callable)
 assert.equal(entry.isStudyError(error), true)
 assert.equal(entry.isStudyError(new entry.StudyError('CAPACITY', 'Callable stop', { cause: 'capacity', message: 'Stopped', role: undefined, stop })), true)
 Object.defineProperty(error, 'stack', { value: 'stable stack' })
 Object.defineProperty(error, 'name', { value: 7 })
 assert.equal(entry.isStudyError(error), true)
}
for (const entry of [server, common, serverCopy, serverRequired]) {
 const error = new entry.ArtifactError('Name-independent', 'DRIFT')
 Object.defineProperty(error, 'stack', { value: 'stable stack' })
 Object.defineProperty(error, 'name', { value: 7 })
 assert.equal(entry.isArtifactError(error), true)
}
const failure = { cause: 'capacity', message: 'Context full', role: 'agent' }
process.stdout.write(JSON.stringify({
	distinct: pairs.every(([first, second, name]) => first[name] !== second[name]), checks,
	capacity: imported.readStudyFailure(new required.StudyError('CAPACITY', 'Required capacity')),
	deadline: required.readStudyFailure(new imported.StudyError('DEADLINE', 'Imported deadline')),
	retained: imported.readStudyFailure(new required.StudyError('FAULT', 'Rejected', failure)) === failure,
}))
`

/** Reads error recognition from independently loaded copies of the packed files.
 * @param stage - The installed consumer.
 * @returns The driver's observed guard decisions and failure attribution.
 */
export function readStudyDistributionErrors(stage: DistributionStage): unknown {
	const duplicate = join(stage.consumer, 'node_modules', '@orkestrel', 'study-copy')
	mkdirSync(duplicate, { recursive: true })
	cpSync(join(stage.installed, 'package.json'), join(duplicate, 'package.json'))
	cpSync(join(stage.installed, 'dist'), join(duplicate, 'dist'), { recursive: true })
	const path = join(stage.consumer, 'study-errors.mjs')
	writeDistributionFile(path, STUDY_DISTRIBUTION_ERROR_SOURCE)
	const result = runDistributionNode([path, duplicate], stage.consumer)
	if (result.status !== 0) throw new Error(readDistributionOutput(result))
	return JSON.parse(result.stdout)
}

/** Holds the members a transport fixture replaces in its default options. */
export type StudyOllamaTransportChange = Partial<StudyOllamaTransportOptions>

/** Holds the members an opening-row fixture replaces in its default declaration. */
export type StudyExchangeDeclarationChange = Partial<StudyExchangeDeclaration>

/** Names the model roles a generation policy serves: `agent` on the chat wire and `judge` on the generate wire. */
export type StudyOllamaGenerationRole = Exclude<StudyOllamaRole, 'triage'>

/** Holds one settled usage row without its elapsed clock. */
export type StudyUntimedUsage = Omit<StudyUsage, 'duration'>

/** Holds the arguments one transport `fetch` collaborator call receives. */
export type StudyOllamaFetchCall = Parameters<StudyOllamaFetchFunction>

/** Holds the arguments one ticket settlement receives. */
export type StudySettleCall = Parameters<StudySettleHandler>

/** Holds evidence arrays with absent retained positions. */
export interface StudySparseEvidence {
	readonly lone: readonly StudyEvidence[]
	readonly tail: readonly StudyEvidence[]
	readonly interior: readonly StudyEvidence[]
}

/** Answers one fixture chat request from its exact bytes, or declines so the default answer applies. */
export type StudyMCPAnswer = (path: string, body: string) => string | undefined

/** Names how a loopback proxy interferes with a `tools/call` request while it forwards all else. */
export type StudyMCPInterference = 'status' | 'reset' | 'held' | 'invalid' | 'error'

/** Holds a loopback proxy in front of a real MCP server that interferes only with `tools/call`. */
export interface StudyMCPProxy {
	/** Holds the endpoint the subject's client posts to. */
	readonly url: string
	/** Holds the JSON-RPC id of each interfered `tools/call`, in arrival order. */
	readonly intercepted: readonly unknown[]
	/** Destroys held and open connections, then stops the proxy. */
	close(): Promise<void>
}

/** Holds a real loopback MCP server owned by the parent test, with the receipts it recorded. */
export interface StudyMCPFixture {
	/** Holds the Streamable-HTTP endpoint the subject's client posts to. */
	readonly url: string
	/** Holds the arguments of each executed `lookup` call, in arrival order. */
	readonly calls: ReadonlyArray<Readonly<Record<string, unknown>>>
	/** Holds the JSON-RPC method of each received POST, in arrival order. */
	readonly methods: readonly string[]
	/** Stops the server and releases its tools. */
	close(): Promise<void>
}

/** Holds terminal custody and the real Agent results observed before stop translation. */
export interface StudyAgentSeriesResult {
	readonly attempts: readonly StudyAttempt[]
	readonly results: readonly AgentResult[]
}

/**
 * Holds the custody refusal and the append hook a sink fixture applies.
 * @remarks
 * `refuse` throws its error on the zero-based appended row before retaining it. `hook` runs at the
 * start of every append, before the refusal check.
 */
export interface StudySinkFixtureOptions {
	readonly refuse?: { readonly error: unknown; readonly row: number }
	readonly hook?: () => void | Promise<void>
}

/** Holds an evidence sink, the rows it accepted in order, and every row offered to it, a refused one included. */
export interface StudySinkFixture {
	readonly sink: StudySinkInterface
	readonly rows: readonly StudyEvidence[]
	readonly offered: readonly StudyEvidence[]
}

/** Holds a real trace. */
export interface StudyAgentTraceFixture {
	readonly trace: StudyAgentTrace
}

/** Holds a scripted plan, the evidence rows its context retained, and its separate workload controller. */
export interface StudyScriptFixture {
	readonly plan: StudyAgentPlan
	readonly rows: RecorderInterface<readonly [StudyEvidence]>
	readonly workload: AbortController
}

/** Holds one chat message of a request body as the wire carried it. */
export interface StudyOllamaMessageFixture {
	readonly role: string
	readonly content: string
}

/** Holds an owned protocol-daemon consumer and its resolved profile. */
export interface StudyDaemonFixture {
	readonly scratch: ScratchInterface
	readonly profile: StudyProfile
	readonly url: string
	close(): Promise<void>
}

/** Holds a one-goal daemon recording with the executing scenario grown to its next goal. */
export interface StudyContinuationFixture extends StudyDaemonFixture {
	/** Holds the external fixture server a recording that declares no daemon sends to. */
	readonly server: OllamaFixtureInterface | undefined
	readonly entry: string
	readonly command: StudyCommand
	readonly recorded: string
	readonly result: StudySealedResult
	readonly history: StudyExchangeHistory
}

/** Names one independently altered declaration and its exact original bytes. */
export interface StudyContinuationRefusal {
	readonly name: string
	readonly path: string
	readonly original: string
	readonly changed: string
}

/** Describes an ancestor custody state that continuation must refuse. */
export interface StudyContinuationSource {
	readonly name: string
	readonly recorded: boolean
	readonly declared: boolean
	readonly sealed: boolean
	readonly code: 'CONFIG' | 'CUSTODY'
}

export interface StudyInstallFixture {
	readonly scratch: ScratchInterface
	readonly install: StudyInstall
}

/** Holds a custody manifest a grading child's bundle matches and the package roots it admits. */
export interface StudyBundleFixture {
	readonly manifest: StudyManifest
	readonly roots: readonly string[]
}

/** Holds a marker adapter's entry and the file its import writes. */
export interface StudyMarkerFixture {
	readonly adapter: string
	readonly marker: string
}

/** Builds the terminal record a retained fixture finishes for one scheduled trial. */
export type StudyAttemptFunction = (manifest: StudyManifest, trial: StudyTrial) => StudyAttempt

/** Describes one sealed result of a history fixture: its directory, manifest id, agent digest, creation time, per-trial duration, and first-goal usage. */
export interface StudyHistoryRun {
	readonly name: string
	readonly result: string
	readonly agent: string
	readonly created: string
	readonly duration: number
	readonly usage: readonly StudyUsage[]
}

/** Holds a consumer's three verified closures, the capacity result executed under the first, and its teardown. */
export interface StudyClosureFixture {
	readonly scratch: ScratchInterface
	readonly entry: string
	readonly command: StudyCommand
	readonly first: StudyClosure
	readonly second: StudyClosure
	readonly quality: StudyClosure
	readonly capacity: StudySealedResult
	close(): Promise<void>
}

/** Holds a sealed open recording and its real command, worker, and protocol resources. */
export interface StudyReplayFixture {
	readonly scratch: ScratchInterface
	readonly entry: string
	readonly command: StudyCommand
	readonly server: OllamaFixtureInterface
	readonly recorded: string
	readonly result: StudySealedResult
	readonly history: StudyExchangeHistory
	readonly profile: StudyProfile
	close(): Promise<void>
}

/** Holds raw protocol response chunks and deterministic fixture failures. */
export interface OllamaWireReplyFixture extends OllamaReplyFixture {
	readonly chunks?: readonly Uint8Array[]
	readonly headers?: Readonly<Record<string, string>>
	readonly pause?: number
	readonly interrupted?: boolean
}

/** Supplies System One failures at the envelope, budget, and deadline boundaries. */
export const STUDY_TRIAGE_FAILURES = Object.freeze([
	{ name: 'missing answers', body: '{}', code: 'FAULT', bytes: 4096, duration: 2000, open: false },
	{
		name: 'wrong model',
		body: '{"model":"other","answers":{}}',
		code: 'FAULT',
		bytes: 4096,
		duration: 2000,
		open: false,
	},
	{
		name: 'malformed usage',
		body: '{"answers":{},"usage":{"input_tokens":"12"}}',
		code: 'FAULT',
		bytes: 4096,
		duration: 2000,
		open: false,
	},
	{
		name: 'excess tokens',
		body: '{"answers":{},"usage":{"input_tokens":129}}',
		code: 'CAPACITY',
		bytes: 4096,
		duration: 2000,
		open: false,
	},
	{
		name: 'excess bytes',
		body: JSON.stringify({ answers: {}, extra: 'x'.repeat(8192) }),
		code: 'CAPACITY',
		bytes: 4096,
		duration: 2000,
		open: false,
	},
	{
		name: 'deadline',
		body: '{"answers":',
		code: 'DEADLINE',
		bytes: 4096,
		duration: 100,
		open: true,
	},
])

/** Supplies usage readings whose absent parts must remain unknown. */
export const STUDY_TRIAGE_USAGE = Object.freeze([
	{ body: '{"answers":{}}', prompt: null, completion: null },
	{ body: '{"answers":{},"usage":{"input_tokens":12}}', prompt: 12, completion: null },
	{
		body: '{"answers":{},"usage":{"input_tokens":null,"output_tokens":1}}',
		prompt: null,
		completion: 1,
	},
])

/** Holds metadata failures that must prevent every model send. */
export interface OllamaMetadataFailureFixture {
	readonly name: string
	readonly reply: OllamaWireReplyFixture
	readonly metadata?: StudyOllamaMetadata
}

/** Holds caller-owned strict role declarations a test mutates after construction. */
export interface OllamaStrictRolesFixture {
	readonly agent: StudyOllamaPolicy
}

/** Holds real goal accounting with append-only evidence and one cleanup boundary. */
export interface OllamaContextFixture {
	readonly context: StudyContext
	readonly evidence: readonly StudyEvidence[]
	readonly meter: StudyMeterFixture
	/** Reads the settled usage of every admitted request without its elapsed clock. */
	usage(): readonly StudyUntimedUsage[]
	close(): void
}

/** Holds an exchange over real goal accounting with one cleanup boundary. */
export interface OllamaExchangeFixture {
	readonly exchange: StudyOllamaExchange
	readonly goal: OllamaContextFixture
	close(): void
}

/** Holds a prepared transport over a loopback fixture with real goal accounting and one cleanup boundary. */
export interface OllamaTransportFixture {
	readonly server: OllamaFixtureInterface
	readonly goal: OllamaContextFixture
	readonly transport: StudyOllamaTransport
	close(): Promise<void>
}

/** Holds a recording transport and the append-only sink's complete row population. */
export interface OllamaRecordingFixture extends OllamaTransportFixture {
	readonly sink: StudyExchangeSinkInterface
	readonly rows: readonly StudyExchangeRow[]
}

/** Holds a real optional sidecar and its descriptor through ordered transport cleanup. */
export interface OllamaDiskFixture extends OllamaTransportFixture {
	readonly path: string
	readonly file: FileHandle | undefined
	readonly sink: StudyExchangeSink | undefined
}

/** Holds a 200 response body whose reading must fail, and the failure the transport must retain. */
export interface OllamaStreamFailureFixture {
	readonly name: string
	readonly body: string
	/** Holds a substring of the retained failure message. */
	readonly message: string
	readonly cause: StudyCause
}

/** Holds a non-2xx response and the failure the transport must throw after reading it. */
export interface OllamaStatusFailureFixture {
	readonly name: string
	readonly status: number
	readonly body: string
	readonly code: 'CAPACITY' | 'FAULT'
	/** Holds a substring of the thrown failure message. */
	readonly message: string
}

/** Holds one native error value, the status it arrived with, and the failure it must read as. */
export interface OllamaFailureFixture {
	readonly name: string
	readonly value: unknown
	readonly status?: number
	readonly code: 'CAPACITY' | 'FAULT'
	/** Holds substrings the readable reason must contain, such as the native message and type. */
	readonly reason: readonly string[]
}

/** Holds one forked protocol peer and its bounded release. */
export interface StudyPeerFixture {
	readonly child: ChildProcess
	close(): Promise<void>
}

/** Holds a real worker with a direct parent channel and bounded tree cleanup. */
export interface StudyWorkerFixture extends StudyPeerFixture {
	readonly channel: StudyChannel
}

/** Names how a fixture adapter answers its one request. */
export type StudyTaskMode =
	| 'valid'
	| 'malformed'
	| 'repeated'
	| 'combined-output'
	| 'hold'
	| 'config'
	| 'custody'
	| 'evidence'

/** Holds one task over a scripted adapter and the scratch file recording the adapter's pid. */
export interface StudyTaskFixture {
	readonly task: StudyTask
	readonly pid: string
}

/** Records the exited fixture root and the detached leaf that outlives it. */
export interface StudyOrphanReceipt {
	readonly root: number
	readonly leaf: number
}

/** Holds one installed Agent fixture package, its built entry, and its evaluation log. */
export interface StudyAgentFixture {
	readonly root: string
	readonly entry: string
	readonly log: string
}

/** Holds the agent identity and fingerprint a supervisor check printed. */
export interface StudyCheckResult {
	readonly agent: string
	readonly fingerprint: string
}

/** Declares one terminal record shape against the custody decision it must receive. */
export interface StudyExecutionCase {
	/** Names the case in the test title. */
	readonly name: string
	/** If `true`, custody accepts the attempt; if `false`, custody refuses it. */
	readonly valid: boolean
	/** Replaces the fields of a fully executed attempt for the compact scenario's two goals; malformed members stay unknown and inert. */
	readonly attempt: Readonly<Record<string, unknown>>
}

/** Names an independently malformed exchange journal fixture. */
export type StudyExchangeMutation =
	| 'complete'
	| 'missing-response'
	| 'missing-metadata'
	| 'duplicate'
	| 'orphan'
	| 'open'
	| 'partial'
	| 'reversed'
	| 'altered'
	| 'incomplete'
	| 'failed'
	| 'outside-goal'
	| 'backward-goal'
	| 'postflight-goal'
	| 'count'
	| 'goals'
	| 'record'

/** Holds the real store and complete fixture population before sealing. */
export interface StudyExchangeCustodyFixture {
	readonly store: StudyResultStoreInterface
	readonly manifest: StudyManifest
	readonly directory: string
}
/** Creates an own enumerable destination getter that refuses access. */
export function createUnreadableArtifactDestination() {
	return {
		get destination(): never {
			throw new Error('unreadable')
		},
	}
}

/** Creates a channel callback that records its foreign operation before accepting it. */
export function createStudyChannelHandler(record: (operation: string) => void) {
	return async (operation: string) => {
		record(operation)
		return true
	}
}
/** Creates mutable caller options for the channel ownership proof. */
export function createStudyChannelOptions(
	endpoint: StudyChannelOptions['endpoint'],
	record: (operation: string) => void,
) {
	return { endpoint, handle: createStudyChannelHandler(record), abort: () => undefined }
}

export class DerivedArtifactError extends ArtifactError {
	constructor() {
		super('Subclass refusal', 'DRIFT')
		this.name = 'DerivedArtifactError'
	}
}

/** Sizes the observed progress fixture and fixes the request readings its rows report.
 * @remarks
 * The fixture declares `goals` goals. Each goal holds two agent requests, a judge burst of `burst`
 * requests on every `cadence`-th goal, a `raw` dispatch text of that many characters, a domain
 * `note` row, and one `checkpoint` row. The small arm's trial reaches its first `reached` goals.
 */
export const STUDY_PROGRESS_SCALE = Object.freeze({
	goals: 77,
	burst: 137,
	cadence: 7,
	raw: 2048,
	reached: 5,
	prompt: 100,
	completion: 20,
	cached: 50,
	total: 1000000,
	judge: 40,
})

/** Builds the observed evidence rows of one progress fixture goal.
 * @param goal - The goal id.
 * @param index - The goal's zero-based position in the scenario.
 * @returns A note row, a dispatch and wire row per request with one-based trial ordinals, and a checkpoint row.
 */
export function buildStudyProgressRows(goal: string, index: number): readonly StudyEvidence[] {
	const scale = STUDY_PROGRESS_SCALE
	const start = index * 2 + Math.floor(index / scale.cadence) * scale.burst
	const sample = {
		durations: { total: scale.total, load: null, prompt: null, decode: null },
		counts: { prompt: scale.prompt, decode: scale.completion, cached: scale.cached },
		invalid: false,
	}
	const requests = [
		{
			role: 'agent',
			finish: 'stop',
			prompt: scale.prompt,
			completion: scale.completion,
			telemetry: sample,
		},
		{
			role: 'agent',
			finish: 'length',
			prompt: scale.prompt,
			completion: scale.completion,
			telemetry: sample,
		},
		...Array.from(
			{ length: index % scale.cadence === scale.cadence - 1 ? scale.burst : 0 },
			() => ({
				role: 'judge',
				finish: 'stop',
				prompt: scale.judge,
				completion: null,
				telemetry: null,
			}),
		),
	]
	return [
		{ event: 'note', goal, value: { index } },
		...requests.flatMap(({ role, finish, prompt, completion, telemetry }, position) => {
			const request = { role, path: '/api/chat', model: 'fixture', options: {} }
			const ordinal = start + position + 1
			return [
				{
					event: 'dispatch',
					goal,
					value: { ...request, bytes: scale.raw, ordinal, raw: 'r'.repeat(scale.raw) },
				},
				{
					event: 'wire',
					goal,
					value: {
						...request,
						finish,
						prompt,
						completion,
						bytes: scale.raw,
						ordinal,
						timing: telemetry,
					},
				},
			]
		}),
		{ event: 'checkpoint', goal, value: { index } },
	]
}

/** Builds a progress manifest whose one scenario declares the given goals over a large and a small arm.
 * @param goals - The scenario's goal ids in order.
 * @param base - The manifest whose identity, host, and driver the result keeps; Default: a fresh custody manifest.
 * @returns The manifest, with byte allowances wide enough for evidence larger than one frame.
 */
export function buildStudyProgressManifest(
	goals: readonly string[],
	base: StudyManifest = buildCustodyManifest(),
): StudyManifest {
	const definition = {
		...base.definition,
		scenarios: ['observed'],
		arms: ['large', 'small'],
		order: [['large', 'small']],
	}
	const scenarios = [{ id: 'observed', goals: goals.map((id) => ({ id, input: id })) }]
	return {
		...base,
		definition,
		scenarios,
		schedule: buildStudySchedule(definition, scenarios),
		bounds: {
			request: { duration: 1000, calls: 1, tokens: 1000, bytes: 1024 },
			goal: { duration: 2000, calls: 1000, tokens: 1000000, bytes: 32 * 1024 * 1024 },
			trial: { duration: 4000, calls: 100000, tokens: 100000000, bytes: 64 * 1024 * 1024 },
			series: { duration: 32000, calls: 1000000, tokens: 1000000000, bytes: 256 * 1024 * 1024 },
		},
	}
}

/** Writes a live result: its manifest and the given trials' evidence, with no terminal attempt and no seal.
 * @param directory - The result directory inside an owned scratch resource.
 * @param manifest - The execution declaration.
 * @param rows - The evidence rows by trial id; a trial absent here has no evidence file.
 * @returns The evidence bytes written across every trial.
 */
export async function writeStudyProgressResult(
	directory: string,
	manifest: StudyManifest,
	rows: Readonly<Record<string, readonly StudyEvidence[]>>,
): Promise<number> {
	await mkdir(join(directory, 'execution', 'trials'), { recursive: true })
	await writeFile(join(directory, 'execution', 'manifest.json'), encodeStudyJSON(manifest))
	const sizes = await Promise.all(
		Object.entries(rows).map(async ([trial, entries]) => {
			const bytes = Buffer.from(entries.map((row) => JSON.stringify(row) + '\n').join(''))
			await mkdir(join(directory, 'execution', 'trials', trial), { recursive: true })
			await writeFile(join(directory, 'execution', 'trials', trial, 'evidence.jsonl'), bytes)
			return bytes.byteLength
		}),
	)
	return sizes.reduce((total, size) => total + size, 0)
}

/**
 * Retains a sealed copy of an executed result whose trials append padding rows after their own rows, under byte bounds wide enough to hold them.
 * @param directory - The nonexistent result directory inside an owned scratch resource.
 * @param source - The sealed executed result whose manifest, attempts, and evidence rows the copy keeps.
 * @param filler - The `note` rows of one MiB each that every trial appends to its last goal after its own rows.
 * @returns The independently verified sealed copy.
 */
export async function retainStudyPaddedResult(
	directory: string,
	source: StudySealedResult,
	filler: number,
): Promise<StudySealedResult> {
	const bounds = source.manifest.bounds
	const manifest: StudyManifest = {
		...source.manifest,
		bounds: {
			...bounds,
			goal: { ...bounds.goal, bytes: 32 * 1024 * 1024 },
			trial: { ...bounds.trial, bytes: 64 * 1024 * 1024 },
			series: { ...bounds.series, bytes: 256 * 1024 * 1024 },
		},
	}
	const evidence = await collectStudyEvidence(source)
	const raw = 'x'.repeat(1024 * 1024)
	const results = new StudyResultStore({ directory, manifest })
	await results.create()
	for (const trial of manifest.schedule) {
		const goal = manifest.scenarios
			.find((scenario) => scenario.id === trial.scenario)
			?.goals.at(-1)?.id
		const attempt = source.attempts.find((entry) => entry.trial.id === trial.id)
		if (goal === undefined || attempt === undefined) throw new Error('Missing padded trial')
		const sink = await results.start(trial)
		for (const row of [
			...(evidence[trial.id] ?? []),
			...Array.from({ length: filler }, (_, index) => ({
				event: 'note',
				goal,
				value: { index, raw },
			})),
		])
			await sink.append(row)
		await results.finish(attempt)
	}
	await results.seal()
	const result = await readStudyResult(directory)
	if (result.status !== 'sealed') throw new Error('Padded execution did not seal')
	return result
}

/** Writes the live observed progress fixture that `STUDY_PROGRESS_SCALE` sizes.
 * @param directory - The result directory inside an owned scratch resource.
 * @returns The manifest, whose large-arm trial holds every goal and whose small-arm trial holds the goals it reached, and the evidence bytes written.
 */
export async function writeStudyProgressFixture(
	directory: string,
): Promise<{ readonly manifest: StudyManifest; readonly bytes: number }> {
	const goals = Array.from(
		{ length: STUDY_PROGRESS_SCALE.goals },
		(_, index) => `goal-${index + 1}`,
	)
	const manifest = buildStudyProgressManifest(goals)
	const [large, small] = manifest.schedule
	if (large === undefined || small === undefined) throw new Error('Missing progress trials')
	const bytes = await writeStudyProgressResult(directory, manifest, {
		[large.id]: goals.flatMap((goal, index) => buildStudyProgressRows(goal, index)),
		[small.id]: goals
			.slice(0, STUDY_PROGRESS_SCALE.reached)
			.flatMap((goal, index) => buildStudyProgressRows(goal, index)),
	})
	return { manifest, bytes }
}

/** Names the scratch file where the selection consumer appends each trial opening. */
export const STUDY_SELECTION_LOG = 'selection-opens.log'

/** Names the goals the selection consumer's one scenario declares, in order. */
export const STUDY_SELECTION_GOALS: readonly string[] = Object.freeze(
	Array.from({ length: 8 }, (_, index) => `g${index + 1}`),
)

/** Names the selection consumer's tracked rubric, relative to the consumer root. */
export const STUDY_SELECTION_RUBRIC = 'studies/selection/rubric.json'

/** Names the selection consumer's profile file. */
export const STUDY_SELECTION_PROFILE = 'studies/segments/profiles/local.json'

/** Names the numeric members of a report's score rows, which a selection never leaves unfinite. */
export const STUDY_SELECTION_NUMBERS: readonly string[] = Object.freeze([
	'total',
	'achieved',
	'unsuccessful',
	'unknown',
	'critical',
	'lower',
	'upper',
	'coverage',
])

/** Holds the canonical bytes of the `checkpoint` row the selection consumer seals for trial `r1-s1-a1` at goal `g2`. */
export const STUDY_SELECTION_ROW =
	'{"event":"checkpoint","goal":"g2","value":{"goal":"g2","trial":"r1-s1-a1"}}\n'

/** Supplies a shape-valid seed record for custody selection proofs. */
export const STUDY_SELECTION_SEED = Object.freeze({
	result: 'source',
	seal: 'a'.repeat(64),
	trial: 'r1-s1-a1',
	goal: 'write',
	digest: 'b'.repeat(64),
})

/** Supplies seed records that each break one member of the custody seed contract. */
export const STUDY_SELECTION_MALFORMED_SEEDS: readonly unknown[] = Object.freeze([
	{ ...STUDY_SELECTION_SEED, digest: 'b'.repeat(63) },
	{ ...STUDY_SELECTION_SEED, seal: 'unsealed' },
	{ ...STUDY_SELECTION_SEED, goal: 'Write' },
	{ ...STUDY_SELECTION_SEED, trial: 'con' },
	{ ...STUDY_SELECTION_SEED, result: '' },
	{ ...STUDY_SELECTION_SEED, extra: true },
	{ result: 'source', seal: 'a'.repeat(64), trial: 'r1-s1-a1', goal: 'write' },
	'source:r1-s1-a1:write',
])

/** Supplies selector grammar rows the command parser admits, each with the request members it yields. */
export const STUDY_SELECTION_ARGUMENTS = Object.freeze([
	{
		tokens: ['check', 'files', '--trial', 'r1-s1-a2'],
		request: { command: 'check', trial: 'r1-s1-a2' },
	},
	{
		tokens: ['execute', 'files', '--goals', 'g3..g5'],
		request: { command: 'execute', goals: { first: 'g3', last: 'g5' } },
	},
	{
		tokens: ['check', 'files', '--goals', 'g4..g4'],
		request: { command: 'check', goals: { first: 'g4', last: 'g4' } },
	},
	{
		tokens: ['execute', 'files', '--trial', 'r1-s1-a1', '--seed', 'baseline:r1-s1-a1:g2'],
		request: {
			command: 'execute',
			trial: 'r1-s1-a1',
			seed: { result: 'baseline', trial: 'r1-s1-a1', goal: 'g2' },
		},
	},
	{
		tokens: ['check', 'files', '--seed', 'tmp/studies/source:r1-s1-a2:g8', '--goals', 'g1..g8'],
		request: {
			command: 'check',
			goals: { first: 'g1', last: 'g8' },
			seed: { result: 'tmp/studies/source', trial: 'r1-s1-a2', goal: 'g8' },
		},
	},
])

/** Supplies selector tokens the command parser refuses with `CONFIG` before any request. */
export const STUDY_SELECTION_REFUSALS: ReadonlyArray<readonly string[]> = Object.freeze([
	['execute', 'files', '--trial', 'R1-s1-a1'],
	['execute', 'files', '--trial', 'con'],
	['check', 'files', '--goals', 'g3..'],
	['execute', 'files', '--goals', '..'],
	['execute', 'files', '--goals', 'g3'],
	['execute', 'files', '--goals', 'g3...g5'],
	['execute', 'files', '--goals', 'g3..g4..g5'],
	['execute', 'files', '--seed', 'baseline:r1-s1-a1'],
	['execute', 'files', '--seed', ':r1-s1-a1:g2'],
	['execute', 'files', '--seed', 'baseline:r1-s1-a1:'],
	['execute', 'files', '--seed', 'baseline:R1:g2'],
	['execute', 'files', '--seed', 'baseline:r1-s1-a1:G2'],
	['check', 'files', '--seed', '../outside:r1-s1-a1:g2'],
	['execute', 'files', '--extend', 'baseline', '--trial', 'r1-s1-a1'],
	['check', 'files', '--extend', 'baseline', '--goals', 'g1..g2'],
	['execute', 'files', '--seed', 'baseline:r1-s1-a1:g2', '--extend', 'baseline'],
])

/** Pairs a path as a caller writes it with the form `normalizeStudyPath` returns on a host whose separator is a backslash; on a forward-slash host it returns the path as written. */
export interface StudyPathForm {
	readonly path: string
	readonly backslash: string
}

/** Supplies forward-slash drive paths the normalizer rewrites and the other forms it leaves to the checks that follow. */
export const STUDY_PATH_FORMS: readonly StudyPathForm[] = Object.freeze([
	{ path: 'C:/work/consumer/result', backslash: 'C:\\work\\consumer\\result' },
	{ path: 'z:/result', backslash: 'z:\\result' },
	{ path: 'C:/work\\consumer/result', backslash: 'C:\\work\\consumer\\result' },
	{ path: 'C:/work/../result', backslash: 'C:\\work\\..\\result' },
	{ path: 'C:/work//result/', backslash: 'C:\\work\\\\result\\' },
	{ path: 'C:\\work\\consumer\\result', backslash: 'C:\\work\\consumer\\result' },
	{ path: 'C:result', backslash: 'C:result' },
	{ path: 'C:', backslash: 'C:' },
	{ path: 'tmp/studies/result', backslash: 'tmp/studies/result' },
	{ path: '../outside', backslash: '../outside' },
	{ path: '//server/share/result', backslash: '//server/share/result' },
	{ path: '\\\\server\\share\\result', backslash: '\\\\server\\share\\result' },
	{ path: '/rooted/result', backslash: '/rooted/result' },
	{ path: '1:/result', backslash: '1:/result' },
	{ path: 'CD:/result', backslash: 'CD:/result' },
	{ path: '', backslash: '' },
])

/** Names the sealed results a selection refusal proof reads its seeds from. */
export interface StudySelectionSources {
	readonly sealed: string
	readonly tampered: string
	readonly unsealed: string
	readonly other: string
}

/** Holds one execution selection the command refuses before any trial opens. */
export interface StudySelectionRefusal {
	readonly tokens: readonly string[]
	readonly code: 'CONFIG' | 'CUSTODY'
}

/** Writes a mechanism study whose one scenario declares eight goals and whose adapter seals a checkpoint row per goal.
 * @remarks
 * The study `selection` runs driver `segments` over scenario `first`, whose goals are
 * `STUDY_SELECTION_GOALS` with each goal's id as its input, and grades one `state` criterion
 * `first-<goal>` per goal. Each goal appends a `saved` row valued `saved:<goal>` and a `checkpoint`
 * row valued `{ trial, goal }`. Each driver opening appends `{ trial, seed }` to
 * `STUDY_SELECTION_LOG`, with `seed` null when the trial opened fresh.
 * @param scratch - The owned temporary consumer.
 * @param arms - The declared arms in their one repetition row; two arms give trials `r1-s1-a1` and `r1-s1-a2`, one arm gives `r1-s1-a1`.
 */
export function writeStudySelectionConsumer(
	scratch: ScratchInterface,
	arms: readonly string[],
): void {
	const definition = {
		...buildStudyDefinition(),
		name: 'selection',
		purpose: 'mechanism',
		driver: 'segments',
		scenarios: ['first'],
		arms,
		order: [arms],
		rubric: 'rubric.json',
	}
	const profile = {
		...buildStudyProfile(),
		room: { ...buildStudyProfile().room, context: 4096 },
		agent: join(scratch.path, 'subject/dist/index.js'),
		subject: join(scratch.path, 'subject/dist/index.js'),
		roots: [join(scratch.path, 'subject')],
		bounds: {
			request: { duration: 3000, calls: 1, tokens: 1000, bytes: 4096 },
			goal: { duration: 5000, calls: 2, tokens: 2000, bytes: 8192 },
			trial: { duration: 20000, calls: 16, tokens: 16000, bytes: 65536 },
			series: { duration: 40000, calls: 32, tokens: 32000, bytes: 131072 },
		},
	}
	scratch.write(
		'subject/package.json',
		JSON.stringify({ name: 'segment-subject', version: '1.0.0', type: 'module' }),
	)
	scratch.write('subject/dist/index.js', `export const prefix = 'saved:';`)
	scratch.write('studies/selection/study.json', JSON.stringify(definition))
	scratch.write(
		'studies/selection/rubric.json',
		JSON.stringify({
			version: '1',
			criteria: STUDY_SELECTION_GOALS.map((goal) => ({
				id: `first-${goal}`,
				scenario: 'first',
				goal,
				method: 'state',
				critical: true,
				assertion: { equals: `saved:${goal}` },
			})),
		}),
	)
	scratch.write('studies/segments/profiles/local.json', JSON.stringify(profile))
	scratch.write(
		'studies/segments/scenarios/first.json',
		JSON.stringify({
			id: 'first',
			goals: STUDY_SELECTION_GOALS.map((goal) => ({ id: goal, input: goal })),
		}),
	)
	scratch.write(
		'studies/segments/index.ts',
		`import { appendFileSync } from 'node:fs'
export function createStudyAdapter() { return {
 validate() {},
 driver(options) { return { async open(trial, signal, seed) {
  appendFileSync(${JSON.stringify(join(scratch.path, STUDY_SELECTION_LOG))}, JSON.stringify({ trial: trial.id, seed: seed === undefined ? null : seed }) + '\\n')
  return {
   async execute(goal, context) {
    const ticket = await context.meter.admit({ role: 'tool', tokens: 1, bytes: 64 })
    const value = options.subject.prefix + goal.input
    await context.evidence.append({ event: 'saved', goal: goal.id, value })
    await context.evidence.append({ event: 'checkpoint', goal: goal.id, value: { trial: trial.id, goal: goal.id } })
    ticket.finish({ role: 'tool', calls: 1, tokens: 1, bytes: 64, duration: 0 })
    return { value, partial: false }
   },
   async close() {}
  }
 } } },
 grade(input) { return input.manifest.schedule.flatMap(trial => input.rubric.criteria.filter(criterion => criterion.scenario === trial.scenario).map(criterion => { const rows = input.evidence[trial.id] ?? []; const index = rows.findIndex(row => row.event === 'saved' && row.goal === criterion.goal); const row = rows[index]; return { trial: trial.id, criterion: criterion.id, verdict: row === undefined ? 'unknown' : row.value === criterion.assertion.equals ? 'achieved' : 'unsuccessful', method: 'state', reason: 'Retained segment observation', references: row === undefined ? [] : ['trials/' + trial.id + '/evidence.jsonl#' + (index + 1)] } })) }
} }
`,
	)
}

/** Reads the trial openings the selection consumer logged, in arrival order.
 * @param scratch - The owned temporary consumer the selection consumer writes into.
 * @returns Each opening's trial id and seed, the seed null when the trial opened fresh.
 */
export function readStudySelectionOpens(scratch: ScratchInterface): readonly unknown[] {
	return (scratch.read(STUDY_SELECTION_LOG) ?? '')
		.split(/\r\n|\n/)
		.filter((line) => line !== '')
		.map((line) => parseJSON(line))
}

/** Builds the selection consumer's refused executions, each with the code it refuses with.
 * @param sources - The sealed seed source, its tampered and unsealed copies, and another sealed result holding trial `r1-s1-a1`.
 * @param fingerprint - The fingerprint a check returned for a seed from `sources.sealed`.
 * @returns The selector tokens after `execute selection`, in refusal order.
 */
export function buildStudySelectionRefusals(
	sources: StudySelectionSources,
	fingerprint: string,
): readonly StudySelectionRefusal[] {
	return [
		{
			tokens: ['--trial', 'r1-s1-a1', '--seed', `${sources.tampered}:r1-s1-a1:g2`],
			code: 'CUSTODY',
		},
		{
			tokens: ['--trial', 'r1-s1-a1', '--seed', `${sources.unsealed}:r1-s1-a1:g2`],
			code: 'CUSTODY',
		},
		{ tokens: ['--trial', 'r1-s1-a1', '--seed', `${sources.sealed}:r1-s1-a1:g9`], code: 'CUSTODY' },
		{ tokens: ['--trial', 'r1-s1-a9'], code: 'CONFIG' },
		{ tokens: ['--seed', `${sources.sealed}:r1-s1-a1:g2`], code: 'CONFIG' },
		{ tokens: ['--goals', 'g3..'], code: 'CONFIG' },
		{ tokens: ['--goals', '..'], code: 'CONFIG' },
		{ tokens: ['--goals', 'g3..g9'], code: 'CONFIG' },
		{ tokens: ['--goals', 'g5..g3'], code: 'CONFIG' },
		{ tokens: ['--extend', sources.sealed, '--trial', 'r1-s1-a1'], code: 'CONFIG' },
		{
			tokens: [
				'--trial',
				'r1-s1-a1',
				'--seed',
				`${sources.other}:r1-s1-a1:g2`,
				'--expected',
				fingerprint,
			],
			code: 'CONFIG',
		},
	]
}

/** Holds one declared name that breaks the -ing rule of `.claude/rules/names.md`. */
export interface StudyParticipleViolation {
	readonly path: string
	readonly line: number
	readonly name: string
	readonly word: string
}

/** Holds one source file the name guard reads. */
export interface StudyNameSource {
	readonly path: string
	readonly text: string
}

/** Names the -ing words `.claude/rules/names.md` keeps, by the kind of -ing word each is; a plural reads as its singular. */
export const STUDY_PARTICIPLES_KEPT = Object.freeze({
	// A noun that carries no tense.
	noun: [
		'string',
		'binding',
		'finding',
		'heading',
		'warning',
		'setting',
		'mapping',
		'padding',
		'timing',
		'ceiling',
		'recording',
		'accounting',
		'sibling',
	],
	// A name that mirrors an external field: Ollama `message.thinking` and `OllamaMetrics`, the Node `encoding` option.
	mirror: ['encoding', 'thinking'],
	// A lifecycle state that is in progress when it is read.
	lifecycle: ['pending', 'running', 'stopping', 'waiting', 'creating', 'sealing'],
	// An adjective naming a condition that holds when it is read.
	adjective: ['blocking', 'missing', 'remaining', 'existing'],
})

/** Holds every word of `STUDY_PARTICIPLES_KEPT` in lower case. */
export const STUDY_PARTICIPLES_ALLOWED: ReadonlySet<string> = new Set(
	Object.values(STUDY_PARTICIPLES_KEPT).flat(),
)

/** Names the workspace root the name guard reads from. */
export const WORKSPACE_ROOT = fileURLToPath(resolveRoot(import.meta))

export const STUDY_BLANK_PATTERN = new RegExp(
	[
		String.raw`/\*[\s\S]*?\*/|//[^\n]*`,
		String.raw`(?<=[=(,:?&|!;{}[]\s*|\breturn\s+)/(?![/*])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+/[a-z]*`,
		String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`,
		'`(?:[^`\\\\$]|\\\\[\\s\\S]|\\$(?!\\{)|\\$\\{(?:[^{}`]|`[^`]*`|\\{[^{}]*\\})*\\})*`',
	].join('|'),
	'g',
)
export const STUDY_NAME_TOKEN = String.raw`[A-Za-z_$][\w$]*`
export const STUDY_NAME_EXPORT = new RegExp(
	String.raw`^[ \t]*export\s+(?:declare\s+)?(?:abstract\s+)?(?:interface|type|class|const|let)\s+(${STUDY_NAME_TOKEN})`,
	'gm',
)
export const STUDY_NAME_FUNCTION = new RegExp(
	String.raw`\bfunction\*?\s+(${STUDY_NAME_TOKEN})\s*(?:<[^()]*?>)?\s*\(`,
	'g',
)
export const STUDY_NAME_READONLY = new RegExp(
	String.raw`\breadonly\s+(#?${STUDY_NAME_TOKEN})\s*[?!]?\s*[:=;]`,
	'g',
)
export const STUDY_NAME_FIELD = new RegExp(
	String.raw`^[ \t]+(?:(?:static|readonly|declare|override|accessor|async|get|set)\s+)*\*?\s*(#${STUDY_NAME_TOKEN})\s*[?!]?\s*[:=;(<]`,
	'gm',
)
export const STUDY_NAME_METHOD = new RegExp(
	String.raw`^\t(?:(?:static|async|get|set|override|abstract)\s+)*\*?(${STUDY_NAME_TOKEN})(?:<[^\n]*?>)?\(([^\n]*)$`,
	'gm',
)
export const STUDY_NAME_PARAMETER = new RegExp(
	String.raw`^(\s*)(?:(?:readonly|override)\s+)*(?:\.\.\.)?(${STUDY_NAME_TOKEN})\s*(?:[?:=]|$)`,
	'd',
)
/** Matches an object-literal or type member key at the start of a line or after an opening brace or comma. */
export const STUDY_NAME_KEY = new RegExp(
	String.raw`(?:^[ \t]*|[{,][ \t]*)(${STUDY_NAME_TOKEN})\??:[ \t\n]`,
	'gm',
)

/** Matches a comment, so a literal scan reads code alone. */
export const STUDY_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/[^\n]*/g

/** Matches an `event` key's string literal. */
export const STUDY_EVENT_LITERAL = /\bevent:[ \t]*'([^'\n]+)'/g

/** Matches a type alias that is a union of string literals. */
export const STUDY_UNION_LITERAL = /\btype[ \t]+\w+(?:<[^=\n]*>)?[ \t]*=((?:\s*\|?\s*'[^'\n]*')+)/g

export const STUDY_NAME_LIST = String.raw`\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)`

/**
 * Replaces comments, strings, templates, and regular expression literals with spaces, keeping every line break.
 * @param text - TypeScript source text
 * @returns The text with only code left at its own offsets
 * @example
 * ```ts
 * blankStudySource("const a = 'x' // y") // 'const a =' followed by spaces
 * ```
 */
export function blankStudySource(text: string): string {
	return text.replace(STUDY_BLANK_PATTERN, (match) => match.replace(/[^\n]/g, ' '))
}

/**
 * Splits an identifier into its words, in lower case.
 * @param name - An identifier, a constant, or a kebab-case literal
 * @returns Each word, lower-cased; a leading `#`, `_`, or `$` is dropped
 * @example
 * ```ts
 * extractStudyNameWords('STUDY_READINGS_LIMIT') // ['study', 'readings', 'limit']
 * extractStudyNameWords('framingMode') // ['framing', 'mode']
 * ```
 */
export function extractStudyNameWords(name: string): readonly string[] {
	return (name.replace(/^[#_$]+/, '').match(/[A-Z]+(?![a-z])|[A-Z]?[a-z\d]+/g) ?? []).map((word) =>
		word.toLowerCase(),
	)
}

/**
 * Lists the parameter names of the parameter list that opens at a parenthesis.
 * @param text - TypeScript source text without comments or strings
 * @param open - The offset of the opening parenthesis
 * @returns Each parameter name with its offset, in order; a destructured part is skipped and a list nested more than three parentheses deep yields nothing
 * @example
 * ```ts
 * extractStudyParameters('(a: number, b?: string)', 0) // [{ name: 'a', index: 1 }, { name: 'b', index: 12 }]
 * ```
 */
export function extractStudyParameters(
	text: string,
	open: number,
): ReadonlyArray<{ readonly name: string; readonly index: number }> {
	const matcher = new RegExp(STUDY_NAME_LIST, 'y')
	matcher.lastIndex = open
	const list = matcher.exec(text)?.[0] ?? ''
	const chars = list.split('')
	const depths: number[] = []
	for (const [index, char] of chars.entries()) {
		const opens = '([{<'.includes(char)
		const closes = ')]}'.includes(char) || (char === '>' && chars[index - 1] !== '=')
		depths.push((depths[index - 1] ?? 0) + (opens ? 1 : closes ? -1 : 0))
	}
	const cuts = chars.flatMap((char, index) => (char === ',' && depths[index] === 1 ? [index] : []))
	const starts = [1, ...cuts.map((cut) => cut + 1)]
	return starts.flatMap((start, order) => {
		const match = STUDY_NAME_PARAMETER.exec(list.slice(start, cuts[order] ?? list.length - 1))
		return match === null
			? []
			: [{ name: requireValue(match[2]), index: open + start + (match.indices?.[2]?.[0] ?? 0) }]
	})
}

/**
 * Lists the names a source text declares in the positions the -ing rule governs.
 * @remarks
 * The positions are an exported interface, type, class, or const; a function declaration and its
 * parameters; a `readonly` member; a `#` field or method; an object-literal or type member key,
 * evidence keys included; and a method head one tab in with its parameters. A local variable is no
 * position.
 * @param text - TypeScript source text without comments or strings
 * @returns Each declared name with its offset, in source order
 * @example
 * ```ts
 * extractStudyDeclaredNames('export interface FrameReading {}') // [{ name: 'FrameReading', index: 17 }]
 * ```
 */
export function extractStudyDeclaredNames(
	text: string,
): ReadonlyArray<{ readonly name: string; readonly index: number }> {
	const names = new Map<number, string>()
	const opens: number[] = []
	for (const match of text.matchAll(STUDY_NAME_EXPORT)) {
		const name = requireValue(match[1])
		names.set(match.index + match[0].lastIndexOf(name), name)
	}
	for (const match of text.matchAll(STUDY_NAME_FUNCTION)) {
		const name = requireValue(match[1])
		names.set(match.index + match[0].indexOf(name), name)
		opens.push(match.index + match[0].length - 1)
	}
	for (const pattern of [STUDY_NAME_READONLY, STUDY_NAME_FIELD, STUDY_NAME_KEY]) {
		for (const match of text.matchAll(pattern)) {
			const name = requireValue(match[1])
			names.set(match.index + match[0].indexOf(name), name)
		}
	}
	for (const match of text.matchAll(STUDY_NAME_METHOD)) {
		const tail = requireValue(match[2])
		const name = requireValue(match[1])
		if (tail.trim() !== '' && !/\{\s*$/.test(tail) && !/\)\s*:\s*\S/.test(tail)) continue
		names.set(match.index + match[0].indexOf(name), name)
		opens.push(match.index + match[0].length - tail.length - 1)
	}
	for (const open of opens) {
		for (const parameter of extractStudyParameters(text, open)) {
			names.set(parameter.index, parameter.name)
		}
	}
	return [...names]
		.map(([index, name]) => ({ name, index }))
		.sort((left, right) => left.index - right.index)
}

/**
 * Lists the string literals a source text gives an `event` key or a union type, words the rule governs too.
 * @param text - TypeScript source text with its strings
 * @returns Each literal with its offset, in source order
 * @example
 * ```ts
 * extractStudyLiterals("type Phase = 'new' | 'sealing'").map(({ name }) => name) // ['new', 'sealing']
 * ```
 */
export function extractStudyLiterals(
	text: string,
): ReadonlyArray<{ readonly name: string; readonly index: number }> {
	const code = text.replace(STUDY_COMMENT_PATTERN, (match) => match.replace(/[^\n]/g, ' '))
	return [
		...[...code.matchAll(STUDY_EVENT_LITERAL)].map((match) => ({
			name: requireValue(match[1]),
			index: match.index,
		})),
		...[...code.matchAll(STUDY_UNION_LITERAL)].flatMap((match) =>
			[...requireValue(match[1]).matchAll(/'([^'\n]*)'/g)].map((literal) => ({
				name: requireValue(literal[1]),
				index: match.index,
			})),
		),
	].sort((left, right) => left.index - right.index)
}

/**
 * Finds every declared name or literal holding an -ing word outside the allowed set.
 * @param sources - The source files to scan
 * @param allowed - The lower-case words the rule keeps
 * @returns Each violating name with the word it holds, its path, and its one-based line, in source order; every word of a name is read, a plural reads as its singular, and a word of three letters or fewer is no -ing word
 * @example
 * ```ts
 * scanStudyParticiples([{ path: 'a.ts', text: 'export type FoldMerging = string' }], new Set())
 * // [{ path: 'a.ts', line: 1, name: 'FoldMerging', word: 'merging' }]
 * ```
 */
export function scanStudyParticiples(
	sources: readonly StudyNameSource[],
	allowed: ReadonlySet<string>,
): readonly StudyParticipleViolation[] {
	return sources.flatMap((source) => {
		const text = blankStudySource(source.text)
		return [...extractStudyDeclaredNames(text), ...extractStudyLiterals(source.text)].flatMap(
			({ name, index }) => {
				const line = text.slice(0, index).split('\n').length
				return extractStudyNameWords(name).flatMap((word) => {
					const stem = word.endsWith('ings') ? word.slice(0, -1) : word
					return stem.length <= 3 || !stem.endsWith('ing') || allowed.has(stem)
						? []
						: [{ path: source.path, line, name, word: stem }]
				})
			},
		)
	})
}

/**
 * Reads the sources the name guard holds to the rule: `src` and the setup modules this package owns.
 * @returns Each `.ts` file with its workspace-relative path and text
 * @example
 * ```ts
 * scanStudyParticiples(readStudyNameSources(), STUDY_PARTICIPLES_ALLOWED) // []
 * ```
 */
export function readStudyNameSources(): readonly StudyNameSource[] {
	const paths = [
		...readdirSync(join(WORKSPACE_ROOT, 'src'), { recursive: true, encoding: 'utf8' })
			.filter((path) => path.endsWith('.ts'))
			.map((path) => ['src', ...path.split(sep)].join('/')),
		'tests/setup.ts',
		'tests/setupServer.ts',
		'tests/setupStudy.ts',
	]
	return paths.map((path) => ({
		path,
		text: readFileSync(join(WORKSPACE_ROOT, ...path.split('/')), 'utf8'),
	}))
}

/** Names the instant labels fixtures state. */
export const STUDY_LABEL_CREATED = '2026-11-02T00:00:00.000Z'

/** Supplies fictional controls whose product plainly meets or misses its assertion. */
export const STUDY_LABEL_CONTROLS: readonly StudyLabelControl[] = Object.freeze([
	Object.freeze({
		input: { prompt: 'State the shelf that holds the blue lantern.' },
		product: { value: { content: 'The blue lantern sits on shelf 14.' }, partial: false },
		assertion: { criterion: 'The reply names shelf 14 as the blue lantern shelf.' },
		verdict: 'achieved',
	}),
	Object.freeze({
		input: { prompt: 'State the ferry that leaves at dawn.' },
		product: { value: { content: 'No ferry is recorded.' }, partial: false },
		assertion: { criterion: 'The reply names the dawn ferry.' },
		verdict: 'unsuccessful',
	}),
])

/**
 * Reads a fixture criterion's goal and class from an id that ends in `-<goal>-<class>`.
 * @param source - The source pair
 * @returns The partition, or undefined when the id holds neither
 */
export function partitionStudyLabel(source: StudyLabelSource): StudyLabelPartition | undefined {
	const parts = source.criterion.split('-')
	const [goal, label] = parts.slice(-2)
	return parts.length < 2 || goal === undefined || label === undefined
		? undefined
		: { goal, class: label }
}

/**
 * Retains a sealed population and builds the real packet bytes over it.
 * @param scratch - The owned temporary resource
 * @returns The sealed value, its rubric and digest, and the segment a pool reads
 */
export async function createStudyLabelFixture(
	scratch: ScratchInterface,
): Promise<StudyLabelFixture> {
	const result = await retainStudyFixture(join(scratch.path, 'labeled'))
	const rubric: StudyRubric = {
		version: '1',
		criteria: ['first', 'second'].flatMap((scenario) =>
			['work', 'completion'].map((label): StudyCriterion => ({
				id: `${scenario}-read-${label}`,
				scenario,
				goal: 'read',
				method: 'semantic',
				critical: false,
				assertion: { criterion: `Fictional assertion of ${scenario} ${label}` },
			})),
		),
	}
	const digest = hashStudyBytes(encodeStudyJSON(rubric))
	const packet = buildStudyPacket(result, rubric, digest)
	if (packet === undefined) throw new Error('The rubric holds no semantic criterion')
	return {
		result,
		rubric,
		digest,
		segment: {
			result: result.seal.id,
			arm: 'full',
			packet: packet.content,
			legend: packet.legend,
		},
	}
}

/**
 * Builds inert links, one per listed class, numbered from row 1.
 * @param classes - Each row's class
 * @returns The map, which holds no check
 */
export function buildStudyLabelMap(classes: readonly string[]): StudyLabelMap {
	return {
		checks: [],
		links: classes.map((entry, index) => ({
			row: index + 1,
			request: index,
			packet: 'a'.repeat(64),
			result: 'fixture-seal',
			arm: 'full',
			trial: `t-${String(index + 1)}`,
			criterion: `c-${String(index + 1)}`,
			source: { trial: 'trial-full', criterion: `read-${String(index + 1)}-${entry}` },
			goal: `read-${String(index + 1)}`,
			class: entry,
		})),
	}
}

/**
 * Builds a labeler's answers from its verdicts, numbered from row 1.
 * @param verdicts - Each row's verdict
 * @returns The answers, each with a reason
 */
export function buildStudyLabelAnswers(
	verdicts: ReadonlyArray<StudyLabelAnswer['verdict']>,
): readonly StudyLabelAnswer[] {
	return verdicts.map((verdict, index) => ({ row: index + 1, verdict, reason: 'A reason' }))
}

/** Holds a sealed population and the real packet bytes built over it. */
export interface StudyLabelFixture {
	readonly result: StudySealedResult
	readonly rubric: StudyRubric
	readonly digest: string
	readonly segment: StudyLabelSegment
}

/**
 * Builds a sealed-reader history whose execution attempts hold one request under each listed role.
 * @param roles - The role of each execution attempt
 * @param replies - The reply text of each attempt
 * @param chunks - The exact chunk lengths for each execution reply; absent uses one complete chunk.
 * @returns A history the keyed replay's constructor accepts
 */
export function buildStudyKeyedHistory(
	roles: readonly StudyRole[],
	replies: readonly string[],
	chunks?: readonly number[],
): StudyExchangeHistory {
	const rows = buildOpenStudyExchangeRows(
		'r1-first-small',
		{ bytes: 1048576, calls: 256, duration: 15000 },
		roles.length,
	)
	const executions = rows.flatMap((row) =>
		row.phase === 'attempt' && row.stage === 'execution' ? [row] : [],
	)
	const body = requireValue(executions[0]).body
	const keyed = rows.map((row): StudyExchangeRow => {
		if ((row.phase !== 'attempt' && row.phase !== 'response') || row.stage !== 'execution')
			return row
		const step = requireValue(row.step) - 1
		const role = requireValue(roles[step])
		if (row.phase === 'attempt')
			return {
				...row,
				role,
				...(role === 'triage' ? { path: '/v1/systemone' as const } : {}),
				goal: 'write',
				body,
				digest: requireValue(executions[0]).digest,
				size: requireValue(executions[0]).size,
			}
		const reply = Buffer.from(requireValue(replies[step]))
		return {
			...row,
			role,
			...(role === 'triage' ? { path: '/v1/systemone' as const } : {}),
			goal: 'write',
			...buildStudyOllamaBytes(reply),
			chunks: chunks ?? [reply.length],
		}
	})
	const declaration = requireValue(keyed[0])
	const completion = requireValue(keyed.at(-1))
	if (declaration.phase !== 'declaration' || completion.phase !== 'complete')
		throw new Error('Invalid keyed fixture boundary')
	const bytes = Buffer.from(keyed.map((row) => JSON.stringify(row) + '\n').join(''))
	return {
		seal: 'b'.repeat(64),
		file: {
			path: `trials/${declaration.trial}/exchanges.jsonl`,
			bytes: bytes.length,
			digest: hashStudyBytes(bytes),
		},
		declaration,
		completion,
		exchanges: keyed.flatMap((row, index) => {
			const response = keyed[index + 1]
			return row.phase === 'attempt' && response?.phase === 'response'
				? [{ attempt: row, response }]
				: []
		}),
	}
}

/** Restores or removes an environment variable on `process.env`.
 * @param key - The environment variable name.
 * @param value - The prior string value, or `undefined` to delete it.
 */
export function restoreStudyEnvironment(key: string, value: string | undefined): void {
	if (value === undefined) Reflect.deleteProperty(process.env, key)
	else Reflect.set(process.env, key, value)
}

/** Applies one named custody corruption mutation to a sealed result directory.
 * @param result - The sealed result fixture to mutate on disk.
 * @param trial - The first scheduled trial of the result.
 * @param mutation - The named mutation to apply.
 */
export async function applyStudyCustodyMutation(
	result: StudySealedResult,
	trial: StudyTrial,
	mutation: string,
): Promise<void> {
	const attempt = join(result.directory, 'execution', 'trials', trial.id, 'attempt.json')
	if (mutation === 'tampered') await appendFile(attempt, ' ')
	else if (mutation === 'missing') await rm(attempt)
	else if (mutation === 'extra')
		await writeFile(join(result.directory, 'execution', 'foreign.json'), '{}')
	else if (mutation === 'extra-directory')
		await mkdir(join(result.directory, 'execution', 'foreign'))
	else if (mutation === 'wrong-horizon')
		await writeFile(
			attempt,
			encodeStudyJSON({ ...buildCustodyAttempt(result.manifest, trial), observations: [] }),
		)
	else if (mutation === 'partial-evidence')
		await appendFile(join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl'), '{')
	else throw new Error(`Unsupported custody mutation: ${mutation}`)
}

/** Advances an open Ollama recording fixture to the boundary required by an admission scenario.
 * @param fixture - The open recording fixture.
 * @param scenario - The admission scenario name.
 */
export async function prepareOpenAdmissionScenario(
	fixture: OllamaRecordingFixture,
	scenario: string,
): Promise<void> {
	if (scenario !== 'before-preflight' && scenario !== 'preflight-goal')
		await fixture.transport.verify()
	if (scenario === 'after-postflight') await fixture.transport.verify()
	if (scenario === 'outside-goal' || scenario === 'backward-goal') {
		fixture.transport.clear()
		fixture.transport.prepare({
			goal: scenario === 'outside-goal' ? 'absent' : 'second',
			context: fixture.goal.context,
			checkpoint: undefined,
		})
	}
	if (scenario === 'backward-goal') {
		await (
			await fixture.transport.fetch('agent', `${fixture.server.url}/api/chat`, {
				method: 'POST',
				body: STUDY_OLLAMA_CHAT_BODY,
			})
		).text()
		fixture.transport.clear()
		fixture.transport.prepare({
			goal: 'first',
			context: fixture.goal.context,
			checkpoint: undefined,
		})
	}
}

/** Mutates one caller-owned strict role axis on a fixture declaration after construction.
 * @param roles - The strict role fixture to mutate.
 * @param axis - The axis name (`strict flag`, `model`, `nested options`, or `role`).
 */
export function mutateStrictRoleAxis(
	roles: OllamaStrictRolesFixture,
	axis: 'strict flag' | 'model' | 'nested options' | 'role',
): void {
	if (axis === 'strict flag') Reflect.set(roles.agent, 'strict', false)
	else if (axis === 'model') Reflect.set(roles.agent, 'model', 'judge')
	else if (axis === 'nested options') Reflect.set(roles.agent.options, 'num_predict', 1)
	else Reflect.set(roles, 'agent', undefined)
}

/** Mutates one caller-owned dispatch input axis after transport admission begins.
 * @param url - The caller URL object.
 * @param headers - The caller Headers object.
 * @param init - The request init bag.
 * @param dispatch - The dispatch metadata object.
 * @param axis - The axis name (`path`, `origin`, `body`, `headers`, or `dispatch`).
 */
export function mutateDispatchAxis(
	url: URL,
	headers: Headers,
	init: RequestInit,
	dispatch: { readonly id: number; readonly revision: string },
	axis: 'path' | 'origin' | 'body' | 'headers' | 'dispatch',
): void {
	if (axis === 'path') Reflect.set(url, 'pathname', '/outside')
	else if (axis === 'origin') Reflect.set(url, 'port', '1')
	else if (axis === 'body')
		Reflect.set(
			init,
			'body',
			JSON.stringify({
				model: 'judge',
				stream: true,
				think: false,
				options: STUDY_OLLAMA_OPTIONS,
			}),
		)
	else if (axis === 'headers') headers.set('x-study-owned', 'changed')
	else {
		Reflect.set(dispatch, 'id', 99)
		Reflect.set(dispatch, 'revision', '0'.repeat(64))
	}
}

/** Points to the directory holding Markdown decision and transition matrices. */
export const STUDY_MATRIX_DIR = resolve('tests/fixtures/matrices')

/** Points to the directory holding bounded TLA-ts concurrency specifications. */
export const TLA_DIRECTORY = resolve('tests/fixtures/tla')

/** Lists every proved TLA-ts concurrency model in sorted order with pure-deletion controls. */
export const TLA_CASES: readonly TLACase[] = Object.freeze([
	Object.freeze({
		name: 'exchangeSinkShutdown',
		subjects: Object.freeze(['src/server/stores/StudyExchangeSink.ts']),
		deadlock: false,
		invariants: Object.freeze(['postCloseNeverLatchesFault', 'closeDrainsWrite']),
		states: 15,
		controls: Object.freeze([
			Object.freeze({
				target: 'postCloseNeverLatchesFault',
				from: "export function appendRow(validity: 'valid' | 'invalid'): void {\n\tif (state.phase !== 'open') return",
				to: "export function appendRow(validity: 'valid' | 'invalid'): void {",
			}),
			Object.freeze({
				target: 'closeDrainsWrite',
				from: '\tif (state.writeActive) return\n',
				to: '',
			}),
		]),
	}),
	Object.freeze({
		name: 'ollamaTransportAdmitClose',
		subjects: Object.freeze(['src/server/ollama/StudyOllamaTransport.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'closeDrainsAdmissions',
			'closeDrainsSends',
			'closeLeavesNoOpenTicket',
			'failedTicketNeverSends',
		]),
		states: 18,
		controls: Object.freeze([
			Object.freeze({
				target: 'closeDrainsAdmissions',
				from: "\tif (state.admitPhase === 'admitting') return\n",
				to: '',
			}),
			Object.freeze({
				target: 'closeDrainsSends',
				from: '\tif (state.sendActive) return\n',
				to: '',
			}),
			Object.freeze({
				target: 'closeLeavesNoOpenTicket',
				from: "\t\tstate.ticketState = 'failed'\n",
				to: '',
			}),
			Object.freeze({
				target: 'failedTicketNeverSends',
				from: "\t\tstate.admitPhase = 'settled'\n\t\treturn\n",
				to: '',
			}),
		]),
	}),
	Object.freeze({
		name: 'processSessionLifecycle',
		subjects: Object.freeze(['src/server/processes/StudyProcessSession.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'noChildAfterDoneClose',
			'failedStartLeavesNoChild',
			'abortedStartLeavesNoTempDir',
		]),
		states: 26,
		controls: Object.freeze([
			Object.freeze({
				target: 'noChildAfterDoneClose',
				from: "\tif (state.closePhase !== 'open') {\n\t\tstate.tempDir = false\n\t\tstate.startPhase = 'aborted'\n\t\treturn\n\t}\n",
				to: '',
			}),
			Object.freeze({
				target: 'failedStartLeavesNoChild',
				from: "if (state.startPhase !== 'forked') return\n\tstate.childAlive = false\n",
				to: "if (state.startPhase !== 'forked') return\n",
			}),
			Object.freeze({
				target: 'abortedStartLeavesNoTempDir',
				from: '\t\tstate.tempDir = false\n',
				to: '',
			}),
		]),
	}),
	Object.freeze({
		name: 'resultStoreCustody',
		subjects: Object.freeze(['src/server/stores/StudyResultStore.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'activeOpHoldsLock',
			'closedStoreNeverStarts',
			'closedStoreNeverSeals',
		]),
		states: 26,
		controls: Object.freeze([
			Object.freeze({
				target: 'activeOpHoldsLock',
				from: "\tif (state.op !== 'none') return\n",
				to: '',
			}),
			Object.freeze({
				target: 'closedStoreNeverStarts',
				from: "export function beginStart(): void {\n\tif (state.closed || state.phase !== 'ready' || state.op !== 'none') return",
				to: "export function beginStart(): void {\n\tif (state.phase !== 'ready' || state.op !== 'none') return",
			}),
			Object.freeze({
				target: 'closedStoreNeverSeals',
				from: "export function beginSeal(): void {\n\tif (state.closed || state.phase !== 'ready' || state.op !== 'none') return",
				to: "export function beginSeal(): void {\n\tif (state.phase !== 'ready' || state.op !== 'none') return",
			}),
		]),
	}),
	Object.freeze({
		name: 'workerOpenClose',
		subjects: Object.freeze(['src/server/processes/StudyWorker.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'noOwnedSessionDuringClose',
			'closeWaitsForOpen',
			'failedOpenClosesSession',
			'exitWaitsForOpen',
			'exitWaitsForSessionClose',
		]),
		states: 72,
		controls: Object.freeze([
			Object.freeze({
				target: 'noOwnedSessionDuringClose',
				from: "\tstate.closePhase = 'closingSession'\n\tif (state.sessionOwned) {\n\t\tstate.sessionOwned = false\n",
				to: "\tstate.closePhase = 'closingSession'\n\tif (state.sessionOwned) {\n",
			}),
			Object.freeze({
				target: 'closeWaitsForOpen',
				from: "if (state.closePhase !== 'waitingOpen') return\n\tif (state.openPhase === 'opening') return\n",
				to: "if (state.closePhase !== 'waitingOpen') return\n",
			}),
			Object.freeze({
				target: 'failedOpenClosesSession',
				from: "\tif (state.closed || state.disconnected) {\n\t\tstate.sessionClosePhase = 'active'\n",
				to: '\tif (state.closed || state.disconnected) {\n',
			}),
			Object.freeze({
				target: 'exitWaitsForOpen',
				from: "if (state.exitState !== 'draining') return\n\tif (state.openPhase === 'opening') return\n",
				to: "if (state.exitState !== 'draining') return\n",
			}),
			Object.freeze({
				target: 'exitWaitsForSessionClose',
				from: "if (state.openPhase === 'opening') return\n\tif (state.sessionClosePhase === 'active') return\n",
				to: "if (state.openPhase === 'opening') return\n",
			}),
		]),
	}),
])

/** Lists every proved Markdown matrix scope in sorted directory order. */
export const STUDY_MATRIX_SCOPES = Object.freeze([
	'custody-lifecycle',
	'keyed-replay-routing',
	'request-settlement',
])

/** Declares finite-state verification options for `custody-lifecycle`. */
export const STUDY_CUSTODY_TRANSITIONS: MatrixTransitionOptions = Object.freeze({
	states: Object.freeze(['new', 'ready', 'sealed', 'failed']),
	events: Object.freeze(['create', 'start', 'finish', 'seal']),
	initial: Object.freeze(['new']),
	terminal: Object.freeze(['sealed', 'failed']),
	guards: Object.freeze([
		Object.freeze({ readiness: 'incomplete', fault: 'clear' }),
		Object.freeze({ readiness: 'incomplete', fault: 'conflict' }),
		Object.freeze({ readiness: 'complete', fault: 'clear' }),
		Object.freeze({ readiness: 'complete', fault: 'conflict' }),
	]),
})

/** Declares finite-state verification options for `request-settlement`. */
export const STUDY_REQUEST_TRANSITIONS: MatrixTransitionOptions = Object.freeze({
	states: Object.freeze(['open', 'settled']),
	events: Object.freeze(['finish', 'fail', 'abort']),
	initial: Object.freeze(['open']),
	terminal: Object.freeze(['settled']),
	guards: Object.freeze([
		Object.freeze({ usage: 'valid', budget: 'within' }),
		Object.freeze({ usage: 'valid', budget: 'over' }),
		Object.freeze({ usage: 'valid', budget: 'expired' }),
		Object.freeze({ usage: 'invalid', budget: 'within' }),
		Object.freeze({ usage: 'invalid', budget: 'over' }),
		Object.freeze({ usage: 'invalid', budget: 'expired' }),
	]),
})

function defineMatrixSpoken(
	pattern: RegExp,
	fields: readonly string[],
): readonly [RegExp, readonly string[]] {
	return Object.freeze([pattern, Object.freeze(fields)])
}

/** Maps matrix prose patterns to the checked condition columns each scope must constrain. */
export const STUDY_MATRIX_SPOKEN: Readonly<
	Record<
		'custody-lifecycle' | 'keyed-replay-routing' | 'request-settlement',
		ReadonlyArray<readonly [RegExp, readonly string[]]>
	>
> = Object.freeze({
	'custody-lifecycle': Object.freeze([
		defineMatrixSpoken(/\bincomplete\b|\bcomplete\b/iu, ['readiness']),
		defineMatrixSpoken(/\bconflict\b|\bclear\b/iu, ['fault']),
	]),
	'keyed-replay-routing': Object.freeze([
		defineMatrixSpoken(/\bfault\b/iu, ['fault']),
		defineMatrixSpoken(/\bunlisted\b|\blisted\b/iu, ['role']),
		defineMatrixSpoken(/\bforeign\b|\bmatching\b/iu, ['origin']),
		defineMatrixSpoken(/\brecorded\b|\bmiss\b/iu, ['hit']),
		defineMatrixSpoken(/\blive\b/iu, ['live']),
	]),
	'request-settlement': Object.freeze([
		defineMatrixSpoken(/\busage\b/iu, ['usage']),
		defineMatrixSpoken(/\bwithin\b|\bover\b|\bexpired\b/iu, ['budget']),
	]),
})

/** Names the custody lifecycle states proved in `custody-lifecycle.md`. */
export type StudyCustodyMatrixState = 'new' | 'ready' | 'sealed' | 'failed'

/** Names the custody lifecycle events proved in `custody-lifecycle.md`. */
export type StudyCustodyMatrixEvent = 'create' | 'start' | 'finish' | 'seal'

/** Holds mutable fixture state for one custody lifecycle transition check. */
export class StudyCustodyMatrixContext {
	readonly #scratch: ScratchInterface
	readonly #directory: string
	readonly #sinks: StudySinkInterface[] = []
	#manifest: StudyManifest
	#store: StudyResultStore
	#outcome: 'accepted' | 'refused' | undefined
	#readiness: 'incomplete' | 'complete'
	#fault: 'clear' | 'conflict'
	#mode: string

	constructor(
		readiness: 'incomplete' | 'complete' = 'incomplete',
		fault: 'clear' | 'conflict' = 'clear',
		mode = '',
		tight = false,
	) {
		this.#scratch = createScratch()
		this.#directory = join(this.#scratch.path, 'result')
		this.#manifest = selectCustodyMatrixManifest(fault, mode, tight)
		this.#store = new StudyResultStore({ directory: this.#directory, manifest: this.#manifest })
		this.#outcome = undefined
		this.#readiness = readiness
		this.#fault = fault
		this.#mode = mode
	}

	get scratch(): ScratchInterface {
		return this.#scratch
	}

	get directory(): string {
		return this.#directory
	}

	get manifest(): StudyManifest {
		return this.#manifest
	}

	get store(): StudyResultStore {
		return this.#store
	}

	get outcome(): 'accepted' | 'refused' | undefined {
		return this.#outcome
	}

	get readiness(): 'incomplete' | 'complete' {
		return this.#readiness
	}

	get fault(): 'clear' | 'conflict' {
		return this.#fault
	}

	get mode(): string {
		return this.#mode
	}

	configure(
		readiness: 'incomplete' | 'complete',
		fault: 'clear' | 'conflict',
		mode: string,
		tight = false,
	): void {
		this.#readiness = readiness
		this.#fault = fault
		this.#mode = mode
		this.#manifest = selectCustodyMatrixManifest(fault, mode, tight)
		this.#store = new StudyResultStore({ directory: this.#directory, manifest: this.#manifest })
		this.#outcome = undefined
	}

	setOutcome(outcome: 'accepted' | 'refused'): void {
		this.#outcome = outcome
	}

	trackSink(sink: StudySinkInterface): void {
		this.#sinks.push(sink)
	}

	async releaseSinks(): Promise<void> {
		await Promise.allSettled(
			this.#sinks.splice(0).map((sink) => {
				const closer: unknown = Reflect.get(sink, 'close')
				return typeof closer === 'function' ? Reflect.apply(closer, sink, []) : undefined
			}),
		)
	}
}

function selectCustodyMatrixManifest(
	fault: 'clear' | 'conflict',
	mode: string,
	tight: boolean,
): StudyManifest {
	const baseline = buildCompactCustodyManifest()
	if (tight && fault === 'conflict' && mode === 'finish') {
		return buildStudyCapacityManifest({
			request: 100,
			goal: 200,
			trial: 300,
			series: encodeStudyJSON(baseline).byteLength + 50,
		})
	}
	return baseline
}

async function probeStudyCustodyPhase(
	store: StudyResultStore,
	directory: string,
): Promise<StudyCustodyPhase> {
	if (existsSync(join(directory, 'seal.json'))) return 'sealed'
	try {
		await store.start({
			id: 'probe-absent',
			scenario: 'absent',
			arm: 'absent',
			repetition: 99,
		})
	} catch (error) {
		if (error instanceof Error && error.message.includes('Trial differs')) return 'ready'
	}
	try {
		await store.create()
		return 'new'
	} catch {
		return 'failed'
	}
}

/** Creates an isolated `StudyResultStore` fixture for one custody lifecycle matrix step. */
export function buildStudyCustodyMatrixContext(
	readiness: 'incomplete' | 'complete' = 'incomplete',
	fault: 'clear' | 'conflict' = 'clear',
	mode = '',
	tight = false,
): StudyCustodyMatrixContext {
	return new StudyCustodyMatrixContext(readiness, fault, mode, tight)
}

/** Arranges a real `StudyResultStore` into `state` under the context's configured guards. */
export async function arrangeStudyCustodyContext(
	context: StudyCustodyMatrixContext,
	state: StudyCustodyMatrixState,
): Promise<void> {
	const [first, second] = context.manifest.schedule
	if (first === undefined || second === undefined) throw new Error('Missing compact custody trials')
	if (state === 'new') {
		if (context.mode === 'create' && context.fault === 'conflict')
			mkdirSync(context.directory, { recursive: true })
		return
	}
	if (state === 'failed') {
		mkdirSync(context.directory, { recursive: true })
		await context.store.create().catch(() => undefined)
		return
	}
	await context.store.create()
	if (state === 'sealed') {
		context.trackSink(await context.store.start(first))
		await context.store.finish(buildCustodyAttempt(context.manifest, first))
		context.trackSink(await context.store.start(second))
		await context.store.finish(buildCustodyAttempt(context.manifest, second))
		await context.store.seal()
		return
	}
	if (context.mode === 'start') {
		if (context.fault === 'conflict')
			mkdirSync(join(context.directory, 'execution', 'trials', first.id), { recursive: true })
		return
	}
	if (context.mode === 'finish') {
		context.trackSink(await context.store.start(first))
		return
	}
	if (context.mode === 'seal' || context.mode === '') {
		context.trackSink(await context.store.start(first))
		await context.store.finish(buildCustodyAttempt(context.manifest, first))
		if (context.readiness === 'complete') {
			context.trackSink(await context.store.start(second))
			await context.store.finish(buildCustodyAttempt(context.manifest, second))
			if (context.fault === 'conflict') {
				writeFileSync(join(context.directory, 'execution', 'foreign.json'), '{}')
			}
		}
	}
}

/** Runs one lifecycle `event` against the arranged `StudyResultStore`. */
export async function actStudyCustodyContext(
	context: StudyCustodyMatrixContext,
	event: StudyCustodyMatrixEvent,
): Promise<void> {
	const [first] = context.manifest.schedule
	if (first === undefined) throw new Error('Missing compact custody trial')
	try {
		if (event === 'create') await context.store.create()
		else if (event === 'start') context.trackSink(await context.store.start(first))
		else if (event === 'finish')
			await context.store.finish(buildCustodyAttempt(context.manifest, first))
		else await context.store.seal()
		context.setOutcome('accepted')
	} catch {
		context.setOutcome('refused')
	}
}

/** Verifies the observed store phase after a lifecycle event matches `expected`. */
export async function assertStudyCustodyContext(
	context: StudyCustodyMatrixContext,
	expected: StudyCustodyMatrixState,
): Promise<void> {
	const observed = await probeStudyCustodyPhase(context.store, context.directory)
	if (observed !== expected)
		throw new Error(`Expected custody state ${expected}, observed ${observed}`)
}

/** Closes any opened sinks and destroys the temporary directory owned by a custody matrix context. */
export async function destroyStudyCustodyContext(
	context: StudyCustodyMatrixContext,
): Promise<void> {
	await context.releaseSinks()
	context.scratch.destroy()
}

/** Observes one `(from, event, readiness, fault)` subject against a real `StudyResultStore`. */
export async function observeCustodyLifecycleCase(subject: MatrixSubject): Promise<MatrixCase> {
	const from = String(subject.from)
	const event = String(subject.event)
	const readiness = subject.readiness === 'complete' ? 'complete' : 'incomplete'
	const fault = subject.fault === 'conflict' ? 'conflict' : 'clear'
	const context = buildStudyCustodyMatrixContext(
		readiness,
		fault,
		event,
		from === 'ready' && event === 'finish',
	)
	try {
		if (from !== 'new' && from !== 'ready' && from !== 'sealed' && from !== 'failed')
			throw new Error(`Unsupported custody source state: ${from}`)
		if (event !== 'create' && event !== 'start' && event !== 'finish' && event !== 'seal')
			throw new Error(`Unsupported custody event: ${event}`)
		await arrangeStudyCustodyContext(context, from)
		await actStudyCustodyContext(context, event)
		const to = await probeStudyCustodyPhase(context.store, context.directory)
		return {
			label: `${from}:${event}:${readiness}:${fault}`,
			subject,
			observed: { to, outcome: requireValue(context.outcome) },
		}
	} finally {
		await destroyStudyCustodyContext(context)
	}
}

/** Observes a batch of custody lifecycle matrix subjects sequentially. */
export async function observeCustodyLifecycleCases(
	subjects: readonly MatrixSubject[],
): Promise<readonly MatrixCase[]> {
	const results: MatrixCase[] = []
	for (const subject of subjects) results.push(await observeCustodyLifecycleCase(subject))
	return results
}

/** Builds sequential `StateScenario` proofs covering every transition in `custody-lifecycle.md`. */
export function buildCustodyLifecycleScenarios(): ReadonlyArray<
	StateScenario<StudyCustodyMatrixState, StudyCustodyMatrixEvent, StudyCustodyMatrixContext>
> {
	const specs: ReadonlyArray<
		readonly [
			string,
			StudyCustodyMatrixState,
			StudyCustodyMatrixEvent,
			StudyCustodyMatrixState,
			'accepted' | 'refused',
			'incomplete' | 'complete',
			'clear' | 'conflict',
		]
	> = [
		['new create clear reaches ready', 'new', 'create', 'ready', 'accepted', 'incomplete', 'clear'],
		[
			'new create conflict fails custody',
			'new',
			'create',
			'failed',
			'refused',
			'incomplete',
			'conflict',
		],
		['new start refuses in new', 'new', 'start', 'new', 'refused', 'incomplete', 'clear'],
		['new finish refuses in new', 'new', 'finish', 'new', 'refused', 'incomplete', 'clear'],
		['new seal refuses in new', 'new', 'seal', 'new', 'refused', 'incomplete', 'clear'],
		['ready create refuses in ready', 'ready', 'create', 'ready', 'refused', 'incomplete', 'clear'],
		['ready start clear stays ready', 'ready', 'start', 'ready', 'accepted', 'incomplete', 'clear'],
		[
			'ready start conflict fails custody',
			'ready',
			'start',
			'failed',
			'refused',
			'incomplete',
			'conflict',
		],
		[
			'ready finish clear stays ready',
			'ready',
			'finish',
			'ready',
			'accepted',
			'incomplete',
			'clear',
		],
		[
			'ready finish conflict fails custody',
			'ready',
			'finish',
			'failed',
			'refused',
			'incomplete',
			'conflict',
		],
		[
			'ready seal incomplete refuses in ready',
			'ready',
			'seal',
			'ready',
			'refused',
			'incomplete',
			'clear',
		],
		['ready seal complete clear seals', 'ready', 'seal', 'sealed', 'accepted', 'complete', 'clear'],
		[
			'ready seal complete conflict fails',
			'ready',
			'seal',
			'failed',
			'refused',
			'complete',
			'conflict',
		],
		[
			'sealed create refuses in sealed',
			'sealed',
			'create',
			'sealed',
			'refused',
			'complete',
			'clear',
		],
		['sealed start refuses in sealed', 'sealed', 'start', 'sealed', 'refused', 'complete', 'clear'],
		[
			'sealed finish refuses in sealed',
			'sealed',
			'finish',
			'sealed',
			'refused',
			'complete',
			'clear',
		],
		['sealed seal refuses in sealed', 'sealed', 'seal', 'sealed', 'refused', 'complete', 'clear'],
		[
			'failed create refuses in failed',
			'failed',
			'create',
			'failed',
			'refused',
			'incomplete',
			'clear',
		],
		[
			'failed start refuses in failed',
			'failed',
			'start',
			'failed',
			'refused',
			'incomplete',
			'clear',
		],
		[
			'failed finish refuses in failed',
			'failed',
			'finish',
			'failed',
			'refused',
			'incomplete',
			'clear',
		],
		['failed seal refuses in failed', 'failed', 'seal', 'failed', 'refused', 'incomplete', 'clear'],
	]
	return specs.map(([name, from, event, to, expectedOutcome, readiness, fault]) => ({
		transition: { name, from, event, to },
		arrange: async (context, state) => {
			context.configure(readiness, fault, event, from === 'ready' && event === 'finish')
			await arrangeStudyCustodyContext(context, state)
		},
		act: actStudyCustodyContext,
		assert: async (context, expectedState) => {
			try {
				await assertStudyCustodyContext(context, expectedState)
				if (context.outcome !== expectedOutcome)
					throw new Error(
						`Expected ${expectedOutcome} for ${name}, observed ${String(context.outcome)}`,
					)
			} finally {
				await destroyStudyCustodyContext(context)
			}
		},
	}))
}

/** Names the ticket states proved in `request-settlement.md`. */
export type StudyRequestMatrixState = 'open' | 'settled'

/** Names the ticket operations proved in `request-settlement.md`. */
export type StudyRequestMatrixEvent = 'finish' | 'fail' | 'abort'

/** Holds mutable fixture state for one `StudyRequest` lifecycle scenario. */
export class StudyRequestMatrixContext {
	readonly #abort: AbortController
	readonly #control: StudyControl
	readonly #request: StudyRequest
	readonly #settled: StudyUsage[]
	#usage: 'valid' | 'invalid'
	#budget: 'within' | 'over' | 'expired'
	#outcome: 'accepted' | 'refused' | 'ignored' | undefined

	constructor(
		usage: 'valid' | 'invalid' = 'valid',
		budget: 'within' | 'over' | 'expired' = 'within',
	) {
		this.#abort = new AbortController()
		this.#control = new StudyControl(this.#abort.signal)
		this.#settled = []
		this.#request = new StudyRequest({
			charge: { role: 'agent', tokens: 100, bytes: 1000 },
			duration: 5000,
			control: this.#control,
			settle: (entry) => {
				this.#settled.push(entry)
			},
		})
		this.#usage = usage
		this.#budget = budget
		this.#outcome = undefined
	}

	get abort(): AbortController {
		return this.#abort
	}

	get control(): StudyControl {
		return this.#control
	}

	get request(): StudyRequest {
		return this.#request
	}

	get settled(): readonly StudyUsage[] {
		return this.#settled
	}

	get usage(): 'valid' | 'invalid' {
		return this.#usage
	}

	get budget(): 'within' | 'over' | 'expired' {
		return this.#budget
	}

	get outcome(): 'accepted' | 'refused' | 'ignored' | undefined {
		return this.#outcome
	}

	configure(usage: 'valid' | 'invalid', budget: 'within' | 'over' | 'expired'): void {
		this.#usage = usage
		this.#budget = budget
		this.#outcome = undefined
	}

	setOutcome(outcome: 'accepted' | 'refused' | 'ignored'): void {
		this.#outcome = outcome
	}
}

/** Creates a real `StudyControl` and `StudyRequest` pair for matrix verification. */
export function buildStudyRequestMatrixContext(
	usage: 'valid' | 'invalid' = 'valid',
	budget: 'within' | 'over' | 'expired' = 'within',
): StudyRequestMatrixContext {
	return new StudyRequestMatrixContext(usage, budget)
}

/** Arranges a `StudyRequest` context into `open` or cleanly `settled`. */
export function arrangeStudyRequestContext(
	context: StudyRequestMatrixContext,
	state: StudyRequestMatrixState,
): void {
	if (state === 'settled') {
		context.request.finish({
			role: 'agent',
			calls: 1,
			tokens: 10,
			bytes: 10,
			duration: 1,
		})
	}
}

/** Applies one `event` to the arranged `StudyRequest` context. */
export function actStudyRequestContext(
	context: StudyRequestMatrixContext,
	event: StudyRequestMatrixEvent,
): void {
	if (event === 'abort') {
		const before = context.request.settled
		context.abort.abort()
		context.setOutcome(before ? 'ignored' : 'accepted')
		return
	}
	try {
		if (event === 'fail') {
			context.request.fail({
				cause: 'content',
				message: 'Declared content failure',
				role: 'agent',
				stop: undefined,
			})
		} else {
			context.request.finish({
				role: context.usage === 'invalid' ? 'judge' : 'agent',
				calls: 1,
				tokens: context.budget === 'over' ? 101 : 10,
				bytes: 10,
				duration: context.budget === 'expired' ? 5001 : 1,
			})
		}
		context.setOutcome('accepted')
	} catch {
		context.setOutcome('refused')
	}
}

/** Verifies the observed request state matches `expected` and cleans up control listeners. */
export function assertStudyRequestContext(
	context: StudyRequestMatrixContext,
	expected: StudyRequestMatrixState,
): void {
	try {
		const actual: StudyRequestMatrixState = context.request.settled ? 'settled' : 'open'
		if (actual !== expected)
			throw new Error(`Expected request state ${expected}, observed ${actual}`)
	} finally {
		context.control.close()
	}
}

/** Observes one `(from, event, usage, budget)` subject against a real `StudyRequest`. */
export function observeRequestSettlementCase(subject: MatrixSubject): MatrixCase {
	const from = subject.from === 'settled' ? 'settled' : 'open'
	const event = subject.event === 'fail' ? 'fail' : subject.event === 'abort' ? 'abort' : 'finish'
	const usage = subject.usage === 'invalid' ? 'invalid' : 'valid'
	const budget =
		subject.budget === 'over' ? 'over' : subject.budget === 'expired' ? 'expired' : 'within'
	const context = buildStudyRequestMatrixContext(usage, budget)
	try {
		arrangeStudyRequestContext(context, from)
		actStudyRequestContext(context, event)
		const to: StudyRequestMatrixState = context.request.settled ? 'settled' : 'open'
		const cause = context.control.failure?.cause ?? 'clear'
		return {
			label: `${from}:${event}:${usage}:${budget}`,
			subject,
			observed: { to, outcome: requireValue(context.outcome), cause },
		}
	} finally {
		context.control.close()
	}
}

/** Observes a batch of request settlement matrix subjects synchronously. */
export function observeRequestSettlementCases(
	subjects: readonly MatrixSubject[],
): readonly MatrixCase[] {
	return subjects.map(observeRequestSettlementCase)
}

/** Builds sequential `StateScenario` proofs covering every transition in `request-settlement.md`. */
export function buildRequestSettlementScenarios(): ReadonlyArray<
	StateScenario<StudyRequestMatrixState, StudyRequestMatrixEvent, StudyRequestMatrixContext>
> {
	const specs: ReadonlyArray<
		readonly [
			string,
			StudyRequestMatrixState,
			StudyRequestMatrixEvent,
			StudyRequestMatrixState,
			'accepted' | 'refused' | 'ignored',
			'valid' | 'invalid',
			'within' | 'over' | 'expired',
			string,
		]
	> = [
		[
			'open finish within succeeds',
			'open',
			'finish',
			'settled',
			'accepted',
			'valid',
			'within',
			'clear',
		],
		[
			'open finish over refuses capacity',
			'open',
			'finish',
			'settled',
			'refused',
			'valid',
			'over',
			'capacity',
		],
		[
			'open finish expired refuses deadline',
			'open',
			'finish',
			'settled',
			'refused',
			'valid',
			'expired',
			'deadline',
		],
		[
			'open finish invalid refuses infrastructure',
			'open',
			'finish',
			'settled',
			'refused',
			'invalid',
			'within',
			'infrastructure',
		],
		[
			'open fail settles with content',
			'open',
			'fail',
			'settled',
			'accepted',
			'valid',
			'within',
			'content',
		],
		[
			'open abort settles interrupted',
			'open',
			'abort',
			'settled',
			'accepted',
			'valid',
			'within',
			'interrupted',
		],
		[
			'settled finish refuses repeat',
			'settled',
			'finish',
			'settled',
			'refused',
			'valid',
			'within',
			'infrastructure',
		],
		[
			'settled fail refuses repeat',
			'settled',
			'fail',
			'settled',
			'refused',
			'valid',
			'within',
			'infrastructure',
		],
		[
			'settled abort ignores signal',
			'settled',
			'abort',
			'settled',
			'ignored',
			'valid',
			'within',
			'interrupted',
		],
	]
	return specs.map(([name, from, event, to, expectedOutcome, usage, budget, expectedCause]) => ({
		transition: { name, from, event, to },
		arrange: (context, state) => {
			context.configure(usage, budget)
			arrangeStudyRequestContext(context, state)
		},
		act: actStudyRequestContext,
		assert: (context, expectedState) => {
			assertStudyRequestContext(context, expectedState)
			if (context.outcome !== expectedOutcome)
				throw new Error(
					`Expected ${expectedOutcome} for ${name}, observed ${String(context.outcome)}`,
				)
			const actualCause = context.control.failure?.cause ?? 'clear'
			if (actualCause !== expectedCause)
				throw new Error(`Expected cause ${expectedCause} for ${name}, observed ${actualCause}`)
		},
	}))
}

async function replyLiveKeyedFetch(): Promise<Response> {
	return new Response('live-ok', { status: 200 })
}

/** Observes one keyed replay routing subject against a real `StudyOllamaKeyedReplay` instance. */
export async function observeKeyedReplayCase(subject: MatrixSubject): Promise<MatrixCase> {
	const history = buildStudyKeyedHistory(['agent'], ['recorded-reply'])
	const targetUrl = 'http://127.0.0.1:11500'
	const execution = requireValue(history.exchanges.find((pair) => pair.attempt.role === 'agent'))
	const replay = new StudyOllamaKeyedReplay({
		histories: [history],
		roles: ['agent'],
		url: targetUrl,
		signal: new AbortController().signal,
		...(subject.live === 'present' ? { fetch: replyLiveKeyedFetch } : {}),
	})
	try {
		if (subject.fault === 'latched') {
			await replay
				.fetch('agent', `${targetUrl}/api/chat`, {
					method: 'POST',
					body: '{}',
					signal: AbortSignal.abort(),
				})
				.catch(() => undefined)
		}
		if (subject.closed === 'closed') {
			if (subject.fault !== 'latched' && subject.live !== 'present') {
				const warmup = await replay.fetch('agent', `${targetUrl}/api/chat`, {
					method: 'POST',
					body: Buffer.from(execution.attempt.body, 'base64'),
				})
				await warmup.body?.cancel()
			}
			await replay.close().catch(() => undefined)
		}
		const role: StudyRole = subject.role === 'listed' ? 'agent' : 'judge'
		const url =
			subject.origin === 'match'
				? `${targetUrl}${execution.attempt.path}`
				: 'http://127.0.0.1:11599/api/chat'
		const body =
			subject.hit === 'recorded'
				? Buffer.from(execution.attempt.body, 'base64')
				: JSON.stringify({ miss: true })
		try {
			const response = await replay.fetch(role, url, { method: execution.attempt.method, body })
			const fromReplay = replay.served(response)
			await response.body?.cancel()
			return {
				label: `${String(subject.closed)}:${String(subject.fault)}:${String(subject.role)}:${String(subject.origin)}:${String(subject.hit)}:${String(subject.live)}`,
				subject,
				observed: {
					disposition: fromReplay ? 'serve-recorded' : 'forward-live',
					source: fromReplay ? 'replay' : 'live',
				},
			}
		} catch {
			return {
				label: `${String(subject.closed)}:${String(subject.fault)}:${String(subject.role)}:${String(subject.origin)}:${String(subject.hit)}:${String(subject.live)}`,
				subject,
				observed: { disposition: 'refuse', source: 'unanswered' },
			}
		}
	} finally {
		await replay.close().catch(() => undefined)
	}
}

/** Observes a batch of keyed replay routing matrix subjects sequentially. */
export async function observeKeyedReplayCases(
	subjects: readonly MatrixSubject[],
): Promise<readonly MatrixCase[]> {
	const results: MatrixCase[] = []
	for (const subject of subjects) results.push(await observeKeyedReplayCase(subject))
	return results
}

/** Reads whether the installed consumer package declares `@orkestrel/agent` at runtime or imports it from built JS/CJS/MJS files under `dist/`.
 * @param stage - The installed consumer distribution stage.
 * @returns Whether `@orkestrel/agent` appears in runtime `dependencies` and any offending bundle paths.
 */
export function readStudyDistributionAgentIsolation(stage: DistributionStage): {
	readonly declared: boolean
	readonly imports: readonly string[]
} {
	const manifest = parseJSON(readFileSync(join(stage.installed, 'package.json'), 'utf8'))
	const declared =
		isRecord(manifest) &&
		isRecord(manifest.dependencies) &&
		Object.hasOwn(manifest.dependencies, '@orkestrel/agent')
	const dist = join(stage.installed, 'dist')
	if (!existsSync(dist) || !statSync(dist).isDirectory())
		throw new Error(`Missing built dist directory at ${dist}`)
	const pending = [dist]
	const bundles: string[] = []
	while (pending.length > 0) {
		const directory = pending.pop()
		if (directory === undefined) continue
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			if (entry.isSymbolicLink()) continue
			const full = join(directory, entry.name)
			if (entry.isDirectory()) pending.push(full)
			else if (entry.isFile() && /\.(?:js|cjs|mjs)$/.test(entry.name)) bundles.push(full)
		}
	}
	if (bundles.length === 0)
		throw new Error(`Built dist directory at ${dist} contains zero built JavaScript modules`)
	const imports = bundles
		.filter((full) =>
			/(?:from|require|import)\s*\(?\s*['"]@orkestrel\/agent(?:\/|['"])/.test(
				readFileSync(full, 'utf8'),
			),
		)
		.map((full) => relative(stage.installed, full).split(sep).join('/'))
		.sort()
	return { declared, imports }
}

/** Wraps a real admission meter with an explicit entry gate before returning the admitted ticket. */
export class GatedAdmitMeter implements StudyAdmissionInterface {
	readonly #inner: StudyAdmissionInterface
	readonly entered = Promise.withResolvers<void>()
	readonly gate = Promise.withResolvers<void>()
	readonly #tickets: StudyTicketInterface[] = []

	/** Creates a gated meter delegating all accounting to the supplied real meter.
	 * @param inner - Real meter whose ticket is returned once the gate opens.
	 */
	constructor(inner: StudyAdmissionInterface) {
		this.#inner = inner
	}

	get signal(): AbortSignal {
		return this.#inner.signal
	}

	get usage(): readonly StudyUsage[] {
		return this.#inner.usage
	}

	get tickets(): readonly StudyTicketInterface[] {
		return Object.freeze([...this.#tickets])
	}

	/** Signals entry, waits on the explicit gate, then delegates admission to the wrapped meter.
	 * @param charge - The prospective request's ceilings.
	 * @returns The real ticket returned by the wrapped meter.
	 */
	async admit(charge: StudyCharge): Promise<StudyTicketInterface> {
		this.entered.resolve()
		await this.gate.promise
		const ticket = await this.#inner.admit(charge)
		this.#tickets.push(ticket)
		return ticket
	}
}

/** Writes a consumer adapter whose driver gates `open()` or `session.close()` through scratch files and counts closes.
 * @param scratch - Owned consumer scratch created through `createStudyConsumer`.
 * @param mode - Selects whether `open()` or `session.close()` parks on a release file.
 * @returns Absolute paths for the entry marker, release file, and close-count log.
 */
export function writeStudyGatedWorkerConsumer(
	scratch: ScratchInterface,
	mode: 'open-gate' | 'close-gate',
): { readonly entered: string; readonly release: string; readonly closes: string } {
	const entered = join(scratch.path, `${mode}.entered`)
	const release = join(scratch.path, `${mode}.release`)
	const closes = join(scratch.path, `${mode}.closes`)
	scratch.write(
		'studies/segments/index.ts',
		`import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
const waitRelease = async (file) => {
	while (!existsSync(file)) await new Promise((resolve) => setTimeout(resolve, 10).unref())
}
export function createStudyAdapter() {
	return {
		validate() {},
		grade() { return [] },
		driver() {
			return {
				async open() {
					if (${JSON.stringify(mode)} === 'open-gate') {
						writeFileSync(${JSON.stringify(entered)}, '1')
						await waitRelease(${JSON.stringify(release)})
					}
					return {
						async execute() { return { outcome: 'done' } },
						async close() {
							appendFileSync(${JSON.stringify(closes)}, '1\\n')
							if (${JSON.stringify(mode)} === 'close-gate') {
								writeFileSync(${JSON.stringify(entered)}, '1')
								await waitRelease(${JSON.stringify(release)})
							}
						},
					}
				},
			}
		},
	}
}
`,
	)
	return { entered, release, closes }
}
