import type {
	StudyFailure,
	StudyKeyedSource,
	StudyProfile,
	StudyTrial,
	StudyScenario,
} from '@src/core'
import type {
	StudyExchangeDeclaration,
	StudyExchangeDestination,
	StudyExchangeHistory,
	StudyExchangeAncestor,
	StudySealedResult,
} from '../stores/types.js'
import type { StudyOllamaKeyedSelection, StudyOllamaReplaySelection } from '../ollama/types.js'
import type { ArtifactInventory } from '../artifacts/types.js'
import type { JSONValue } from '@orkestrel/contract'
import type { ChildProcess } from 'node:child_process'
import { StudyError } from '@src/core'
import { canonicalStringify, isJSONValue, isRecord, isString } from '@orkestrel/contract'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { containsArtifact, hashStudyBytes, matchesSystemError } from '../helpers.js'
import { computeArtifactContentDigest, resolveArtifactRuntimeRoots } from '../artifacts/helpers.js'
import { STUDY_DRAIN_DURATION, STUDY_PACKAGE } from './constants.js'
import { buildStudyOllamaModels } from '../ollama/helpers.js'
import { isStudyOllamaMetadata } from '../ollama/validators.js'
import { readStudyResult, readStudyTrialHistory } from '../stores/helpers.js'
import { isStudyExchangeDeclaration } from '../stores/validators.js'
import {
	isStudyExchangeDestination,
	isStudyKeyedSelection,
	isStudyReplaySelection,
} from './validators.js'

/** Builds the parent's single recording declaration from its profile, trial and scenario.
 * @param profile - The validated executing profile.
 * @param trial - The scheduled trial identity.
 * @param scenario - The trial's complete ordered goal horizon.
 * @param maintenance - If true, declares the execution-owned daemon's models; if false, declares no maintenance.
 * @param ancestor - The sealed replay source and selected exchange prefix, when replaying.
 * @param keyed - The recording a keyed replay serves from, when one is selected.
 * @returns A validated opening row, with no inferred metadata or replay allowance.
 * @example
 * ```ts
 * declare const profile: StudyProfile
 * declare const trial: StudyTrial
 * declare const scenario: StudyScenario
 * buildStudyExchangeDeclaration(profile, trial, scenario, false).maintenance // []
 * ```
 */
export function buildStudyExchangeDeclaration(
	profile: StudyProfile,
	trial: StudyTrial,
	scenario: StudyScenario,
	maintenance: boolean,
	ancestor?: StudyExchangeAncestor,
	keyed?: StudyKeyedSource,
): StudyExchangeDeclaration {
	if (profile.provider === undefined || profile.settings === undefined)
		throw new StudyError('CONFIG', 'Recording requires provider and explicit wire declarations')
	if (scenario.id !== trial.scenario)
		throw new StudyError('CONFIG', 'Recording scenario differs from its trial')
	const declaration = {
		phase: 'declaration',
		trial: trial.id,
		metadata: profile.settings.metadata,
		procedure: profile.settings.procedure,
		models: buildStudyOllamaModels(profile.provider),
		record: profile.record,
		goals: scenario.goals.map((goal) => goal.id),
		configuration: computeStudyConfigurationDigest(profile),
		maintenance: maintenance ? (profile.provider.daemon?.models ?? []) : [],
		...(ancestor === undefined ? {} : { ancestor }),
		...(keyed === undefined ? {} : { keyed }),
	}
	if (!isStudyExchangeDeclaration(declaration))
		throw new StudyError(
			'CONFIG',
			'Recording requires valid bounds, goals, metadata and optional procedure settings',
		)
	return declaration
}

/** Binds room, driver settings and daemon configuration independently of paths and resource ceilings.
 * @param profile - The executing profile.
 * @returns The canonical configuration's SHA-256 digest.
 * @example
 * ```ts
 * declare const profile: StudyProfile
 * computeStudyConfigurationDigest(profile) === computeStudyConfigurationDigest({ ...profile, roots: [] }) // true
 * ```
 */
export function computeStudyConfigurationDigest(profile: StudyProfile): string {
	const { executable: _executable, ...daemon } = profile.provider?.daemon ?? {}
	return hashStudyBytes(
		canonicalStringify(
			valueToWire({
				room: profile.room,
				settings: profile.settings,
				triage:
					profile.provider === undefined
						? undefined
						: buildStudyOllamaModels(profile.provider).triage,
				daemon: profile.provider?.daemon === undefined ? undefined : daemon,
			}),
		) ?? '',
	)
}

/** Checks the parent's declaration against the profile, trial and optional scenario held by a reader.
 * @param declaration - The parent's single opening row.
 * @param profile - The reader's executing profile.
 * @param trial - The reader's scheduled trial.
 * @param scenario - The complete horizon when the reader holds it.
 * @returns Nothing after checking every member the reader can independently verify.
 * @example
 * ```ts
 * declare const declaration: StudyExchangeDeclaration
 * declare const profile: StudyProfile
 * declare const trial: StudyTrial
 * validateStudyCaptureDeclaration(declaration, profile, trial) // returns when the declaration matches the reader
 * ```
 */
export function validateStudyCaptureDeclaration(
	declaration: StudyExchangeDeclaration,
	profile: StudyProfile,
	trial: StudyTrial,
	scenario?: StudyScenario,
): void {
	if (
		!isStudyExchangeDeclaration(declaration) ||
		profile.provider === undefined ||
		declaration.trial !== trial.id ||
		canonicalStringify(declaration.metadata) !== canonicalStringify(profile.settings?.metadata) ||
		canonicalStringify(declaration.procedure) !== canonicalStringify(profile.settings?.procedure) ||
		canonicalStringify(declaration.models) !==
			canonicalStringify(buildStudyOllamaModels(profile.provider)) ||
		canonicalStringify(declaration.record) !== canonicalStringify(profile.record) ||
		declaration.configuration !== computeStudyConfigurationDigest(profile) ||
		(scenario !== undefined &&
			(scenario.id !== trial.scenario ||
				canonicalStringify(declaration.goals) !==
					canonicalStringify(scenario.goals.map((goal) => goal.id)))) ||
		(declaration.maintenance.length !== 0 &&
			canonicalStringify(declaration.maintenance) !==
				canonicalStringify(profile.provider.daemon?.models))
	)
		throw new StudyError(
			'CONFIG',
			'Recording declaration differs from the executing profile or trial',
		)
}

/** Validates parent preparation output without permitting a destination or allowance substitution.
 * @param original - The parent-reserved destination, or undefined without recording.
 * @param prepared - The callback's retained destination.
 * @returns The validated destination for the worker.
 * @example
 * ```ts
 * readStudyPreparedDestination(undefined, undefined) // undefined without recording
 * ```
 */
export function readStudyPreparedDestination(
	original: StudyExchangeDestination | undefined,
	prepared: StudyExchangeDestination | undefined,
): StudyExchangeDestination | undefined {
	if (
		original === undefined
			? prepared !== undefined
			: !isStudyExchangeDestination(prepared) ||
				prepared.path !== original.path ||
				canonicalStringify(prepared.declaration) !== canonicalStringify(original.declaration)
	)
		throw new StudyError('CUSTODY', 'Trial preparation changed its reserved destination')
	return prepared
}

/** Checks that a replay selection is well formed and that the executing profile declares a provider and valid metadata settings.
 * @param selection - The explicit sealed source and offline behavior.
 * @param profile - The executing profile.
 * @throws StudyError - Thrown with `CONFIG` when the selection is malformed or the profile lacks a provider or valid metadata settings.
 * @example
 * ```ts
 * declare const profile: StudyProfile
 * validateStudyReplaySelection(
 * 	{ result: 'tmp/studies/source', prefix: { 'r1-s1-a1': 4 }, offline: true },
 * 	profile,
 * )
 * ```
 */
export function validateStudyReplaySelection(
	selection: StudyOllamaReplaySelection,
	profile: StudyProfile,
): void {
	if (!isStudyReplaySelection(selection)) throw new StudyError('CONFIG', 'Invalid replay selection')
	if (profile.provider === undefined || !isStudyOllamaMetadata(profile.settings?.metadata))
		throw new StudyError('CONFIG', 'Recording requires valid metadata settings')
}

/** Checks one trial's history from a verified sealed source against the replay selection, the executing profile, and a worker's executing declaration.
 * @param history - The trial's history, read from `source` by `readStudyTrialHistory`.
 * @param source - The sealed source its caller verified once, before reading any trial's history.
 * @param selection - The explicit sealed source and offline behavior.
 * @param profile - The executing profile, whose bounds remain authoritative.
 * @param declaration - The worker's executing declaration, when available.
 * @throws StudyError - Thrown with `CONFIG` when the prefix does not cover the trial, the declaration's ancestor or horizon differs, a live prefix ends outside execution, or the recorded procedure or models differ from the profile.
 * @example
 * ```ts
 * declare const source: StudySealedResult
 * declare const selection: StudyOllamaReplaySelection
 * declare const profile: StudyProfile
 * validateStudyReplayHistory(
 * 	await readStudyTrialHistory(source, 'r1-s1-a1'),
 * 	source,
 * 	selection,
 * 	profile,
 * )
 * ```
 */
export function validateStudyReplayHistory(
	history: StudyExchangeHistory,
	source: StudySealedResult,
	selection: StudyOllamaReplaySelection,
	profile: StudyProfile,
	declaration?: StudyExchangeDeclaration,
): void {
	const prefix = selection.prefix[history.declaration.trial]
	if (
		prefix === undefined ||
		prefix > history.exchanges.length ||
		(selection.offline && prefix !== history.exchanges.length)
	)
		throw new StudyError('CONFIG', 'Replay prefix does not cover its declared trial')
	if (
		declaration !== undefined &&
		(declaration.ancestor === undefined ||
			declaration.ancestor.prefix !== prefix ||
			declaration.ancestor.result !== source.manifest.id ||
			declaration.ancestor.seal !== history.seal ||
			canonicalStringify(declaration.ancestor.identity) !==
				canonicalStringify(source.manifest.identity) ||
			canonicalStringify(declaration.ancestor.file) !== canonicalStringify(history.file) ||
			canonicalStringify(history.declaration.goals) !==
				canonicalStringify(declaration.goals.slice(0, history.declaration.goals.length)))
	)
		throw new StudyError('CONFIG', 'Worker replay ancestor differs from its selection or horizon')
	if (
		!selection.offline &&
		(history.exchanges[prefix - 1]?.attempt.stage === 'postflight' ||
			history.exchanges[prefix]?.attempt.stage === 'preflight' ||
			prefix <= history.declaration.maintenance.length)
	)
		throw new StudyError(
			'CONFIG',
			'Live replay prefix must end after preflight and before postflight',
		)
	if (
		profile.provider === undefined ||
		canonicalStringify(history.declaration.procedure) !==
			canonicalStringify(profile.settings?.procedure) ||
		canonicalStringify(history.declaration.models) !==
			canonicalStringify(buildStudyOllamaModels(profile.provider))
	)
		throw new StudyError('CONFIG', 'Replay declaration differs from recorded execution')
}

/** Rechecks the sealed source and this trial's prefix under the executing profile declaration.
 * @param selection - The explicit sealed source and offline behavior.
 * @param profile - The executing profile, whose bounds remain authoritative.
 * @param trial - The trial whose history must be present.
 * @param declaration - The worker's executing declaration, when available.
 * @returns Complete verified history before any dependent sender or worker starts.
 * @example
 * ```ts
 * declare const selection: StudyOllamaReplaySelection
 * declare const profile: StudyProfile
 * declare const trial: StudyTrial
 * const history = await readStudyReplayHistory(selection, profile, trial)
 * history.exchanges.length >= (selection.prefix[trial.id] ?? 0) // true
 * ```
 */
export async function readStudyReplayHistory(
	selection: StudyOllamaReplaySelection,
	profile: StudyProfile,
	trial: StudyTrial,
	declaration?: StudyExchangeDeclaration,
): Promise<StudyExchangeHistory> {
	validateStudyReplaySelection(selection, profile)
	const result = await readStudyResult(selection.result)
	if (result.status !== 'sealed') throw new StudyError('CUSTODY', 'Replay requires a sealed result')
	const history = await readStudyTrialHistory(result, trial.id)
	validateStudyReplayHistory(history, result, selection, profile, declaration)
	return history
}

/** Reads the verified exchange histories of every trial a keyed recording retains.
 * @param selection - The keyed selection.
 * @param profile - The executing profile, whose serving identities the recording must declare.
 * @returns The sealed source's binding and each trial's history.
 * @throws StudyError - Thrown with `CUSTODY` when the source is unsealed or a row was changed, and with `CONFIG` when it holds no recording or declares other models.
 * @example
 * ```ts
 * await readStudyKeyedHistories({ result, roles: ['judge'], offline: false }, profile)
 * ```
 */
export async function readStudyKeyedHistories(
	selection: StudyOllamaKeyedSelection,
	profile: StudyProfile,
): Promise<{
	readonly source: StudyKeyedSource
	readonly histories: readonly StudyExchangeHistory[]
}> {
	if (!isStudyKeyedSelection(selection)) throw new StudyError('CONFIG', 'Invalid keyed selection')
	const result = await readStudyResult(selection.result)
	if (result.status !== 'sealed')
		throw new StudyError('CUSTODY', 'Keyed replay requires a sealed result')
	if (result.manifest.record === undefined)
		throw new StudyError('CONFIG', 'Keyed replay source holds no recording')
	if (profile.provider === undefined)
		throw new StudyError('CONFIG', 'Keyed replay requires a provider')
	const models = canonicalStringify(buildStudyOllamaModels(profile.provider))
	const histories: StudyExchangeHistory[] = []
	for (const trial of result.manifest.schedule)
		histories.push(await readStudyTrialHistory(result, trial.id))
	if (histories.some((history) => canonicalStringify(history.declaration.models) !== models))
		throw new StudyError('CONFIG', 'Keyed replay source declares other models')
	return {
		source: {
			result: result.manifest.id,
			seal: result.seal.id,
			identity: result.manifest.identity,
			roles: selection.roles,
			offline: selection.offline,
		},
		histories,
	}
}

/** Projects optional domain fields into the JSON wire representation.
 * @param value - An owned domain value with optional undefined fields.
 * @returns A JSON-compatible snapshot.
 * @example Project a wire value
 * ```ts
 * import { valueToWire } from '@orkestrel/study/server'
 *
 * valueToWire({ state: 'ready', failure: undefined }) // { state: 'ready' }
 * ```
 */
export function valueToWire(value: unknown): JSONValue {
	const parsed: unknown = JSON.parse(JSON.stringify(value))
	if (!isJSONValue(parsed)) throw new StudyError('FAULT', 'Invalid study wire value')
	return parsed
}

/** Creates attributable protocol infrastructure failure.
 * @param message - The refused operation or broken boundary.
 * @returns A domain failure that never awards task credit.
 * @example
 * ```ts
 * createStudyProcessFailure('Study IPC is unavailable')
 * // { cause: 'infrastructure', message: 'Study IPC is unavailable', role: undefined, stop: undefined }
 * ```
 */
export function createStudyProcessFailure(message: string): StudyFailure {
	return { cause: 'infrastructure', message, role: undefined, stop: undefined }
}

/** Binds a profile as authored, before resolution, without the host's daemon executable.
 * @param profile - The authored execution settings, with optional absent leaves.
 * @returns The SHA256 digest of the canonical JSON wire representation.
 * @example
 * ```ts
 * declare const profile: StudyProfile
 * computeStudyProfileDigest(profile) // the 64-character SHA-256 hex digest of its canonical wire form
 * ```
 */
export function computeStudyProfileDigest(profile: StudyProfile): string {
	const { executable: _executable, ...daemon } = profile.provider?.daemon ?? {}
	const encoded = canonicalStringify(
		valueToWire({
			...profile,
			provider:
				profile.provider === undefined
					? undefined
					: {
							...profile.provider,
							daemon: profile.provider.daemon === undefined ? undefined : daemon,
						},
		}),
	)
	if (encoded === undefined) throw new StudyError('CONFIG', 'Study profile is not JSON-compatible')
	return hashStudyBytes(encoded)
}

/** Collects the executable entries a profile selects, each canonical path once.
 * @param profile - The resolved execution profile.
 * @returns The agent, subject, and provider entries without repeating a shared entry.
 * @remarks The declared roles stay separate in the profile; only capture and loading deduplicate.
 * @example
 * ```ts
 * declare const profile: StudyProfile
 * collectStudyEntries({ ...profile, provider: undefined, subject: profile.agent }) // [profile.agent]
 * ```
 */
export function collectStudyEntries(profile: StudyProfile): readonly string[] {
	return [
		...new Set([
			profile.agent,
			profile.subject,
			...(profile.provider === undefined ? [] : [profile.provider.entry]),
		]),
	]
}

/** Computes the instrument identity binding trusted runtime bytes to the adapter inventory's content.
 * @param entry - The SHA-256 identity of the trusted runtime entry bytes.
 * @param inventory - The captured adapter inventory, whose files bind by keys relative to its roots' common base.
 * @returns The identity that validation, grading, labels, and trial children must share.
 * @example
 * ```ts
 * declare const entry: string
 * declare const loader: ArtifactLoader
 * computeStudyInstrumentDigest(entry, loader.inspect()) // a 64-character SHA-256 hex digest
 * ```
 */
export function computeStudyInstrumentDigest(entry: string, inventory: ArtifactInventory): string {
	return hashStudyBytes(JSON.stringify([entry, computeArtifactContentDigest(inventory, entry)]))
}

/** Computes one role's bundle identity: its entry's relative key over the admitted packages' code, without the Study executable, the adapter source, or any Study runtime package that does not hold the entry.
 * @remarks
 * Grading compares these identities instead of the instrument, so a later Study release or a
 * changed adapter grades an earlier result whose role packages are unchanged. A Study package that
 * holds the role's own entry stays, because it is then that role's code.
 * @param inventory - A captured inventory of the admitted roots and the adapter source.
 * @param entry - The role's canonical entry path.
 * @returns The SHA-256 identity relative to the remaining packages' common base.
 * @throws StudyError - Thrown with `CONFIG` when no package besides the Study runtime remains.
 * @example
 * ```ts
 * declare const loader: ArtifactLoader
 * declare const agent: string
 * computeStudyBundleDigest(loader.inspect(), agent) // a 64-character SHA-256 hex digest
 * ```
 */
export function computeStudyBundleDigest(inventory: ArtifactInventory, entry: string): string {
	const runtimes = inventory.packages
		.filter(
			(member) =>
				member.name === STUDY_PACKAGE && !containsArtifact(join(member.root, 'dist'), entry),
		)
		.map((member) => member.root)
	const packages = inventory.packages.filter((member) => !runtimes.includes(member.root))
	if (packages.length === 0)
		throw new StudyError('CONFIG', 'Study bundle admits no package besides the Study runtime')
	const { source, ...code } = inventory
	return computeArtifactContentDigest({
		...code,
		entries: [entry],
		packages,
		files: code.files.filter(
			(file) =>
				(source === undefined || !containsArtifact(source.root, file.path)) &&
				!runtimes.some(
					(root) =>
						file.path === join(root, 'package.json') ||
						containsArtifact(join(root, 'dist'), file.path),
				),
		),
	})
}

/** Resolves the actual host package from its trusted executable entry.
 * @param entry - The runtime's own executable, never a consumer-supplied module.
 * @returns The canonical study package root.
 * @example
 * ```ts
 * declare const entry: string
 * resolveStudyInstrument(entry) // the canonical root of the Study package that owns entry
 * ```
 */
export function resolveStudyInstrument(entry: string): string {
	const root = collectStudyAncestors(dirname(realpathSync(entry))).find((directory) => {
		const manifest = join(directory, 'package.json')
		if (!existsSync(manifest)) return false
		const value: unknown = JSON.parse(readFileSync(manifest, 'utf8'))
		return isRecord(value) && value.name === STUDY_PACKAGE
	})
	if (root === undefined) throw new StudyError('CONFIG', 'Cannot locate the study runtime package')
	return root
}

/** Reads the version of the study package that owns an executable entry.
 * @param entry - The installed runtime's executable entry.
 * @returns The non-empty version declared by the owning study package.
 * @throws StudyError - Thrown when no study package owns the entry or its version is absent or empty.
 * @example Read the installed version
 * ```ts
 * import { readStudyVersion } from '@orkestrel/study/server'
 *
 * declare const entry: string
 * readStudyVersion(entry)
 * ```
 */
export function readStudyVersion(entry: string): string {
	const value: unknown = JSON.parse(
		readFileSync(join(resolveStudyInstrument(entry), 'package.json'), 'utf8'),
	)
	if (!isRecord(value) || !isString(value.version) || value.version.length === 0)
		throw new StudyError('CONFIG', 'Study runtime package declares no version')
	return value.version
}

/** Collects a directory and each of its ancestors up to the filesystem root, nearest first.
 * @param directory - The absolute directory to start from.
 * @returns The directory followed by every parent directory, ending at the root.
 * @example
 * ```ts
 * import { parse } from 'node:path'
 *
 * collectStudyAncestors(process.cwd()).at(-1) === parse(process.cwd()).root // true
 * ```
 */
export function collectStudyAncestors(directory: string): readonly string[] {
	const parent = dirname(directory)
	return parent === directory ? [directory] : [directory, ...collectStudyAncestors(parent)]
}

/** Refuses a profile that omits the actual host runtime's declared dependency bytes.
 * @param instrument - The canonical package owning the trusted runtime entry.
 * @param roots - Explicitly admitted package roots, including the instrument.
 * @example
 * ```ts
 * declare const entry: string
 * const instrument = resolveStudyInstrument(entry)
 * validateStudyRuntime(instrument, [instrument]) // returns when the roots hold the runtime's dependencies
 * ```
 */
export function validateStudyRuntime(instrument: string, roots: readonly string[]): void {
	const admitted = new Set(resolveArtifactRuntimeRoots(roots))
	const stack = [instrument]
	const visited = new Set<string>()
	while (stack.length > 0) {
		const root = stack.pop()
		if (root === undefined || visited.has(root)) continue
		visited.add(root)
		if (!admitted.has(root))
			throw new StudyError('CONFIG', `Profile roots omit a runtime dependency: ${root}`)
		const manifest = join(root, 'package.json')
		const value: unknown = JSON.parse(readFileSync(manifest, 'utf8'))
		if (!isRecord(value) || value.dependencies === undefined) continue
		if (!isRecord(value.dependencies))
			throw new StudyError('CONFIG', 'Runtime dependency declarations are invalid')
		const resolver = createRequire(manifest)
		for (const dependency of Object.keys(value.dependencies))
			stack.push(dirname(realpathSync(resolver.resolve(`${dependency}/package.json`))))
	}
}

/** Releases inherited output handles a bounded time after the later of native exit and this call.
 * @param child - A spawned child, running or exited; an exited child starts the wait immediately.
 * @remarks A descendant that outlives an exited root is outside discoverable-tree cleanup; this only stops the parent from waiting on its pipes.
 * @example
 * ```ts
 * import { spawn } from 'node:child_process'
 *
 * const child = spawn(process.execPath, ['--version'])
 * drainStudyChild(child) // releases its pipes a bounded time after it exits
 * ```
 */
export function drainStudyChild(child: ChildProcess): void {
	const closed = new AbortController()
	const exited =
		child.exitCode !== null || child.signalCode !== null
			? Promise.resolve()
			: new Promise<void>((settle) => child.once('exit', () => settle()))
	// A close before the allowance ends aborts the wait, which is the only rejection it can have.
	void exited
		.then(() => delay(STUDY_DRAIN_DURATION, undefined, { signal: closed.signal }))
		.then(
			() => {
				child.stdout?.destroy()
				child.stderr?.destroy()
			},
			() => undefined,
		)
	child.once('close', () => closed.abort())
}

/** Terminates the recorded native process tree under a finite cleanup allowance.
 * @param child - The exclusively owned child process.
 * @remarks
 * Termination is platform-defined. On Windows, `taskkill /T /F` ends the child's process tree,
 * because a Windows child is terminated by its process tree. On POSIX, the descendants a `ps`
 * table reaches from the child are each sent `SIGKILL`, the latest discovered first.
 * @example
 * ```ts
 * import { spawn } from 'node:child_process'
 *
 * const child = spawn(process.execPath, ['--eval', 'setInterval(() => {}, 1000)'])
 * terminateStudyChild(child) // the child and its descendants end
 * ```
 */
export function terminateStudyChild(child: ChildProcess): void {
	if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
	try {
		if (process.platform === 'win32')
			execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
				windowsHide: true,
				timeout: 2000,
				stdio: 'ignore',
			})
		else {
			const rows = execFileSync('ps', ['-eo', 'pid=,ppid='], {
				timeout: 2000,
				encoding: 'utf8',
				maxBuffer: 1024 * 1024,
			})
				.split(/\r\n|\n/)
				.map((row) => row.trim())
				.filter((row) => row !== '')
				.map((row) => row.split(/\s+/).map(Number))
			const descendants = new Set([child.pid])
			// The worklist grows by every child of each visited process, so the walk reaches each descendant once.
			const queue = [child.pid]
			for (const parent of queue)
				for (const [pid, owner] of rows)
					if (pid !== undefined && owner === parent && !descendants.has(pid)) {
						descendants.add(pid)
						queue.push(pid)
					}
			for (const pid of [...descendants].reverse()) {
				try {
					process.kill(pid, 'SIGKILL')
				} catch (error) {
					if (!matchesSystemError(error, 'ESRCH')) throw error
				}
			}
		}
	} catch (error) {
		try {
			process.kill(child.pid, 0)
		} catch (status) {
			if (matchesSystemError(status, 'ESRCH')) return
			throw status
		}
		if (child.exitCode === null && child.signalCode === null) {
			child.kill('SIGKILL')
			throw error
		}
	}
}
