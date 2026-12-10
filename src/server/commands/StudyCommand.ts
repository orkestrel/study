import type {
	StudyAssessment,
	StudyDefinition,
	StudyEntry,
	StudyKeyedSource,
	StudyManifest,
	StudyScenario,
} from '@src/core'
import type { JSONValue } from '@orkestrel/contract'
import type { StreamTargetInterface } from '@orkestrel/console/server'
import type { FileHandle } from 'node:fs/promises'
import type { StudyExchangeHistory, StudySealedResult } from '../stores/types.js'
import type { StudyOllamaKeyedSelection, StudyOllamaReplaySelection } from '../ollama/types.js'
import type {
	StudyCommandInterface,
	StudyCommandOptions,
	StudyExecutionRequest,
	StudyGradeRequest,
	StudyAssessmentContext,
	StudyLabelRequest,
	StudyPreparation,
	StudyReportRequest,
	StudyReportSource,
	StudyProgressRequest,
	StudyHistoryRequest,
	StudyFreezeRequest,
	StudyClosure,
	StudyContinuation,
	StudySegment,
} from './types.js'
import {
	StudyError,
	isStudyError,
	buildStudySchedule,
	filterStudyCriteria,
	filterStudyGoals,
	filterStudySchedule,
	refuseStudyOption,
	validateStudyInputs,
	parseStudyAssessment,
	parseStudyLabelSheet,
	parseStudyProfile,
	parseStudyRubric,
	StudySeries,
	parseStudyJudgments,
} from '@src/core'
import {
	arrayOf,
	canonicalStringify,
	isArray,
	isJSONValue,
	isString,
	lazyOption,
	parseJSON,
	requiredOption,
	resolveOptions,
} from '@orkestrel/contract'
import { isStreamTarget } from '@orkestrel/console/server'
import { randomUUID } from 'node:crypto'
import { constants, writeSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { StudyArtifactLoader } from '../processes/StudyArtifactLoader.js'
import { StudyProcessDriver } from '../processes/StudyProcessDriver.js'
import { StudyDaemonSession } from './StudyDaemonSession.js'
import {
	buildStudyExchangeDeclaration,
	computeStudyInstrumentDigest,
	computeStudyProfileDigest,
	resolveStudyInstrument,
	readStudyKeyedHistories,
	readStudyReplayHistory,
	validateStudyReplayHistory,
	validateStudyReplaySelection,
	validateStudyRuntime,
	valueToWire,
} from '../processes/helpers.js'
import { ArtifactLoader } from '../artifacts/ArtifactLoader.js'
import { relocateArtifactPath, verifyArtifactClosure } from '../artifacts/helpers.js'
import { decodeStudyJSON, encodeStudyJSON, hashStudyBytes, matchesSystemError } from '../helpers.js'
import { STUDY_CUSTODY_BYTES, STUDY_PACKET_DISCLOSURE } from '../stores/constants.js'
import {
	buildStudyPacket,
	checkStudyDirectory,
	collectStudyResults,
	computeStudyPacketDigest,
	readStudyBytes,
	readStudyProgress,
	readStudyResult,
	readStudyExchanges,
	readStudyTrialHistory,
} from '../stores/helpers.js'
import { isStudyCustodyManifest } from '../stores/validators.js'
import { StudyAssessmentStore } from '../stores/StudyAssessmentStore.js'
import { StudyResultStore } from '../stores/StudyResultStore.js'
import { StudyTask } from '../processes/StudyTask.js'
import { STUDY_COMMAND_DURATION, STUDY_COMMAND_GRADER } from './constants.js'
import {
	buildStudyFreezeOptions,
	collectStudyEvidence,
	computeStudyCommandFingerprint,
	computeStudyFixtureDigest,
	computeStudyHistory,
	computeStudyLabelReport,
	computeStudyReport,
	formatStudyProgressSnapshot,
	isStudyContainedPath,
	resolveStudyPath,
	resolveStudyProfile,
	readStudyDeclaration,
	readStudyDeclarationBytes,
	readStudyClosure,
	readStudySeed,
} from './helpers.js'
import { parseStudyArguments } from './parsers.js'
import { isStudyReplaySelection } from '../processes/validators.js'
import { StudyProgressFollow } from './StudyProgressFollow.js'
import { StudyProgressPresenter } from './StudyProgressPresenter.js'

/**
 * Executes validated study operations with execution and grading custody kept independent.
 * @example
 * ```ts
 * declare const entry: string
 * const command = new StudyCommand({ root: process.cwd(), entry })
 * const reply = await command.execute(
 * 	['check', 'assessment', '--profile', 'local'],
 * 	new AbortController().signal,
 * )
 * ```
 */
export class StudyCommand implements StudyCommandInterface {
	readonly #root: string
	readonly #entry: string
	readonly #stdout: StreamTargetInterface
	readonly #stderr: StreamTargetInterface

	/**
	 * Owns the trusted host entry and repository location without reading or writing files.
	 * @param options - The repository root, built trusted application entry, and optional output targets
	 */
	constructor(options: StudyCommandOptions) {
		const resolved = resolveOptions(
			options,
			{
				root: requiredOption(isString, { limit: 'a string path' }),
				entry: requiredOption(isString, { limit: 'a string path' }),
				stdout: lazyOption(isStreamTarget, () => process.stdout, {
					limit: 'a writable stream target',
				}),
				stderr: lazyOption(isStreamTarget, () => process.stderr, {
					limit: 'a writable stream target',
				}),
			},
			{ door: 'StudyCommand', refuse: refuseStudyOption },
		)
		this.#root = resolve(resolved.root)
		this.#entry = resolve(this.#root, resolved.entry)
		this.#stdout = resolved.stdout
		this.#stderr = resolved.stderr
	}

	/**
	 * Parses command tokens once and executes their independent operation.
	 * @param input - The exact command tokens
	 * @param signal - The caller's execution cancellation
	 * @returns Truthful operation metadata or a verified whole-horizon report; undefined when progress streamed directly to `stdout`
	 * @throws StudyError - Thrown when arguments, declarations, identities, or custody fail
	 */
	async execute(input: readonly string[], signal: AbortSignal): Promise<JSONValue | undefined> {
		const request = parseStudyArguments(input)
		signal.throwIfAborted()
		if (request.command === 'check') {
			const continuation =
				request.extend === undefined ? undefined : await this.#extend(request, signal)
			const preparation = await this.#prepare(request, signal)
			if (continuation !== undefined) await this.#extend(request, signal, preparation)
			const segment = await this.#select(request, preparation.definition, preparation.scenarios)
			return this.#check(request, preparation, segment, continuation)
		}
		if (request.command === 'execute') return this.#execution(request, signal)
		if (request.command === 'freeze') return this.#freeze(request, signal)
		if (request.command === 'grade') return this.#grade(request, signal)
		if (request.command === 'label') return this.#label(request, signal)
		if (request.command === 'report') return this.#report(request, signal)
		if (request.command === 'progress') return this.#progress(request, signal)
		if (request.command === 'history') return this.#history(request, signal)
		throw new StudyError('CONFIG', 'Unsupported study operation')
	}

	async #freeze(request: StudyFreezeRequest, signal: AbortSignal): Promise<JSONValue> {
		const selection: StudyExecutionRequest = {
			command: 'check',
			target: request.target,
			profile: request.profile,
			out: undefined,
			expected: undefined,
		}
		const original = await this.#prepare(selection, signal)
		const loader = new ArtifactLoader(
			buildStudyFreezeOptions(this.#root, this.#entry, request, original),
		)
		loader.inspect()
		signal.throwIfAborted()
		const closure = await loader.materialize(request.destination)
		const candidate: StudyClosure = {
			closure,
			root: relocateArtifactPath(closure, this.#root),
			entry: relocateArtifactPath(closure, this.#entry),
			target: request.target,
			profile: request.profile,
			source: original.identity,
			identity: original.identity,
			fingerprint: computeStudyCommandFingerprint(
				original.identity,
				original.profile.bounds,
				original.definition,
			),
		}
		const checked = await this.#prepare(selection, signal, candidate)
		if (
			checked.source !== original.source ||
			checked.identity.fixtures !== original.identity.fixtures ||
			hashStudyBytes(encodeStudyJSON(checked.definition)) !==
				hashStudyBytes(encodeStudyJSON(original.definition)) ||
			hashStudyBytes(encodeStudyJSON(checked.rubric)) !==
				hashStudyBytes(encodeStudyJSON(original.rubric))
		)
			throw new StudyError('FAULT', 'Study declarations changed during freezing')
		const publication: StudyClosure = {
			...candidate,
			identity: checked.identity,
			fingerprint: computeStudyCommandFingerprint(
				checked.identity,
				checked.profile.bounds,
				checked.definition,
			),
		}
		original.artifacts.verify()
		loader.verify()
		checked.artifacts.verify()
		verifyArtifactClosure(closure)
		signal.throwIfAborted()
		await writeFile(join(closure.destination, 'closure.json'), encodeStudyJSON(publication), {
			flag: 'wx',
		})
		return valueToWire({
			command: 'freeze',
			path: closure.destination,
			digest: closure.digest,
			fingerprint: publication.fingerprint,
		})
	}

	#closure(request: StudyExecutionRequest): StudyClosure {
		if (request.closure === undefined)
			throw new StudyError('CONFIG', 'Study closure selection is absent')
		const closure = readStudyClosure(resolve(this.#root, request.closure))
		if (closure.target !== request.target || closure.profile !== request.profile)
			throw new StudyError('CONFIG', 'Study closure selectors differ from the checked selection')
		return closure
	}

	async #prepare(
		request: StudyExecutionRequest,
		signal: AbortSignal,
		retained?: StudyClosure,
	): Promise<StudyPreparation> {
		const closure = retained ?? (request.closure === undefined ? undefined : this.#closure(request))
		const root = closure?.root ?? this.#root
		const entry = closure?.entry ?? this.#entry
		const { bundle, definition, scenarios, fixtures, rubric } = await readStudyDeclaration(
			root,
			request.target,
			signal,
		)
		const profileBytes = await readStudyDeclarationBytes(
			root,
			resolveStudyPath(bundle, `profiles/${request.profile}.json`),
		)
		const source = parseStudyProfile(decodeStudyJSON(profileBytes))
		if (source.name !== request.profile)
			throw new StudyError('CONFIG', 'Profile name differs from its selected file')
		if (source.bounds.series.duration > STUDY_COMMAND_DURATION)
			throw new StudyError('CONFIG', 'Series duration exceeds the 24-hour host ceiling')
		const profile = resolveStudyProfile(root, source, closure?.closure)
		validateStudyInputs(definition, scenarios, rubric, profile)
		signal.throwIfAborted()
		const artifacts = new StudyArtifactLoader({
			root,
			entry,
			profile,
			adapter: join(bundle, 'index.ts'),
			...(closure === undefined ? {} : { closure }),
		})
		const selected = await artifacts.inspect()
		const validation = await new StudyTask({
			root,
			entry,
			adapter: join(bundle, 'index.ts'),
			roots: profile.roots,
			...(closure === undefined ? {} : { closure }),
		}).execute({ operation: 'validate', input: { definition, scenarios, rubric, profile } }, signal)
		if (validation.value !== true || validation.instrument !== selected.instrument)
			throw new StudyError('FAULT', 'Adapter validation identity differs')
		artifacts.verify()
		const preparation: StudyPreparation = {
			bundle,
			definition,
			scenarios: Object.freeze(scenarios),
			rubric,
			profile,
			identity: {
				...selected,
				fixtures: computeStudyFixtureDigest(definition, fixtures),
				profile: computeStudyProfileDigest(source),
			},
			artifacts,
			source: hashStudyBytes(profileBytes),
			...(closure === undefined ? {} : { closure }),
		}
		if (
			request.closure !== undefined &&
			closure !== undefined &&
			(computeStudyCommandFingerprint(preparation.identity, profile.bounds, definition) !==
				closure.fingerprint ||
				hashStudyBytes(encodeStudyJSON(preparation.identity)) !==
					hashStudyBytes(encodeStudyJSON(closure.identity)))
		)
			throw new StudyError(
				'FAULT',
				`Study closure checked identity differs: ${Object.entries(preparation.identity)
					.filter(([name, digest]) =>
						Object.entries(closure.identity).some(
							([key, expected]) => key === name && digest !== expected,
						),
					)
					.map(([name]) => name)
					.join(', ')}`,
			)
		return preparation
	}

	#check(
		request: StudyExecutionRequest,
		preparation: StudyPreparation,
		segment: StudySegment,
		continuation?: StudyContinuation,
	): JSONValue {
		const fingerprint = computeStudyCommandFingerprint(
			preparation.identity,
			preparation.profile.bounds,
			preparation.definition,
			continuation?.ancestor.seal,
			segment.selection,
		)
		const { trial, goals, seed } = request
		return valueToWire({
			command: 'check',
			study: preparation.definition.name,
			purpose: preparation.definition.purpose,
			driver: preparation.definition.driver,
			profile: preparation.profile.name,
			bounds: preparation.profile.bounds,
			identity: preparation.identity,
			provenance: { profile: preparation.source },
			...(preparation.closure === undefined
				? {}
				: {
						closure: {
							digest: preparation.closure.closure.digest,
							source: preparation.closure.source,
						},
					}),
			fingerprint,
			next: [
				'execute',
				preparation.definition.name,
				'--profile',
				preparation.profile.name,
				'--expected',
				fingerprint,
				...(preparation.closure === undefined
					? []
					: ['--closure', preparation.closure.closure.destination]),
				...(continuation === undefined ? [] : ['--extend', continuation.replay.result]),
				...(trial === undefined ? [] : ['--trial', trial]),
				...(goals === undefined ? [] : ['--goals', goals.first + '..' + goals.last]),
				...(seed === undefined
					? []
					: ['--seed', this.#location(seed.result) + ':' + seed.trial + ':' + seed.goal]),
			],
			schedule: segment.schedule,
			...(segment.selection === undefined ? {} : { selection: segment.selection }),
		})
	}

	// Resolves the request's selectors against the declaration before any request or result directory.
	async #select(
		request: StudyExecutionRequest,
		definition: StudyDefinition,
		scenarios: readonly StudyScenario[],
	): Promise<StudySegment> {
		const trials = filterStudySchedule(buildStudySchedule(definition, scenarios), request.trial)
		if (trials.length === 0)
			throw new StudyError(
				'CONFIG',
				`--trial ${request.trial ?? ''} names no scheduled trial; check lists the schedule`,
			)
		if (request.seed !== undefined && request.trial === undefined && trials.length > 1)
			throw new StudyError(
				'CONFIG',
				'--seed requires --trial when the schedule holds more than one trial',
			)
		const named = new Set(trials.map((trial) => trial.scenario))
		const projected = scenarios.map((scenario) =>
			named.has(scenario.id)
				? { ...scenario, goals: filterStudyGoals(scenario.goals, request.goals) }
				: scenario,
		)
		if (projected.some((scenario) => scenario.goals.length === 0))
			throw new StudyError(
				'CONFIG',
				'--goals must name two declared goals of every selected scenario, the first not after the last',
			)
		const seed =
			request.seed === undefined
				? undefined
				: await readStudySeed(
						await this.#result(request.seed.result),
						request.seed.trial,
						request.seed.goal,
					)
		const selection =
			request.trial === undefined && request.goals === undefined && seed === undefined
				? undefined
				: { trial: request.trial, goals: request.goals, seed: seed?.seed }
		return {
			scenarios: selection === undefined ? scenarios : projected,
			schedule: filterStudySchedule(buildStudySchedule(definition, projected), request.trial),
			selection,
			seed: seed?.value,
		}
	}

	async #execution(request: StudyExecutionRequest, signal: AbortSignal): Promise<JSONValue> {
		const continuation =
			request.extend === undefined ? undefined : await this.#extend(request, signal)
		const replayed =
			continuation === undefined && request.replay !== undefined
				? await this.#replay(request, signal)
				: undefined
		const replay = continuation?.replay ?? replayed?.selection
		const keyed = await this.#keyed(request)
		const source =
			replayed?.source ?? (replay === undefined ? undefined : await readStudyResult(replay.result))
		if (source !== undefined && source.status !== 'sealed')
			throw new StudyError('CUSTODY', 'Replay source is not sealed')
		const ancestor =
			continuation?.ancestor ??
			(source === undefined
				? undefined
				: { result: source.manifest.id, seal: source.seal.id, identity: source.manifest.identity })
		const preparation = await this.#prepare(request, signal)
		if (continuation !== undefined) await this.#extend(request, signal, preparation)
		const segment = await this.#select(request, preparation.definition, preparation.scenarios)
		const fingerprint = computeStudyCommandFingerprint(
			preparation.identity,
			preparation.profile.bounds,
			preparation.definition,
			continuation?.ancestor.seal,
			segment.selection,
		)
		if (request.expected !== undefined && request.expected !== fingerprint)
			throw new StudyError('CONFIG', 'Validated execution changed after the supervisor check')
		signal.throwIfAborted()
		const id = randomUUID()
		const qualification = await this.#qualification(preparation)
		signal.throwIfAborted()
		const parent = await this.#temporary()
		signal.throwIfAborted()
		const resumedView =
			request.resume === undefined
				? undefined
				: await readStudyResult(this.#location(request.resume)).catch((error: unknown) => {
						if (matchesSystemError(error, 'ENOENT'))
							throw new StudyError(
								'CUSTODY',
								`Selected resume result is missing: ${request.resume ?? ''}`,
							)
						throw error
					})
		if (resumedView !== undefined && resumedView.status === 'sealed')
			throw new StudyError('CUSTODY', 'Resumed result is already sealed')
		if (resumedView !== undefined && resumedView.manifest === undefined)
			throw new StudyError('CUSTODY', 'Resumed result has no execution manifest')
		const priorManifest = resumedView?.manifest
		if (
			priorManifest !== undefined &&
			(canonicalStringify(priorManifest.definition) !==
				canonicalStringify(preparation.definition) ||
				canonicalStringify(priorManifest.scenarios) !== canonicalStringify(segment.scenarios) ||
				canonicalStringify(priorManifest.schedule) !== canonicalStringify(segment.schedule) ||
				canonicalStringify(priorManifest.bounds) !==
					canonicalStringify(preparation.profile.bounds) ||
				canonicalStringify(priorManifest.record) !==
					canonicalStringify(preparation.profile.record) ||
				canonicalStringify(priorManifest.selection) !== canonicalStringify(segment.selection) ||
				canonicalStringify(priorManifest.ancestor) !== canonicalStringify(ancestor) ||
				canonicalStringify(priorManifest.keyed) !== canonicalStringify(keyed?.source) ||
				priorManifest.identity.runtime !== preparation.identity.runtime ||
				priorManifest.identity.content !== preparation.identity.content ||
				priorManifest.identity.profile !== preparation.identity.profile ||
				priorManifest.identity.fixtures !== preparation.identity.fixtures ||
				priorManifest.identity.agent !== preparation.identity.agent ||
				priorManifest.identity.subject !== preparation.identity.subject ||
				priorManifest.identity.provider !== preparation.identity.provider ||
				priorManifest.identity.instrument !== preparation.identity.instrument)
		)
			throw new StudyError('CONFIG', 'Resumed execution declaration or identity changed')
		const directory =
			resumedView !== undefined
				? resumedView.directory
				: request.out === undefined
					? join(parent, id)
					: this.#file(request.out)
		const tracePath = request.trace === undefined ? undefined : this.#file(request.trace)
		if (tracePath !== undefined && isStudyContainedPath(directory, tracePath))
			throw new StudyError('CONFIG', '--trace path cannot fall inside the result directory')
		if (tracePath !== undefined) {
			const existing = await lstat(tracePath).catch((error: unknown) => {
				if (matchesSystemError(error, 'ENOENT')) return undefined
				throw error
			})
			if (existing !== undefined && (existing.isSymbolicLink() || existing.isDirectory()))
				throw new StudyError('CONFIG', '--trace path must name a writable regular file')
			await mkdir(dirname(tracePath), { recursive: true })
			await checkStudyDirectory(dirname(tracePath))
		}
		const traceHandle =
			tracePath === undefined
				? undefined
				: await open(
						tracePath,
						constants.O_WRONLY |
							constants.O_CREAT |
							constants.O_TRUNC |
							(constants.O_NOFOLLOW ?? 0),
						0o666,
					)
		const presenter = new StudyProgressPresenter({
			stderr: this.#stderr,
			trace: this.#traceWriter(traceHandle),
		})
		const scratch = await mkdtemp(join(parent, 'scratch-'))
		try {
			const priorStore =
				priorManifest === undefined
					? undefined
					: new StudyResultStore({ directory, manifest: priorManifest })
			try {
				const resumed = priorStore === undefined ? undefined : await priorStore.resume()
				const resumedIds = new Set((resumed ?? []).map((entry) => entry.trial.id))
				const pendingSchedule = segment.schedule.filter((trial) => !resumedIds.has(trial.id))
				const daemon =
					pendingSchedule.length === 0 ||
					preparation.profile.provider?.daemon === undefined ||
					replay?.offline === true ||
					keyed?.offline === true
						? undefined
						: new StudyDaemonSession({
								profile: preparation.profile,
								scenarios: segment.scenarios,
								workspace: scratch,
								signal,
							})
				try {
					const startup = await daemon?.start()
					const base = preparation.closure?.root ?? this.#root
					const { agent, subject, provider } = preparation.profile
					const roles: StudyEntry = {
						agent: relative(base, agent).split(sep).join('/'),
						subject: relative(base, subject).split(sep).join('/'),
						provider:
							provider === undefined
								? undefined
								: relative(base, provider.entry).split(sep).join('/'),
					}
					const manifest: StudyManifest = priorManifest ?? {
						id,
						created: new Date().toISOString(),
						definition: preparation.definition,
						scenarios: segment.scenarios,
						identity: preparation.identity,
						...(ancestor === undefined ? {} : { ancestor }),
						...(keyed === undefined ? {} : { keyed: keyed.source }),
						...(segment.selection === undefined ? {} : { selection: segment.selection }),
						schedule: segment.schedule,
						bounds: preparation.profile.bounds,
						...(preparation.profile.record === undefined
							? {}
							: { record: preparation.profile.record }),
						qualification,
						host: {
							node: process.version,
							platform: process.platform,
							architecture: process.arch,
							profile: preparation.source,
							// Keys relative to the executing root, so a grade resolves them against its own install.
							roots: JSON.stringify(
								preparation.profile.roots.map((path) => relative(base, path).split(sep).join('/')),
							),
							entry: JSON.stringify(roles),
							...(startup === undefined ? {} : { daemon: JSON.stringify(startup) }),
						},
					}
					const store = priorStore ?? new StudyResultStore({ directory, manifest })
					try {
						if (priorStore === undefined) await store.create()
						const destinations =
							preparation.profile.record === undefined
								? undefined
								: Object.fromEntries(
										await Promise.all(
											pendingSchedule.map(async (trial) => {
												const scenario = segment.scenarios.find(
													(entry) => entry.id === trial.scenario,
												)
												if (scenario === undefined)
													throw new StudyError('CONFIG', 'Recording scenario is absent')
												const prefix = replay?.prefix[trial.id]
												if (replay !== undefined && prefix === undefined)
													throw new StudyError('CONFIG', 'Replay prefix is absent')
												const declaration = buildStudyExchangeDeclaration(
													preparation.profile,
													trial,
													scenario,
													daemon !== undefined,
													ancestor === undefined || replay === undefined || prefix === undefined
														? undefined
														: {
																...ancestor,
																// A continuation checks its derived prefix here; a replay reuses the histories its selection verified.
																file: (
																	replayed?.histories.find(
																		(history) => history.declaration.trial === trial.id,
																	) ??
																	(await readStudyReplayHistory(replay, preparation.profile, trial))
																).file,
																prefix,
															},
													keyed?.source,
												)
												return [trial.id, await store.exchanges(trial, declaration)] as const
											}),
										),
									)
						const driver = new StudyProcessDriver({
							root: preparation.closure?.root ?? this.#root,
							entry: preparation.closure?.entry ?? this.#entry,
							profile: preparation.profile,
							identity: preparation.identity,
							driver: preparation.definition.driver,
							adapter: join(preparation.bundle, 'index.ts'),
							directory: scratch,
							observer: (milestone) => presenter.trace(milestone),
							...(preparation.closure === undefined ? {} : { closure: preparation.closure }),
							...(destinations === undefined ? {} : { exchanges: destinations }),
							...(replay === undefined ? {} : { replay }),
							...(keyed === undefined ? {} : { keyed: keyed.selection }),
							...(daemon === undefined ? {} : { prepare: daemon.prepare.bind(daemon) }),
						})
						const series = new StudySeries({
							manifest,
							driver,
							store,
							signal,
							observer: (event) => presenter.series(event),
							...(segment.seed === undefined ? {} : { seed: segment.seed }),
							...(request.budget === undefined ? {} : { budget: { duration: request.budget } }),
							...(resumed === undefined ? {} : { resume: resumed }),
						})
						await series.execute()
						const result = series.result
						if (result === undefined) throw new StudyError('FAULT', 'Execution result is absent')
						await daemon?.stop()
						preparation.artifacts.verify()
						if (result.pending.length > 0) {
							return valueToWire({
								command: 'execute',
								status: result.status,
								result: manifest.id,
								path: directory,
								completed: result.attempts.length,
								pending: result.pending.length,
								remaining: result.pending.map((trial) => trial.id),
								fingerprint,
								next: [
									'execute',
									preparation.definition.name,
									'--profile',
									preparation.profile.name,
									'--expected',
									fingerprint,
									...(preparation.closure === undefined
										? []
										: ['--closure', preparation.closure.closure.destination]),
									...(continuation === undefined ? [] : ['--extend', continuation.replay.result]),
									...(replayed === undefined
										? []
										: [
												'--replay',
												replayed.selection.result,
												'--prefix',
												JSON.stringify(replayed.selection.prefix),
												'--offline',
												String(replayed.selection.offline),
											]),
									...(keyed === undefined
										? []
										: [
												'--replay',
												keyed.selection.result,
												'--roles',
												JSON.stringify(keyed.selection.roles),
												'--offline',
												String(keyed.selection.offline),
											]),
									...(tracePath === undefined ? [] : ['--trace', tracePath]),
									'--resume',
									directory,
									...(request.budget === undefined ? [] : ['--budget', String(request.budget)]),
									...(request.trial === undefined ? [] : ['--trial', request.trial]),
									...(request.goals === undefined
										? []
										: ['--goals', request.goals.first + '..' + request.goals.last]),
									...(request.seed === undefined
										? []
										: [
												'--seed',
												this.#location(request.seed.result) +
													':' +
													request.seed.trial +
													':' +
													request.seed.goal,
											]),
								],
							})
						}
						const seal = await store.seal()
						return valueToWire({
							command: 'execute',
							status: result.attempts.some((entry) => entry.failure !== undefined)
								? 'operational-failure'
								: 'completed',
							result: manifest.id,
							path: directory,
							seal: seal.id,
							fingerprint,
							next: [
								'grade',
								directory,
								'--rubric',
								resolveStudyPath(
									resolveStudyPath(join(this.#root, 'studies'), preparation.definition.name),
									preparation.definition.rubric,
								),
							],
						})
					} finally {
						if (priorStore === undefined) await store.close()
					}
				} finally {
					await daemon?.stop()
				}
			} finally {
				await priorStore?.close()
			}
		} finally {
			presenter.close()
			await traceHandle?.close()
			await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
		}
	}

	// Resolves a keyed selection against its sealed source before any request or result directory.
	async #keyed(request: StudyExecutionRequest): Promise<
		| {
				readonly selection: StudyOllamaKeyedSelection
				readonly source: StudyKeyedSource
				readonly offline: boolean
		  }
		| undefined
	> {
		if (request.keyed === undefined) return undefined
		const selection = { ...request.keyed, result: this.#file(request.keyed.result) }
		const closure = request.closure === undefined ? undefined : this.#closure(request)
		const root = closure?.root ?? this.#root
		const { bundle } = await readStudyDeclaration(root, request.target)
		const profile = resolveStudyProfile(
			root,
			parseStudyProfile(
				decodeStudyJSON(
					await readStudyDeclarationBytes(
						root,
						resolveStudyPath(bundle, `profiles/${request.profile}.json`),
					),
				),
			),
			closure?.closure,
		)
		if (profile.record === undefined)
			throw new StudyError('CONFIG', 'Keyed replay requires the profile to declare recording')
		const { source } = await readStudyKeyedHistories(selection, profile)
		return { selection, source, offline: selection.offline }
	}

	async #extend(
		request: StudyExecutionRequest,
		signal: AbortSignal,
		preparation?: StudyPreparation,
	): Promise<StudyContinuation> {
		if (request.extend === undefined || request.replay !== undefined)
			throw new StudyError('CONFIG', 'Continuation requires an exclusive ancestor selection')
		const source = await this.#result(request.extend)
		if (
			source.manifest.record === undefined ||
			source.attempts.some(
				(attempt) =>
					attempt.failure !== undefined ||
					attempt.observations.some(
						(observation) =>
							observation.failure !== undefined ||
							observation.product === undefined ||
							observation.product.partial,
					),
			)
		)
			throw new StudyError('CONFIG', 'Continuation requires a complete recorded ancestor')
		const closure = request.closure === undefined ? undefined : this.#closure(request)
		const root = closure?.root ?? this.#root
		const entry = closure?.entry ?? this.#entry
		const { bundle, definition, scenarios } =
			preparation ?? (await readStudyDeclaration(root, request.target, signal))
		const profile =
			preparation?.profile ??
			resolveStudyProfile(
				root,
				parseStudyProfile(
					decodeStudyJSON(
						await readStudyDeclarationBytes(
							root,
							resolveStudyPath(bundle, `profiles/${request.profile}.json`),
						),
					),
				),
				closure?.closure,
			)
		if (profile.record === undefined || profile.settings?.procedure !== undefined)
			throw new StudyError('CONFIG', 'Continuation requires open recording')
		const schedule = buildStudySchedule(definition, scenarios)
		if (
			canonicalStringify(definition) !== canonicalStringify(source.manifest.definition) ||
			canonicalStringify(schedule) !== canonicalStringify(source.manifest.schedule) ||
			scenarios.length !== source.manifest.scenarios.length ||
			!scenarios.every((scenario, index) => {
				const ancestor = source.manifest.scenarios[index]
				return (
					ancestor !== undefined &&
					scenario.id === ancestor.id &&
					scenario.goals.length > ancestor.goals.length &&
					canonicalStringify(scenario.goals.slice(0, ancestor.goals.length)) ===
						canonicalStringify(ancestor.goals)
				)
			})
		)
			throw new StudyError(
				'CONFIG',
				'Continuation definition, schedule or strict goal prefix changed',
			)
		const prefixes: ReadonlyArray<readonly [string, number]> = await Promise.all(
			schedule.map(async (trial) => {
				signal.throwIfAborted()
				const history = await readStudyExchanges(source, trial.id)
				const scenario = scenarios.find((candidate) => candidate.id === trial.scenario)
				if (scenario === undefined)
					throw new StudyError('CONFIG', 'Continuation scenario is absent')
				const declaration = buildStudyExchangeDeclaration(profile, trial, scenario, true)
				if (
					history.declaration.procedure !== undefined ||
					canonicalStringify(history.declaration.models) !==
						canonicalStringify(declaration.models) ||
					history.declaration.configuration !== declaration.configuration ||
					canonicalStringify(history.declaration.maintenance) !==
						canonicalStringify(declaration.maintenance)
				)
					throw new StudyError('CONFIG', 'Continuation recording configuration changed')
				const prefix = history.exchanges.findIndex(({ attempt }) => attempt.stage === 'postflight')
				if (prefix < 0)
					throw new StudyError('CONFIG', 'Continuation ancestor has no complete postflight')
				return [trial.id, prefix] as const
			}),
		)
		const artifacts =
			preparation?.artifacts ??
			new StudyArtifactLoader({
				root,
				entry,
				profile,
				adapter: join(bundle, 'index.ts'),
				...(closure === undefined ? {} : { closure }),
			})
		const identity = await artifacts.inspect()
		if (
			identity.runtime !== source.manifest.identity.runtime ||
			identity.content !== source.manifest.identity.content
		)
			throw new StudyError('CONFIG', 'Continuation runtime or content changed')
		artifacts.verify()
		return {
			replay: { result: source.directory, prefix: Object.fromEntries(prefixes), offline: false },
			ancestor: {
				result: source.manifest.id,
				seal: source.seal.id,
				identity: source.manifest.identity,
			},
		}
	}

	async #replay(
		request: StudyExecutionRequest,
		signal: AbortSignal,
	): Promise<{
		readonly selection: StudyOllamaReplaySelection
		readonly source: StudySealedResult
		readonly histories: readonly StudyExchangeHistory[]
	}> {
		if (!isStudyReplaySelection(request.replay))
			throw new StudyError(
				'CONFIG',
				'Replay requires an explicit sealed source, prefixes and offline behavior',
			)
		const selection = {
			...structuredClone(request.replay),
			result: this.#file(request.replay.result),
		}
		const source = await readStudyResult(selection.result)
		if (source.status !== 'sealed') throw new StudyError('CUSTODY', 'Replay source is not sealed')
		const closure = request.closure === undefined ? undefined : this.#closure(request)
		const root = closure?.root ?? this.#root
		const entry = closure?.entry ?? this.#entry
		const { bundle, definition, scenarios, fixtures } = await readStudyDeclaration(
			root,
			request.target,
			signal,
		)
		const bytes = await readStudyDeclarationBytes(
			root,
			resolveStudyPath(bundle, `profiles/${request.profile}.json`),
		)
		const authored = parseStudyProfile(decodeStudyJSON(bytes))
		const profile = resolveStudyProfile(root, authored, closure?.closure)
		const segment = await this.#select(request, definition, scenarios)
		const retained = source.manifest.selection
		if (
			(segment.selection === undefined
				? undefined
				: hashStudyBytes(encodeStudyJSON(segment.selection))) !==
			(retained === undefined ? undefined : hashStudyBytes(encodeStudyJSON(retained)))
		)
			throw new StudyError(
				'CONFIG',
				'Replay selection differs from its source; repeat the --trial, --goals, and --seed the source used',
			)
		const schedule = segment.schedule
		if (
			canonicalStringify(definition) !== canonicalStringify(source.manifest.definition) ||
			canonicalStringify(segment.scenarios) !== canonicalStringify(source.manifest.scenarios) ||
			canonicalStringify(schedule) !== canonicalStringify(source.manifest.schedule) ||
			computeStudyFixtureDigest(definition, fixtures) !== source.manifest.identity.fixtures ||
			Object.keys(selection.prefix).length !== schedule.length ||
			!schedule.every((trial) => Object.hasOwn(selection.prefix, trial.id))
		)
			throw new StudyError('CONFIG', 'Replay declaration or scheduled membership changed')
		const histories: StudyExchangeHistory[] = []
		for (const trial of schedule) {
			signal.throwIfAborted()
			validateStudyReplaySelection(selection, profile)
			const history = await readStudyTrialHistory(source, trial.id)
			validateStudyReplayHistory(history, source, selection, profile)
			histories.push(history)
		}
		const artifacts = new StudyArtifactLoader({
			root,
			entry,
			profile,
			adapter: join(bundle, 'index.ts'),
			...(closure === undefined ? {} : { closure }),
		})
		const selected = await artifacts.inspect()
		const identity = {
			...selected,
			fixtures: computeStudyFixtureDigest(definition, fixtures),
			profile: computeStudyProfileDigest(authored),
		}
		if (selected.runtime !== source.manifest.identity.runtime)
			throw new StudyError('CONFIG', 'Replay runtime declaration changed')
		if (
			request.expected !== undefined &&
			request.expected !==
				computeStudyCommandFingerprint(
					identity,
					profile.bounds,
					definition,
					undefined,
					segment.selection,
				)
		)
			throw new StudyError('CONFIG', 'Replay execution bounds or declaration changed after check')
		artifacts.verify()
		return { selection, source, histories }
	}

	async #grade(request: StudyGradeRequest, signal: AbortSignal): Promise<JSONValue> {
		const result = await this.#result(request.target)
		const tracked = await readStudyBytes(this.#file(request.rubric), STUDY_CUSTODY_BYTES)
		const declared = parseStudyRubric(decodeStudyJSON(tracked))
		// A goal range grades the projected rubric, retained under its own digest; otherwise the tracked bytes stay.
		const ranged = result.manifest.selection?.goals !== undefined
		const criteria = filterStudyCriteria(declared.criteria, result.manifest.scenarios)
		const rubric = ranged ? { ...declared, criteria } : declared
		const bytes = ranged ? encodeStudyJSON(rubric) : tracked
		const unselected = ranged
			? declared.criteria
					.filter((criterion) => !criteria.includes(criterion))
					.map((criterion) => criterion.id)
			: undefined
		const roots = this.#roots(result.manifest)
		// The child reads and verifies the sealed evidence itself, so its size never meets the frame allowance.
		const evaluated = await new StudyTask({
			root: this.#root,
			entry: this.#entry,
			adapter: join(
				resolveStudyPath(join(this.#root, 'studies'), result.manifest.definition.driver),
				'index.ts',
			),
			roots,
		}).execute(
			{
				operation: 'grade',
				input: {
					directory: result.directory,
					manifest: result.manifest,
					attempts: result.attempts,
					seal: result.seal,
					rubric,
				},
			},
			signal,
		)
		const judgments = parseStudyJudgments(evaluated.value)
		const digest = hashStudyBytes(bytes)
		const packet = buildStudyPacket(result, rubric, digest)
		const assessment: StudyAssessment = {
			result: result.seal.id,
			rubric: digest,
			grader: STUDY_COMMAND_GRADER,
			instrument: evaluated.instrument,
			attempts: result.manifest.schedule.map((trial) => trial.id),
			labels: undefined,
			judgments,
			...(packet === undefined ? {} : { packet: computeStudyPacketDigest(packet) }),
			...(unselected === undefined ? {} : { unselected }),
		}
		const store = new StudyAssessmentStore({
			result,
			rubric: bytes,
			...(packet === undefined ? {} : { packet }),
		})
		const id = await store.write(assessment)
		return valueToWire({
			command: 'grade',
			result: result.manifest.id,
			assessment: id,
			next: ['report', result.directory, '--assessment', id],
			...(packet === undefined
				? {}
				: {
						packet: {
							id: hashStudyBytes(packet.content),
							path: join(result.directory, 'grades', id, `${assessment.packet}.packet.json`),
							disclosure: STUDY_PACKET_DISCLOSURE,
						},
					}),
		})
	}

	async #label(request: StudyLabelRequest, signal: AbortSignal): Promise<JSONValue> {
		const result = await this.#result(request.target)
		const bytes = await readStudyBytes(this.#file(request.labels), STUDY_CUSTODY_BYTES)
		const previous = await this.#assessment(result, request.assessment, bytes)
		if (previous.packet === undefined || previous.assessment.packet === undefined)
			throw new StudyError('EVIDENCE', 'Selected grading has no semantic packet')
		const labels = parseStudyLabelSheet(decodeStudyJSON(bytes))
		const translated = new Map(
			previous.store
				.translate()
				.map((judgment) => [canonicalStringify([judgment.trial, judgment.criterion]), judgment]),
		)
		const methods = new Map(
			previous.rubric.criteria.map((criterion) => [criterion.id, criterion.method]),
		)
		signal.throwIfAborted()
		const assessment: StudyAssessment = {
			...previous.assessment,
			// Binds the preceding grader so equal labels over distinct gradings stay distinct.
			instrument: hashStudyBytes(
				JSON.stringify([previous.assessment.instrument, await this.#instrument()]),
			),
			labels: hashStudyBytes(bytes),
			judgments: previous.assessment.judgments.map((judgment) => {
				const imported = translated.get(canonicalStringify([judgment.trial, judgment.criterion]))
				if (imported !== undefined) return imported
				if (methods.get(judgment.criterion) !== 'semantic') return judgment
				return {
					...judgment,
					verdict: 'unknown',
					method: 'human',
					reason: 'No label in the selected imported packet',
					references: [],
				}
			}),
		}
		const id = await previous.store.write(assessment)
		return valueToWire({
			command: 'label',
			result: result.manifest.id,
			previous: request.assessment,
			assessment: id,
			packet: labels.packet,
			next: ['report', result.directory, '--assessment', id],
		})
	}

	async #report(request: StudyReportRequest, signal: AbortSignal): Promise<JSONValue> {
		const result = await this.#result(request.target)
		const context = await this.#assessment(result, request.assessment)
		const evidence = await collectStudyEvidence(result)
		const source = await this.#source(result.manifest)
		signal.throwIfAborted()
		return valueToWire({
			command: 'report',
			assessment: request.assessment,
			report: computeStudyReport(result, context.rubric, context.assessment, evidence, source),
			labels: computeStudyLabelReport(
				context.labels === undefined
					? undefined
					: parseStudyLabelSheet(decodeStudyJSON(context.labels)),
			),
		})
	}

	// Reads the sealed source a replay names, by its id under the default result directory; undefined when none sits there.
	async #source(manifest: StudyManifest): Promise<StudyReportSource | undefined> {
		const origin = manifest.keyed ?? manifest.ancestor
		if (origin === undefined) return undefined
		const view = await readStudyResult(this.#location(origin.result)).catch((error: unknown) => {
			if (matchesSystemError(error, 'ENOENT')) return undefined
			throw error
		})
		if (view === undefined) return undefined
		if (view.status !== 'sealed') throw new StudyError('CUSTODY', 'Replay source is not sealed')
		return { result: view, evidence: await collectStudyEvidence(view) }
	}

	async #progress(
		request: StudyProgressRequest,
		signal: AbortSignal,
	): Promise<JSONValue | undefined> {
		const path = this.#location(request.target)
		await checkStudyDirectory(path).catch((error: unknown) => {
			if (matchesSystemError(error, 'ENOENT'))
				throw new StudyError('CUSTODY', `Selected result is missing: ${request.target}`)
			throw error
		})
		// The manifest names the adapter and its roots before the reader takes the evidence.
		const bytes = await readStudyBytes(
			join(path, 'execution', 'manifest.json'),
			STUDY_CUSTODY_BYTES,
		).catch((error: unknown) => {
			if (matchesSystemError(error, 'ENOENT'))
				throw new StudyError('CUSTODY', 'Result has no execution manifest')
			throw error
		})
		const manifest = decodeStudyJSON(bytes)
		if (!isStudyCustodyManifest(manifest))
			throw new StudyError('CUSTODY', 'Invalid execution manifest')
		if (request.follow) {
			const horizons = new Map(
				manifest.scenarios.map(
					(scenario) => [scenario.id, scenario.goals.map(({ id }) => id)] as const,
				),
			)
			if (
				request.from !== undefined &&
				manifest.schedule.some(
					(trial) => !(horizons.get(trial.scenario) ?? []).includes(request.from ?? ''),
				)
			)
				throw new StudyError(
					'CONFIG',
					`Goal ${JSON.stringify(request.from)} is not declared by every scheduled scenario`,
				)
			await new StudyProgressFollow({
				directory: path,
				manifest,
				from: request.from,
				format: request.format === 'text' ? 'text' : 'ndjson',
				stdout: this.#stdout,
				signal,
			}).execute()
			return undefined
		}
		const roots = this.#roots(manifest)
		const options = {
			root: this.#root,
			entry: this.#entry,
			adapter: join(
				resolveStudyPath(join(this.#root, 'studies'), manifest.definition.driver),
				'index.ts',
			),
			roots,
		}
		const task = new StudyTask(options)
		const progress = await readStudyProgress(
			path,
			request.from,
			async (targets) => {
				const evaluated = await task.execute({ operation: 'progress', input: { targets } }, signal)
				const projections: unknown = evaluated.value
				if (
					!isArray(projections) ||
					(projections.length !== 0 && projections.length !== targets.length) ||
					!projections.every(isJSONValue)
				)
					throw new StudyError('FAULT', 'Adapter returned invalid progress projections')
				return projections
			},
			Buffer.byteLength(
				JSON.stringify(valueToWire({ ...options, operation: 'progress', input: { targets: [] } })),
			),
		)
		if (request.format !== 'json') {
			for (const line of formatStudyProgressSnapshot(progress, request.format))
				this.#stdout.write(`${line}\n`)
			return undefined
		}
		return valueToWire({ command: 'progress', progress })
	}

	// Reads every result under the selected directory through the custody reader, loading no adapter and writing nothing.
	async #history(request: StudyHistoryRequest, signal: AbortSignal): Promise<JSONValue> {
		const path = this.#location(request.target)
		await checkStudyDirectory(path).catch((error: unknown) => {
			if (matchesSystemError(error, 'ENOENT'))
				throw new StudyError('CUSTODY', `Selected directory is missing: ${request.target}`)
			throw error
		})
		const { sealed, unsealed, refused } = await collectStudyResults(path, signal)
		return valueToWire({
			command: 'history',
			directory: path,
			identities: computeStudyHistory(sealed),
			unsealed,
			refused,
		})
	}

	// Resolves the root keys a result retains against this working root and refuses an entry they do not admit, before any child starts.
	#roots(manifest: StudyManifest): readonly string[] {
		const keys = parseJSON(manifest.host.roots ?? '')
		if (!arrayOf(isString)(keys) || keys.some((key) => isAbsolute(key) || key.includes('\\')))
			throw new StudyError('CONFIG', 'Execution does not retain relative adapter dependency roots')
		const roots = keys.map((key) => resolve(this.#root, ...key.split('/')))
		const instrument = resolveStudyInstrument(this.#entry)
		try {
			validateStudyRuntime(instrument, [...new Set([...roots, instrument])])
		} catch (error) {
			if (!isStudyError(error) || error.code !== 'CONFIG') throw error
			throw new StudyError(
				'CONFIG',
				`${error.message}. The result's dependency roots resolve against this working root, so run this command from a root that installs the packages the execution admitted.`,
			)
		}
		return roots
	}

	#location(target: string): string {
		return isAbsolute(target)
			? resolve(target)
			: target.includes('/')
				? resolveStudyPath(this.#root, target)
				: resolveStudyPath(join(this.#root, 'tmp', 'studies'), target)
	}

	async #result(target: string): Promise<StudySealedResult> {
		const path = this.#location(target)
		const result = await readStudyResult(path).catch((error: unknown) => {
			if (matchesSystemError(error, 'ENOENT'))
				throw new StudyError('CUSTODY', `Selected result is missing: ${target}`)
			throw error
		})
		if (result.status !== 'sealed')
			throw new StudyError('CUSTODY', 'Interrupted execution cannot be graded or reported')
		return result
	}

	// Reads the selected grading through one store, which also holds the labels an import supplies and writes the import's version.
	async #assessment(
		result: StudySealedResult,
		id: string,
		imported?: Uint8Array,
	): Promise<StudyAssessmentContext> {
		const directory = join(result.directory, 'grades', id)
		const raw = await readStudyBytes(join(directory, 'grading.json'), STUDY_CUSTODY_BYTES).catch(
			(error: unknown) => {
				if (matchesSystemError(error, 'ENOENT'))
					throw new StudyError(
						'CUSTODY',
						`Selected grading is missing: ${join(directory, 'grading.json')}`,
					)
				throw error
			},
		)
		if (hashStudyBytes(raw) !== id)
			throw new StudyError('CUSTODY', 'Selected grading differs from its byte identity')
		const declared = parseStudyAssessment(decodeStudyJSON(raw))
		const bytes = await readStudyBytes(
			join(directory, `${declared.rubric}.rubric.json`),
			STUDY_CUSTODY_BYTES,
		)
		const rubric = parseStudyRubric(decodeStudyJSON(bytes))
		const packet =
			declared.packet === undefined
				? undefined
				: {
						content: await readStudyBytes(
							join(directory, `${declared.packet}.packet.json`),
							STUDY_CUSTODY_BYTES,
						),
						legend: await readStudyBytes(
							join(directory, `${declared.packet}.mapping.json`),
							STUDY_CUSTODY_BYTES,
						),
					}
		const store = new StudyAssessmentStore({
			result,
			rubric: bytes,
			...(imported === undefined ? {} : { labels: imported }),
			...(packet === undefined ? {} : { packet }),
		})
		const assessment = await store.read(id)
		if (assessment === undefined)
			throw new StudyError('CUSTODY', `Selected grading is missing: ${directory}`)
		const labels =
			assessment.labels === undefined
				? undefined
				: await readStudyBytes(
						join(directory, `${assessment.labels}.labels.json`),
						STUDY_CUSTODY_BYTES,
					)
		if (
			hashStudyBytes(bytes) !== assessment.rubric ||
			(packet !== undefined && computeStudyPacketDigest(packet) !== assessment.packet) ||
			(labels !== undefined && hashStudyBytes(labels) !== assessment.labels)
		)
			throw new StudyError(
				'CUSTODY',
				'Grading artifacts changed while reading their verified context',
			)
		return { assessment, rubric, bytes, packet, labels, store }
	}

	#file(path: string): string {
		return isAbsolute(path) ? resolve(path) : resolveStudyPath(this.#root, path)
	}

	#temporary(): Promise<string> {
		return ['tmp', 'studies'].reduce(async (previous, name) => {
			const directory = join(await previous, name)
			try {
				await mkdir(directory)
			} catch (error) {
				if (!matchesSystemError(error, 'EEXIST')) throw error
			}
			return checkStudyDirectory(directory)
		}, checkStudyDirectory(this.#root))
	}

	async #qualification(preparation: StudyPreparation): Promise<string | undefined> {
		if (
			preparation.profile.qualification === undefined ||
			preparation.definition.purpose === 'capacity'
		)
			return undefined
		const result = await this.#result(preparation.profile.qualification)
		if (
			result.manifest.definition.purpose !== 'capacity' ||
			hashStudyBytes(encodeStudyJSON(result.manifest.identity)) !==
				hashStudyBytes(encodeStudyJSON(preparation.identity)) ||
			hashStudyBytes(encodeStudyJSON(result.manifest.bounds)) !==
				hashStudyBytes(encodeStudyJSON(preparation.profile.bounds)) ||
			hashStudyBytes(encodeStudyJSON(result.manifest.schedule)) !==
				hashStudyBytes(
					encodeStudyJSON(buildStudySchedule(preparation.definition, preparation.scenarios)),
				) ||
			hashStudyBytes(encodeStudyJSON(result.manifest.scenarios)) !==
				hashStudyBytes(encodeStudyJSON(preparation.scenarios)) ||
			result.attempts.some(
				(attempt) =>
					attempt.failure !== undefined ||
					attempt.observations.some(
						(observation) => observation.failure !== undefined || observation.product === undefined,
					),
			)
		)
			throw new StudyError(
				'CONFIG',
				'Qualification requires a compatible complete capacity result with no operational failures',
			)
		return result.seal.id
	}

	async #instrument(): Promise<string> {
		return computeStudyInstrumentDigest(
			hashStudyBytes(await readStudyBytes(this.#entry, STUDY_CUSTODY_BYTES)),
			new ArtifactLoader({
				entries: [this.#entry],
				roots: [resolveStudyInstrument(this.#entry)],
			}).inspect(),
		)
	}

	#traceWriter(handle: FileHandle | undefined): ((line: string) => void) | undefined {
		if (handle === undefined) return undefined
		return (line) => {
			writeSync(handle.fd, `${line}\n`, undefined, 'utf8')
		}
	}
}
