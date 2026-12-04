import type {
	StudyAttempt,
	StudyEvidence,
	StudyJudgment,
	StudyLabelSheet,
	StudyManifest,
	StudyProgress,
	StudyProgressUsage,
	StudyRubric,
} from '@src/core'
import type {
	StudyFile,
	StudyExchangeAttempt,
	StudyExchangeDivergence,
	StudyExchangeDeclaration,
	StudyExchangeHistory,
	StudyExchangeIdentity,
	StudyExchangeProgress,
	StudyExchangeRow,
	StudyRecordedExchange,
	StudyPacketBundle,
	StudyPacketEntry,
	StudyPacketLink,
	StudyResultCollection,
	StudyResultRefusal,
	StudyResultView,
	StudySealedResult,
} from './types.js'
import type { JSONValue } from '@orkestrel/contract'
import type { FileHandle } from 'node:fs/promises'
import type { StudyProgressFunction, StudyProgressTarget } from '../adapters/types.js'
import {
	STUDY_ROLES,
	StudyError,
	isStudyError,
	isStudyStop,
	parseStudyMeasurement,
} from '@src/core'
import { attempt, canonicalStringify, isNumber, isRecord, parseJSON } from '@orkestrel/contract'
import { constants } from 'node:fs'
import { link as linkFile, lstat, open, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, parse, relative, resolve, sep } from 'node:path'
import { decodeStudyJSON, encodeStudyJSON, hashStudyBytes, matchesSystemError } from '../helpers.js'
import { collectStudyOllamaModels } from '../ollama/helpers.js'
import { STUDY_FRAME_BYTES } from '../processes/constants.js'
import { STUDY_ATTEMPT_PART, STUDY_CUSTODY_BYTES, STUDY_PACKET_DISCLOSURE } from './constants.js'
import {
	isStudyCustodyAttempt,
	isStudyCustodyManifest,
	isStudyCustodySeal,
	isStudyExchangeDeclaration,
	isStudyExchangeHistory,
	isStudyExchangeRow,
} from './validators.js'
import { parseStudyCustodyRow } from './parsers.js'

/** Locates the first differing byte, including a length difference after a shared prefix.
 * @param expected - The recorded bytes.
 * @param actual - The executing bytes.
 * @returns The zero-based byte offset, or undefined when the bodies are equal.
 * @example
 * ```ts
 * computeStudyExchangeOffset(Buffer.from('abc'), Buffer.from('abd')) // 2
 * computeStudyExchangeOffset(Buffer.from('abc'), Buffer.from('abc')) // undefined
 * ```
 */
export function computeStudyExchangeOffset(
	expected: Uint8Array,
	actual: Uint8Array,
): number | undefined {
	const offset = expected.findIndex((byte, index) => byte !== actual[index])
	return offset >= 0 ? offset : expected.length !== actual.length ? expected.length : undefined
}

/** Finds the first changed or unmatched non-maintenance request by position.
 * @param history - The history already read by the strict sealed reader.
 * @param rows - Replay rows already read by the strict row reader.
 * @returns The first divergence, or undefined after equal complete requests.
 * @example
 * ```ts
 * declare const history: StudyExchangeHistory
 * declare const rows: readonly StudyExchangeRow[]
 * scanStudyDivergence(history, rows)?.ordinal // the first changed request's ordinal, if any
 * ```
 */
export function scanStudyDivergence(
	history: StudyExchangeHistory,
	rows: readonly StudyExchangeRow[],
): StudyExchangeDivergence | undefined {
	const expected = history.exchanges
		.map((pair) => pair.attempt)
		.filter((row) => row.stage !== 'maintenance')
	const actual = rows.filter(
		(row): row is StudyExchangeAttempt => row.phase === 'attempt' && row.stage !== 'maintenance',
	)
	const index = Array.from(
		{ length: Math.max(expected.length, actual.length) },
		(_entry, position) => position,
	).find((position) => {
		const left = expected[position]
		const right = actual[position]
		return (
			left === undefined ||
			right === undefined ||
			left.path !== right.path ||
			left.method !== right.method ||
			left.role !== right.role ||
			left.body !== right.body
		)
	})
	if (index === undefined) return undefined
	const left = expected[index]
	const right = actual[index]
	return {
		ordinal: left?.ordinal ?? history.completion.count + 1,
		expected: left,
		actual: right,
		offset:
			left === undefined || right === undefined
				? undefined
				: computeStudyExchangeOffset(
						Buffer.from(left.body, 'base64'),
						Buffer.from(right.body, 'base64'),
					),
	}
}

/**
 * Builds neutral semantic identities for the complete eligible sealed horizon.
 * @param result - The verified sealed execution
 * @param rubric - The compatible independently held rubric
 * @returns Deterministically sorted neutral mappings
 * @example
 * ```ts
 * buildStudyPacketLinks(result, rubric)
 * ```
 */
export function buildStudyPacketLinks(
	result: StudySealedResult,
	rubric: StudyRubric,
): readonly StudyPacketLink[] {
	// The pairs are produced one at a time, and a hole is a position that reads as absent, so a hole
	// refuses after the links before it were counted, as visiting each position in turn does.
	const pairs = result.manifest.schedule.values().flatMap((trial) =>
		rubric.criteria
			.values()
			.filter(
				(criterion) => criterion.method === 'semantic' && criterion.scenario === trial.scenario,
			)
			.map((criterion) => ({ trial, criterion })),
	)
	// Each record carries the encoded bytes of every link up to and including its own.
	const records: Array<{ readonly link: StudyPacketLink; readonly bytes: number }> = []
	for (const { trial, criterion } of pairs) {
		const link = {
			trial: `t-${hashStudyBytes(encodeStudyJSON([result.seal.id, 'trial', trial.id]))}`,
			criterion: `c-${hashStudyBytes(encodeStudyJSON([result.seal.id, 'criterion', criterion.id]))}`,
			source: { trial: trial.id, criterion: criterion.id },
		}
		const bytes = (records.at(-1)?.bytes ?? 256) + encodeStudyJSON(link).byteLength
		if (bytes > STUDY_CUSTODY_BYTES)
			throw new StudyError('CAPACITY', 'Semantic packet mapping exceeds its custody allowance')
		records.push({ link, bytes })
	}
	const links = records.map(({ link }) => link)
	return Object.freeze(
		links.sort((left, right) =>
			`${left.trial}/${left.criterion}` < `${right.trial}/${right.criterion}`
				? -1
				: `${left.trial}/${left.criterion}` > `${right.trial}/${right.criterion}`
					? 1
					: 0,
		),
	)
}

/**
 * Builds deterministic public semantic inputs and a separately retained private map.
 * @param result - The verified sealed execution
 * @param rubric - The compatible semantic criterion declaration
 * @param digest - The exact imported rubric-byte identity
 * @param links - The neutral links of the same result and rubric. Default: `buildStudyPacketLinks(result, rubric)`.
 * @returns The packet bundle, or undefined for a purely mechanical rubric
 * @throws StudyError - Thrown when a semantic pair has no declared input or terminal record
 * @example
 * ```ts
 * buildStudyPacket(result, rubric, rubricDigest)
 * ```
 */
export function buildStudyPacket(
	result: StudySealedResult,
	rubric: StudyRubric,
	digest: string,
	links: readonly StudyPacketLink[] = buildStudyPacketLinks(result, rubric),
): StudyPacketBundle | undefined {
	if (links.length === 0) return undefined
	const overhead = encodeStudyJSON({ disclosure: STUDY_PACKET_DISCLOSURE, entries: [] }).byteLength
	// Each link is looked up, refused or counted before the next one is read; each record carries the
	// encoded bytes of every entry up to and including its own.
	const records: Array<{ readonly entry: StudyPacketEntry; readonly length: number }> = []
	for (const link of links) {
		const trial = result.manifest.schedule.find((entry) => entry.id === link.source.trial)
		const criterion = rubric.criteria.find((entry) => entry.id === link.source.criterion)
		const scenario = result.manifest.scenarios.find((entry) => entry.id === trial?.scenario)
		const goal = scenario?.goals.find((entry) => entry.id === criterion?.goal)
		const observation = result.attempts
			.find((entry) => entry.trial.id === link.source.trial)
			?.observations.find((entry) => entry.goal === criterion?.goal)
		if (criterion === undefined || goal === undefined || observation === undefined)
			throw new StudyError('EVIDENCE', 'Semantic packet refers to an absent sealed horizon')
		const entry = {
			trial: link.trial,
			criterion: link.criterion,
			input: goal.input,
			product: observation.product,
			assertion: criterion.assertion,
		}
		const length = (records.at(-1)?.length ?? overhead) + encodeStudyJSON(entry).byteLength
		if (length > STUDY_CUSTODY_BYTES)
			throw new StudyError('CAPACITY', 'Semantic packet content exceeds its custody allowance')
		records.push({ entry, length })
	}
	const entries = records.map(({ entry }) => entry)
	return Object.freeze({
		content: encodeStudyJSON({ disclosure: STUDY_PACKET_DISCLOSURE, entries }),
		legend: encodeStudyJSON({
			result: result.seal.id,
			rubric: digest,
			entries: links,
		}),
	})
}

/**
 * Computes a bundle identity binding exact public packet and private map bytes.
 * @param packet - The immutable grading packet bundle
 * @returns The exact bundle digest
 * @example
 * ```ts
 * computeStudyPacketDigest(packet)
 * ```
 */
export function computeStudyPacketDigest(packet: StudyPacketBundle): string {
	return hashStudyBytes(
		encodeStudyJSON({
			content: hashStudyBytes(packet.content),
			mapping: hashStudyBytes(packet.legend),
		}),
	)
}

/**
 * Translates bound neutral imported labels through the sealed semantic horizon.
 * @param packet - The sealed horizon's packet bundle
 * @param links - The neutral links the packet was built from
 * @param labels - The original imported neutral labels
 * @returns Judgments translated to scheduled trial and criterion identities
 * @throws StudyError - Thrown when the labels bind a different packet or a label identity is foreign
 * @example
 * ```ts
 * translateStudyPacketLabels(packet, links, labels)
 * ```
 */
export function translateStudyPacketLabels(
	packet: StudyPacketBundle,
	links: readonly StudyPacketLink[],
	labels: StudyLabelSheet,
): readonly StudyJudgment[] {
	if (labels.packet !== hashStudyBytes(packet.content))
		throw new StudyError('EVIDENCE', 'Labels bind a different semantic packet')
	const neutral = new Map(
		links.map((link) => [canonicalStringify([link.trial, link.criterion]), link]),
	)
	return Object.freeze(
		labels.judgments.map((judgment) => {
			const link = neutral.get(canonicalStringify([judgment.trial, judgment.criterion]))
			if (link === undefined || (judgment.method !== 'human' && judgment.method !== 'model'))
				throw new StudyError('EVIDENCE', 'Label refers to a foreign semantic packet identity')
			return { ...judgment, trial: link.source.trial, criterion: link.source.criterion }
		}),
	)
}

/**
 * Refuses symbolic links and non-directory ancestors before custody operations.
 * @param directory - The absolute or relative directory
 * @returns The resolved checked directory
 * @throws StudyError - Thrown when any ancestor is linked or is not a directory
 * @example
 * ```ts
 * await checkStudyDirectory(directory)
 * ```
 */
export async function checkStudyDirectory(directory: string): Promise<string> {
	const absolute = resolve(directory)
	const root = parse(absolute).root
	const names = relative(root, absolute).split(sep).filter(Boolean)
	for (const [index] of names.entries()) {
		const stat = await lstat(join(root, ...names.slice(0, index + 1)))
		if (!stat.isDirectory() || stat.isSymbolicLink())
			throw new StudyError('CUSTODY', 'Linked or invalid custody directory')
	}
	return absolute
}

/**
 * Reads from an open file handle into a buffer until the buffer is full or the file ends.
 * @param handle - The open file handle to read
 * @param target - The buffer to fill from the start of the file
 * @param offset - The position in the file and the buffer to continue from; Default: 0
 * @returns The bytes read, as the whole buffer when the file filled it or as its leading part when the file ended first
 * @example
 * ```ts
 * import { open } from 'node:fs/promises'
 *
 * declare const path: string
 * const handle = await open(path, 'r')
 * const head = await readStudyHandle(handle, Buffer.alloc(16)) // up to the file's first 16 bytes
 * await handle.close()
 * ```
 */
export async function readStudyHandle(
	handle: FileHandle,
	target: Buffer,
	offset = 0,
): Promise<Buffer> {
	if (offset >= target.length) return target
	const chunk = await handle.read(target, offset, target.length - offset, offset)
	return chunk.bytesRead === 0
		? target.subarray(0, offset)
		: readStudyHandle(handle, target, offset + chunk.bytesRead)
}

/**
 * Reads bounded regular-file bytes without following a symbolic link.
 * @param path - The custody file path
 * @param limit - The byte allowance
 * @returns Exact retained bytes
 * @throws StudyError - Thrown when the file is linked, oversized, changed, or not regular
 * @example
 * ```ts
 * await readStudyBytes(path, 1024)
 * ```
 */
export async function readStudyBytes(path: string, limit: number): Promise<Uint8Array> {
	if (!Number.isSafeInteger(limit) || limit < 0)
		throw new StudyError('CONFIG', 'Invalid custody byte allowance')
	await checkStudyDirectory(dirname(path))
	const prior = await lstat(path)
	if (prior.isSymbolicLink() || !prior.isFile() || prior.size > limit)
		throw new StudyError('CUSTODY', 'Invalid or oversized custody file')
	const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
	try {
		const stat = await handle.stat()
		if (!stat.isFile() || stat.size > limit || stat.dev !== prior.dev || stat.ino !== prior.ino)
			throw new StudyError('CUSTODY', 'Custody file changed during admission')
		const bytes = await readStudyHandle(handle, Buffer.alloc(stat.size + 1))
		if (bytes.length !== stat.size)
			throw new StudyError('CUSTODY', 'Custody file changed while reading')
		return bytes
	} finally {
		await handle.close()
	}
}

/**
 * Writes an exclusive regular record and synchronizes it before reporting success.
 * @param path - The destination custody path
 * @param bytes - The exact encoded record
 * @returns Nothing after the record is synchronized
 * @example
 * ```ts
 * await writeStudyBytes(path, bytes)
 * ```
 */
export async function writeStudyBytes(path: string, bytes: Uint8Array): Promise<void> {
	await checkStudyDirectory(dirname(path))
	const handle = await open(path, 'wx')
	try {
		await handle.writeFile(bytes)
		await handle.sync()
	} finally {
		await handle.close()
	}
}

/**
 * Publishes a record by writing it beside its path and renaming it there, so a reader of the path sees no partial bytes.
 * @param path - The destination custody path
 * @param bytes - The exact encoded record
 * @param part - The neighboring path that holds the bytes until they are synchronized
 * @returns Nothing after the record is at its path
 * @throws StudyError - Thrown with `CUSTODY` when the path is already occupied; a staged file left by an interrupted write stays and refuses the next one
 * @example
 * ```ts
 * await publishStudyBytes(path, bytes, `${path}.part`)
 * ```
 */
export async function publishStudyBytes(
	path: string,
	bytes: Uint8Array,
	part: string,
): Promise<void> {
	await writeStudyBytes(part, bytes)
	const occupied = await lstat(path).then(
		() => true,
		(error: unknown) => {
			if (matchesSystemError(error, 'ENOENT')) return false
			throw error
		},
	)
	if (occupied) throw new StudyError('CUSTODY', 'Custody record already exists')
	await rename(part, path)
}

/**
 * Restores a displaced writer lock path without overwriting a live concurrent lock.
 * @param reclaimPath - The staged reclaim path holding the displaced lock candidate
 * @param lockPath - The authoritative directory writer lock path
 * @returns True if linking back into a vacant lock path succeeded and removed `reclaimPath`; false otherwise
 * @example
 * ```ts
 * await restoreStudyWriterLock(`${lockPath}.reclaim-id`, lockPath)
 * ```
 */
export async function restoreStudyWriterLock(
	reclaimPath: string,
	lockPath: string,
): Promise<boolean> {
	const restored = await linkFile(reclaimPath, lockPath).then(
		() => true,
		() => false,
	)
	if (!restored) return false
	await rm(reclaimPath, { force: true }).catch(() => undefined)
	return true
}

/**
 * Scans regular execution files while refusing unknown directories and linked paths.
 * @param directory - The execution directory
 * @param manifest - The authoritative population
 * @returns Sorted exact inventory entries
 * @throws StudyError - Thrown when inventory resolves outside its declared tree
 * @example
 * ```ts
 * await scanStudyExecution(directory, manifest)
 * ```
 */
export async function scanStudyExecution(
	directory: string,
	manifest: StudyManifest,
): Promise<readonly StudyFile[]> {
	await checkStudyDirectory(directory)
	const known = new Set(manifest.schedule.map((trial) => trial.id))
	const files = await scanStudyTree(
		directory,
		'',
		known,
		manifest.bounds.series.bytes,
		manifest.record !== undefined,
	)
	return Object.freeze(
		[...files].sort((left, right) =>
			left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
		),
	)
}

/**
 * Scans one execution directory and the subdirectories it admits, reading each admitted file under the series bytes that remain.
 * @param directory - The execution directory
 * @param prefix - The slash-separated path of the scanned directory; the empty string names the execution root
 * @param known - The scheduled trial identities
 * @param allowance - The series bytes that remain before this directory
 * @returns The admitted files in read order: this directory's files, then each admitted subdirectory's, last listed first
 * @throws StudyError - Thrown when the tree holds a link, an unknown directory or file, or a file beyond the remaining allowance
 * @example
 * ```ts
 * declare const directory: string
 * const files = await scanStudyTree(directory, '', new Set(['r1-s1-a1']), 1048576)
 * files.map((file) => file.path) // each admitted file's custody path
 * ```
 */
export async function scanStudyTree(
	directory: string,
	prefix: string,
	known: ReadonlySet<string>,
	allowance: number,
	recorded = false,
): Promise<readonly StudyFile[]> {
	const files: StudyFile[] = []
	const directories: string[] = []
	for (const entry of await readdir(join(directory, ...prefix.split('/').filter(Boolean)), {
		withFileTypes: true,
	})) {
		const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
		if (entry.isSymbolicLink())
			throw new StudyError('CUSTODY', 'Execution contains a symbolic link')
		if (entry.isDirectory()) {
			if (path !== 'trials' && !(prefix === 'trials' && known.has(entry.name)))
				throw new StudyError('CUSTODY', 'Execution contains an unknown directory')
			directories.push(path)
			continue
		}
		const names = path.split('/')
		if (
			!entry.isFile() ||
			!(
				path === 'manifest.json' ||
				(names.length === 3 &&
					names[0] === 'trials' &&
					known.has(names[1] ?? '') &&
					(names[2] === 'attempt.json' ||
						names[2] === STUDY_ATTEMPT_PART ||
						names[2] === 'evidence.jsonl' ||
						(recorded && names[2] === 'exchanges.jsonl')))
			)
		)
			throw new StudyError('CUSTODY', 'Execution contains an unknown file')
		// A directory admits at most two file names, so the sum over its earlier files is constant work.
		const bytes = await readStudyBytes(
			join(directory, ...names),
			files.reduce((left, file) => left - file.bytes, allowance),
		)
		files.push(Object.freeze({ path, bytes: bytes.byteLength, digest: hashStudyBytes(bytes) }))
	}
	const balance = files.reduce((left, file) => left - file.bytes, allowance)
	// Each step carries the allowance its subtree left, computed once from the step before it.
	const steps: Array<{ readonly found: readonly StudyFile[]; readonly left: number }> = []
	for (const child of [...directories].reverse()) {
		const before = steps.at(-1)?.left ?? balance
		const found = await scanStudyTree(directory, child, known, before, recorded)
		steps.push({ found, left: found.reduce((left, file) => left - file.bytes, before) })
	}
	return [...files, ...steps.flatMap((step) => step.found)]
}

/**
 * Validates complete evidence lines and per-goal encoded evidence bounds.
 * @param bytes - The exact JSONL file
 * @param manifest - The bounds and scenario declarations
 * @param trial - The scheduled trial identity
 * @returns The evidence rows in line order when evidence satisfies its custody contract
 * @throws StudyError - Thrown when evidence is partial, invalid, foreign, or oversized
 * @example
 * ```ts
 * validateStudyEvidenceBytes(bytes, manifest, trial)
 * ```
 */
export function validateStudyEvidenceBytes(
	bytes: Uint8Array,
	manifest: StudyManifest,
	trial: string,
): readonly StudyEvidence[] {
	const scheduled = manifest.schedule.find((entry) => entry.id === trial)
	const scenario = manifest.scenarios.find((entry) => entry.id === scheduled?.scenario)
	if (scenario === undefined || bytes.byteLength > manifest.bounds.trial.bytes)
		throw new StudyError('CUSTODY', 'Evidence exceeds the declared trial')
	const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
	if (text !== '' && !text.endsWith('\n'))
		throw new StudyError('CUSTODY', 'Evidence ends with a partial record')
	// A line's goal is undefined where it is not valid evidence for a declared goal.
	const records = text
		.split(/\r\n|\n/)
		.slice(0, -1)
		.map((line) => {
			const evidence = parseStudyCustodyRow(line)
			const row =
				evidence !== undefined && scenario.goals.some((goal) => goal.id === evidence.goal)
					? evidence
					: undefined
			return { row, goal: row?.goal, size: Buffer.byteLength(`${line}\n`, 'utf8') }
		})
	// Only the lines before the first invalid one count: an overflow among them is the earlier refusal.
	const invalid = records.findIndex(({ goal }) => goal === undefined)
	const admitted = invalid === -1 ? records : records.slice(0, invalid)
	if (
		[...Map.groupBy(admitted, ({ goal }) => goal).values()].some(
			(group) => group.reduce((total, { size }) => total + size, 0) > manifest.bounds.goal.bytes,
		)
	)
		throw new StudyError('CUSTODY', 'Evidence exceeds a goal allowance')
	if (invalid !== -1) throw new StudyError('CUSTODY', 'Evidence refers to an invalid goal')
	return Object.freeze(records.flatMap(({ row }) => (row === undefined ? [] : [row])))
}

/**
 * Computes an execution seal identity from its exact sorted inventory.
 * @param result - The manifest result identity
 * @param files - The sorted inventory
 * @returns The deterministic seal digest
 * @example
 * ```ts
 * computeStudySealId('execution', files)
 * ```
 */
export function computeStudySealId(result: string, files: readonly StudyFile[]): string {
	return hashStudyBytes(encodeStudyJSON({ result, files }))
}

/**
 * Inspects custody bytes offline and verifies complete execution before assessment.
 * @param directory - The result directory
 * @returns A sealed result or explicitly interrupted safe metadata
 * @throws StudyError - Thrown when existing custody bytes are invalid or tampered
 * @example
 * ```ts
 * await readStudyResult(directory)
 * ```
 */
export async function readStudyResult(directory: string): Promise<StudyResultView> {
	const absolute = await checkStudyDirectory(directory)
	const root = await readdir(absolute, { withFileTypes: true })
	for (const entry of root) {
		if (entry.isSymbolicLink()) throw new StudyError('CUSTODY', 'Result contains a symbolic link')
		if (
			entry.name === 'execution' || entry.name === 'grades' || entry.name === 'reports'
				? !entry.isDirectory()
				: entry.name !== 'seal.json' || !entry.isFile()
		)
			throw new StudyError('CUSTODY', 'Result contains an unknown path')
	}
	const sealed = root.some((entry) => entry.name === 'seal.json')
	if (!root.some((entry) => entry.name === 'execution')) {
		if (sealed) throw new StudyError('CUSTODY', 'Sealed result is missing execution')
		return Object.freeze({
			status: 'interrupted',
			directory: absolute,
			manifest: undefined,
			attempts: Object.freeze([]),
		})
	}
	const execution = join(absolute, 'execution')
	const entries = await readdir(execution, { withFileTypes: true })
	if (!entries.some((entry) => entry.name === 'manifest.json')) {
		if (entries.length !== 0 || sealed)
			throw new StudyError('CUSTODY', 'Execution is missing its manifest')
		return Object.freeze({
			status: 'interrupted',
			directory: absolute,
			manifest: undefined,
			attempts: Object.freeze([]),
		})
	}
	const manifestBytes = await readStudyBytes(join(execution, 'manifest.json'), STUDY_CUSTODY_BYTES)
	const decoded = attempt((): unknown => decodeStudyJSON(manifestBytes))
	if (!decoded.success && sealed) throw decoded.error
	const manifest: unknown = decoded.success ? decoded.value : undefined
	if (!isStudyCustodyManifest(manifest)) {
		if (sealed) throw new StudyError('CUSTODY', 'Invalid execution manifest')
		return Object.freeze({
			status: 'interrupted',
			directory: absolute,
			manifest: undefined,
			attempts: Object.freeze([]),
		})
	}
	const files = await scanStudyExecution(execution, manifest)
	if (
		files.find((entry) => entry.path === 'manifest.json')?.digest !== hashStudyBytes(manifestBytes)
	)
		throw new StudyError('CUSTODY', 'Manifest changed during inventory reading')
	const attempts: StudyAttempt[] = []
	// A recorded trial's evidence digest and the dispatch and wire rows its sidecar join reads.
	const verified = new Map<string, readonly [string, readonly StudyEvidence[]]>()
	for (const trial of manifest.schedule) {
		const evidence = files.find((entry) => entry.path === `trials/${trial.id}/evidence.jsonl`)
		if (evidence !== undefined && sealed) {
			const bytes = await readStudyBytes(
				join(execution, 'trials', trial.id, 'evidence.jsonl'),
				manifest.bounds.trial.bytes,
			)
			if (hashStudyBytes(bytes) !== evidence.digest)
				throw new StudyError('CUSTODY', 'Evidence changed during inventory reading')
			const rows = validateStudyEvidenceBytes(bytes, manifest, trial.id)
			if (manifest.record !== undefined)
				verified.set(trial.id, [
					evidence.digest,
					rows.filter((row) => row.event === 'dispatch' || row.event === 'wire'),
				])
		}
		const terminal = files.find((entry) => entry.path === `trials/${trial.id}/attempt.json`)
		if (terminal === undefined) continue
		if (evidence === undefined)
			throw new StudyError('CUSTODY', 'Terminal attempt is missing its evidence file')
		const bytes = await readStudyBytes(
			join(execution, 'trials', trial.id, 'attempt.json'),
			STUDY_CUSTODY_BYTES,
		)
		if (hashStudyBytes(bytes) !== terminal.digest)
			throw new StudyError('CUSTODY', 'Attempt changed during inventory reading')
		const parsed = attempt((): unknown => decodeStudyJSON(bytes))
		if (!parsed.success && sealed) throw parsed.error
		const record: unknown = parsed.success ? parsed.value : undefined
		if (!isStudyCustodyAttempt(record, manifest) || record.trial.id !== trial.id) {
			if (sealed) throw new StudyError('CUSTODY', 'Invalid or foreign terminal attempt')
			continue
		}
		attempts.push(record)
	}
	if (!sealed)
		return Object.freeze({
			status: 'interrupted',
			directory: absolute,
			manifest,
			attempts: Object.freeze(attempts),
		})
	const sealBytes = await readStudyBytes(join(absolute, 'seal.json'), STUDY_CUSTODY_BYTES)
	if (
		files.reduce((total, file) => total + file.bytes, sealBytes.byteLength) >
		manifest.bounds.series.bytes
	)
		throw new StudyError('CUSTODY', 'Seal and execution exceed the series allowance')
	const seal = decodeStudyJSON(sealBytes)
	if (
		!isStudyCustodySeal(seal) ||
		seal.result !== manifest.id ||
		seal.id !== computeStudySealId(manifest.id, files) ||
		canonicalStringify(seal.files) !== canonicalStringify(files) ||
		attempts.length !== manifest.schedule.length ||
		files.length !== 1 + manifest.schedule.length * (manifest.record === undefined ? 2 : 3)
	)
		throw new StudyError('CUSTODY', 'Execution seal does not match the complete byte inventory')
	if (manifest.record !== undefined) {
		for (const trial of manifest.schedule) {
			const file = files.find((entry) => entry.path === `trials/${trial.id}/exchanges.jsonl`)
			if (file === undefined)
				throw new StudyError('CUSTODY', 'Recorded trial is missing its exchange sidecar')
			const rows = await readStudyTrialSidecar(absolute, manifest, trial.id, file)
			const bytes = await readStudyBytes(
				join(execution, 'trials', trial.id, 'evidence.jsonl'),
				manifest.bounds.trial.bytes,
			)
			const [digest, evidence] = verified.get(trial.id) ?? []
			// No test drives this refusal: no real seam changes the file between this call's two reads; an injected reader would add one.
			if (evidence === undefined || hashStudyBytes(bytes) !== digest)
				throw new StudyError('CUSTODY', 'Evidence changed during reading')
			validateStudyExchangeEvidence(rows, evidence)
		}
	}
	return Object.freeze({
		status: 'sealed',
		directory: absolute,
		manifest,
		attempts: Object.freeze(attempts),
		seal,
	})
}

/**
 * Reads each subdirectory of a directory through `readStudyResult`, one at a time, and writes nothing.
 * @param directory - The directory whose subdirectories hold results
 * @param signal - The caller's cancellation, checked before each subdirectory
 * @returns The sealed results, the paths of unsealed results, and each subdirectory the reader refused with `CUSTODY`, with its message
 * @throws StudyError - Thrown with `CUSTODY` when the directory or an ancestor is linked or is not a directory
 * @remarks
 * A file directly under the directory is no result and is passed over; a linked subdirectory is
 * read, and the reader refuses it. Any refusal other than `CUSTODY` propagates.
 * @example Read a directory of results
 * ```ts
 * import { collectStudyResults } from '@orkestrel/study/server'
 *
 * const { sealed, unsealed, refused } = await collectStudyResults(
 * 	'tmp/studies',
 * 	new AbortController().signal,
 * )
 * ```
 */
export async function collectStudyResults(
	directory: string,
	signal: AbortSignal,
): Promise<StudyResultCollection> {
	const absolute = await checkStudyDirectory(directory)
	const names = (await readdir(absolute, { withFileTypes: true }))
		.filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
		.map((entry) => entry.name)
		.toSorted()
	const outcomes: Array<StudyResultView | StudyResultRefusal> = []
	for (const name of names) {
		signal.throwIfAborted()
		const path = join(absolute, name)
		outcomes.push(
			await readStudyResult(path).catch((error: unknown): StudyResultRefusal => {
				if (!isStudyError(error) || error.code !== 'CUSTODY') throw error
				return { path, message: error.message }
			}),
		)
	}
	return {
		sealed: outcomes.filter(
			(outcome): outcome is StudySealedResult => 'status' in outcome && outcome.status === 'sealed',
		),
		unsealed: outcomes.flatMap((outcome) =>
			'status' in outcome && outcome.status === 'interrupted' ? [outcome.directory] : [],
		),
		refused: outcomes.filter((outcome): outcome is StudyResultRefusal => !('status' in outcome)),
	}
}

/**
 * Reads the terminal record of one trial for a progress read.
 * @remarks
 * An absent file is a trial still running. The writer publishes through a part file and a rename,
 * so an empty file is corrupt too: anything present that is not this trial's valid record reads as a
 * corrupt record, as the sealed readers read it.
 * @param folder - The trial's execution folder
 * @param manifest - The result's manifest
 * @param trial - The scheduled trial id
 * @returns The trial's terminal attempt, or undefined while it runs
 * @throws StudyError - Thrown with `CUSTODY` naming the trial when the record is unreadable, invalid, or another trial's
 * @example
 * ```ts
 * await readStudyProgressAttempt(folder, manifest, 'r1-s1-a1')
 * ```
 */
export async function readStudyProgressAttempt(
	folder: string,
	manifest: StudyManifest,
	trial: string,
): Promise<StudyAttempt | undefined> {
	const refusal = new StudyError('CUSTODY', `Terminal attempt of trial ${trial} is invalid`)
	const bytes = await readStudyBytes(join(folder, 'attempt.json'), STUDY_CUSTODY_BYTES).catch(
		(error: unknown) => {
			if (matchesSystemError(error, 'ENOENT')) return undefined
			throw refusal
		},
	)
	if (bytes === undefined) return undefined
	const record = attempt((): unknown => decodeStudyJSON(bytes))
	if (
		!record.success ||
		!isStudyCustodyAttempt(record.value, manifest) ||
		record.value.trial.id !== trial
	)
		throw refusal
	return record.value
}

/**
 * Reads how many exchanges a continuation's trial replays, from its sidecar's declaration.
 * @remarks
 * An absent sidecar, or one whose first line the writer has not finished, declares nothing yet.
 * A complete first line that is not a valid declaration, or a first line past the custody
 * allowance, reads as a corrupt record. A valid declaration with no ancestor replays nothing.
 * @param folder - The trial's execution folder
 * @param trial - The scheduled trial id
 * @returns The declared replay prefix, or 0 when nothing is declared
 * @throws StudyError - Thrown with `CUSTODY` naming the trial when the sidecar is unreadable or its declaration is invalid
 * @example
 * ```ts
 * await readStudyProgressPrefix(folder, 'r1-s1-a1') // 0
 * ```
 */
export async function readStudyProgressPrefix(folder: string, trial: string): Promise<number> {
	const refusal = new StudyError('CUSTODY', `Exchange declaration of trial ${trial} is invalid`)
	const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
	const handle = await open(join(folder, 'exchanges.jsonl'), flags).catch((error: unknown) => {
		if (matchesSystemError(error, 'ENOENT')) return undefined
		throw refusal
	})
	if (handle === undefined) return 0
	const bytes = await handle
		.stat()
		.then((stat) => {
			if (!stat.isFile()) throw refusal
			return readStudyHandle(handle, Buffer.alloc(Math.min(stat.size, STUDY_CUSTODY_BYTES)))
		})
		.finally(() => handle.close())
	const end = bytes.indexOf(0x0a)
	if (end === -1) {
		if (bytes.length >= STUDY_CUSTODY_BYTES) throw refusal
		return 0
	}
	const declaration = attempt((): unknown => decodeStudyJSON(bytes.subarray(0, end)))
	if (!declaration.success || !isStudyExchangeDeclaration(declaration.value)) throw refusal
	return declaration.value.ancestor?.prefix ?? 0
}

/**
 * Reads what the complete evidence rows of a live or sealed result show, without verifying it.
 * @remarks
 * The read takes the manifest, each scheduled trial's `evidence.jsonl` and `attempt.json`, and,
 * for a recorded continuation, the first line of its `exchanges.jsonl`, one time each. It reads an
 * evidence file up to the byte length the file had when opened, decodes each LF-terminated line on
 * its own, and skips the segment after the last LF, which the writer may still be appending. It
 * holds no timer or watcher, verifies no seal or digest, and writes nothing. Without `from`, each
 * trial lists its last goal holding a complete row; with it, each trial lists every such goal from
 * that goal onward. With `project`, consecutive listed goals travel in batches whose encoded
 * adapter request, `envelope` bytes plus the targets, stays within `STUDY_FRAME_BYTES`.
 * @param directory - The result directory
 * @param from - The first goal each trial lists; Default: each trial's last goal
 * @param project - The adapter projection called once per batch; Default: no reading
 * @param envelope - The encoded bytes of the adapter request that carries an empty batch; Default: 0
 * @returns The trials in schedule order with their listed goals
 * @throws StudyError - Thrown with `CUSTODY` when the manifest is absent or invalid, an evidence
 *   file is linked or exceeds its trial allowance, a complete row is invalid, or a terminal record
 *   or sidecar declaration is unreadable or invalid; with `CONFIG` when some scheduled scenario
 *   declares no `from` goal
 * @example
 * ```ts
 * await readStudyProgress(directory, 'read')
 * ```
 */
export async function readStudyProgress(
	directory: string,
	from?: string,
	project?: StudyProgressFunction,
	envelope = 0,
): Promise<StudyProgress> {
	const absolute = await checkStudyDirectory(directory)
	const execution = join(absolute, 'execution')
	const bytes = await readStudyBytes(join(execution, 'manifest.json'), STUDY_CUSTODY_BYTES).catch(
		(error: unknown) => {
			if (matchesSystemError(error, 'ENOENT'))
				throw new StudyError('CUSTODY', 'Result has no execution manifest')
			throw error
		},
	)
	const decoded = attempt((): unknown => decodeStudyJSON(bytes))
	const manifest: unknown = decoded.success ? decoded.value : undefined
	if (!isStudyCustodyManifest(manifest))
		throw new StudyError('CUSTODY', 'Invalid execution manifest')
	const horizons = new Map(
		manifest.scenarios.map(
			(scenario) => [scenario.id, scenario.goals.map(({ id }) => id)] as const,
		),
	)
	if (
		from !== undefined &&
		manifest.schedule.some((trial) => !(horizons.get(trial.scenario) ?? []).includes(from))
	)
		throw new StudyError(
			'CONFIG',
			`Goal ${JSON.stringify(from)} is not declared by every scheduled scenario`,
		)
	const sealed = await lstat(join(absolute, 'seal.json')).then(
		(stat) => stat.isFile(),
		(error: unknown) => {
			if (matchesSystemError(error, 'ENOENT')) return false
			throw error
		},
	)
	const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
	const trials = await Promise.all(
		manifest.schedule.map(async (trial) => {
			const folder = join(execution, 'trials', trial.id)
			const path = join(folder, 'evidence.jsonl')
			const horizon = horizons.get(trial.scenario) ?? []
			const prior = await lstat(path).catch((error: unknown) => {
				if (matchesSystemError(error, 'ENOENT')) return undefined
				throw error
			})
			if (prior !== undefined) await checkStudyDirectory(folder)
			if (prior !== undefined && (prior.isSymbolicLink() || !prior.isFile()))
				throw new StudyError('CUSTODY', 'Invalid evidence file')
			// The size comes from the opened handle, so rows appended after it are left for a later read.
			const evidence =
				prior === undefined
					? Buffer.alloc(0)
					: await open(path, flags).then((handle) =>
							handle
								.stat()
								.then((stat) => {
									if (!stat.isFile() || stat.dev !== prior.dev || stat.ino !== prior.ino)
										throw new StudyError('CUSTODY', 'Custody file changed during admission')
									if (stat.size > manifest.bounds.trial.bytes)
										throw new StudyError('CUSTODY', 'Evidence exceeds the declared trial')
									return readStudyHandle(handle, Buffer.alloc(stat.size))
								})
								.finally(() => handle.close()),
						)
			const breaks: number[] = []
			while (evidence.indexOf(0x0a, (breaks.at(-1) ?? -1) + 1) !== -1)
				breaks.push(evidence.indexOf(0x0a, (breaks.at(-1) ?? -1) + 1))
			const segments = [...breaks, evidence.length].map((end, index) =>
				evidence.subarray(index === 0 ? 0 : (breaks[index - 1] ?? -1) + 1, end),
			)
			// The segment after the last LF is a row the writer may not have finished, so it is never read.
			const lines = segments.slice(0, -1)
			const rows = lines.map((line, index) => {
				const row = attempt(() =>
					parseStudyCustodyRow(
						new TextDecoder('utf-8', { fatal: true }).decode(
							line.at(-1) === 0x0d ? line.subarray(0, -1) : line,
						),
					),
				)
				if (!row.success || row.value === undefined || !horizon.includes(row.value.goal))
					throw new StudyError(
						'CUSTODY',
						`Evidence line ${index + 1} of trial ${trial.id} is not a row of a declared goal`,
					)
				return row.value
			})
			const record = await readStudyProgressAttempt(folder, manifest, trial.id)
			const prefix =
				manifest.record === undefined || manifest.ancestor === undefined
					? 0
					: await readStudyProgressPrefix(folder, trial.id)
			const groups = Map.groupBy(
				rows.map((row, index) => ({ row, line: index + 1 })),
				({ row }) => row.goal,
			)
			const present = horizon.filter((goal) => groups.has(goal))
			const listed =
				from === undefined
					? present.slice(-1)
					: present.filter((goal) => horizon.indexOf(goal) >= horizon.indexOf(from))
			return {
				trial,
				horizon: horizon.length,
				ended: record !== undefined,
				failure: record?.failure,
				goals: listed.map((goal) => {
					const entries = groups.get(goal) ?? []
					return {
						target: { trial, goal, evidence: entries.map(({ row }) => row) },
						rows: { first: entries[0]?.line ?? 0, last: entries.at(-1)?.line ?? 0 },
						prefix,
					}
				}),
			}
		}),
	)
	const targets = trials.flatMap(({ goals }) => goals.map(({ target }) => target))
	// A batch's encoded request is the envelope plus its targets and the commas between them, and
	// `size` carries the encoded bytes of the open batch's request.
	const { batches } = targets.reduce<{
		readonly batches: ReadonlyArray<readonly StudyProgressTarget[]>
		readonly size: number
	}>(
		({ batches: packed, size }, target) => {
			const encoded = Buffer.byteLength(JSON.stringify(target))
			const last = packed.at(-1)
			return last !== undefined && size + 1 + encoded <= STUDY_FRAME_BYTES
				? { batches: [...packed.slice(0, -1), [...last, target]], size: size + 1 + encoded }
				: { batches: [...packed, [target]], size: envelope + encoded }
		},
		{ batches: [], size: 0 },
	)
	const answers: Array<ReadonlyArray<JSONValue | undefined>> = []
	if (project !== undefined) for (const batch of batches) answers.push(await project(batch))
	const projections = new Map(
		batches.flatMap((batch, index) =>
			batch.map((target, position) => [target, answers[index]?.[position]] as const),
		),
	)
	return {
		id: manifest.id,
		sealed,
		trials: trials.map(({ goals, ...trial }) => ({
			...trial,
			goals: goals.map(({ target, rows, prefix }) => {
				const wires = target.evidence.flatMap((row) =>
					row.event === 'wire' && isRecord(row.value) ? [row.value] : [],
				)
				return {
					goal: target.goal,
					rows,
					usage: STUDY_ROLES.flatMap((role): StudyProgressUsage[] => {
						const values = wires.filter((value) => value.role === role)
						const spent = values.filter(
							(value) =>
								value.replayed !== true && !(isNumber(value.ordinal) && value.ordinal <= prefix),
						)
						const samples = spent.map((value) =>
							isRecord(value.timing) ? value.timing : undefined,
						)
						const [prompt, cached, completion] = [
							spent.map((value) => parseStudyMeasurement(value.prompt)),
							samples.map((sample) =>
								isRecord(sample?.counts) ? parseStudyMeasurement(sample.counts.cached) : undefined,
							),
							spent.map((value) => parseStudyMeasurement(value.completion)),
						].map((measurements) =>
							measurements.every((measurement) => measurement !== undefined)
								? measurements.reduce<number>((total, measurement) => total + (measurement ?? 0), 0)
								: undefined,
						)
						return values.length === 0
							? []
							: [
									{
										role,
										calls: values.length,
										replayed: values.length - spent.length,
										prompt,
										cached,
										completion,
										total: samples.reduce(
											(total, sample) =>
												total +
												((isRecord(sample?.durations)
													? parseStudyMeasurement(sample.durations.total)
													: undefined) ?? 0),
											0,
										),
										length: values.filter((value) => value.finish === 'length').length,
									},
								]
					}),
					stops: target.evidence.flatMap((row) => {
						const stop =
							row.event === 'stop' && isRecord(row.value) && isRecord(row.value.stop)
								? {
										layer: row.value.stop.layer,
										id: row.value.stop.id,
										max: parseStudyMeasurement(row.value.stop.max),
										consumed: parseStudyMeasurement(row.value.stop.consumed),
									}
								: undefined
						return isStudyStop(stop) ? [stop] : []
					}),
					events: Object.fromEntries(
						[...Map.groupBy(target.evidence, ({ event }) => event)].map(
							([event, entries]) => [event, entries.length] as const,
						),
					),
					projection: projections.get(target),
				}
			}),
		})),
	}
}

/** Projects fixed and declared HTTP identities around the retained execution population.
 * @param declaration - The validated opening row.
 * @param execution - The retained execution attempt count, including the current attempt.
 * @returns Maintenance, preflight, optional declared model steps and offset postflight identities.
 * @example
 * ```ts
 * declare const declaration: StudyExchangeDeclaration
 * buildStudyExchangeSequence(declaration, 0)[0]?.stage // 'maintenance' when a daemon is owned, else 'preflight'
 * ```
 */
export function buildStudyExchangeSequence(
	declaration: StudyExchangeDeclaration,
	execution: number,
): readonly StudyExchangeIdentity[] {
	if (!Number.isSafeInteger(execution) || execution < 0)
		throw new StudyError('CUSTODY', 'Invalid execution exchange count')
	const first = declaration.goals[0]
	const last = declaration.goals.at(-1)
	if (first === undefined || last === undefined)
		throw new StudyError('CUSTODY', 'Exchange procedure is empty')
	const models = collectStudyOllamaModels(declaration.models)
	const maintenance: readonly StudyExchangeIdentity[] = declaration.maintenance.map(
		(_model, index) => ({
			ordinal: index + 1,
			goal: first,
			role: 'maintenance',
			path: '/api/generate',
			method: 'POST',
			stage: 'maintenance',
		}),
	)
	const preflight: readonly StudyExchangeIdentity[] = [
		'/api/version',
		'/api/tags',
		...models.map(() => '/api/show'),
	].map((path, index) => ({
		ordinal: maintenance.length + index + 1,
		goal: first,
		role: 'metadata',
		path:
			path === '/api/version' ? '/api/version' : path === '/api/tags' ? '/api/tags' : '/api/show',
		method: path === '/api/show' ? 'POST' : 'GET',
		stage: 'preflight',
	}))
	const steps: readonly StudyExchangeIdentity[] = (declaration.procedure ?? []).map(
		(step, index) => ({
			ordinal: maintenance.length + preflight.length + index + 1,
			goal: step.goal,
			role: step.role,
			path: step.path,
			method: 'POST',
			stage: 'execution',
			step: step.ordinal,
		}),
	)
	const postflight: readonly StudyExchangeIdentity[] = preflight.map((identity, index) => ({
		...identity,
		ordinal: maintenance.length + preflight.length + execution + index + 1,
		goal: last,
		stage: 'postflight',
	}))
	return [...maintenance, ...preflight, ...steps, ...postflight]
}

/** Projects only the repeated identity fields of a retained HTTP exchange.
 * @param identity - The row whose body and lifecycle fields are omitted.
 * @returns The identity repeated by its attempt and terminal.
 * @example
 * ```ts
 * declare const attempt: StudyExchangeAttempt
 * projectStudyExchangeIdentity(attempt) // { ordinal, goal, role, path, method, stage, step? } without the body bytes
 * ```
 */
export function projectStudyExchangeIdentity(
	identity: StudyExchangeIdentity,
): StudyExchangeIdentity {
	return {
		ordinal: identity.ordinal,
		goal: identity.goal,
		role: identity.role,
		path: identity.path,
		method: identity.method,
		stage: identity.stage,
		...(identity.step === undefined ? {} : { step: identity.step }),
	}
}

/** Validates the exact declaration order and request bytes of an admitted exchange.
 * @param declaration - The validated opening horizon and optional procedure.
 * @param request - The admitted request to join.
 * @param execution - The retained execution attempt count.
 * @returns Nothing after identity, exact-body or capture-length validation.
 * @example
 * ```ts
 * declare const declaration: StudyExchangeDeclaration
 * declare const attempt: StudyExchangeAttempt
 * validateStudyExchangeRequest(declaration, attempt, 0) // throws a CUSTODY StudyError when the attempt is out of sequence
 * ```
 */
export function validateStudyExchangeRequest(
	declaration: StudyExchangeDeclaration,
	request: StudyExchangeAttempt,
	execution: number,
): void {
	if (request.stage === 'execution' && declaration.procedure === undefined) return
	const expected = buildStudyExchangeSequence(declaration, execution).find(
		(identity) => identity.ordinal === request.ordinal && identity.stage === request.stage,
	)
	if (
		expected === undefined ||
		canonicalStringify(expected) !== canonicalStringify(projectStudyExchangeIdentity(request))
	)
		throw new StudyError('CUSTODY', 'Exchange differs from its declared order')
	const bytes = Buffer.from(request.body, 'base64')
	if (request.stage === 'execution') {
		const step = declaration.procedure?.find((entry) => entry.ordinal === request.step)
		if (
			step === undefined ||
			(step.admission === 'exact'
				? !bytes.equals(Buffer.from(step.body)) || request.digest !== step.input
				: bytes.length !== step.bytes)
		)
			throw new StudyError('CUSTODY', 'Exchange request differs from its declared admission')
		return
	}
	if (request.stage === 'maintenance') {
		const model = declaration.maintenance[request.ordinal - 1]
		const body = parseJSON(bytes.toString('utf8'))
		if (
			model === undefined ||
			!isRecord(body) ||
			body.model !== model.name ||
			body.keep_alive !== 0
		)
			throw new StudyError('CUSTODY', 'Maintenance request differs from its declaration')
		return
	}
	const models = collectStudyOllamaModels(declaration.models)
	const population = models.length + 2
	const offset =
		request.ordinal -
		declaration.maintenance.length -
		(request.stage === 'postflight' ? population + execution : 0) -
		1
	const model = models[offset - 2]
	const body =
		request.path === '/api/show' && model !== undefined ? JSON.stringify({ model: model.name }) : ''
	if (!bytes.equals(Buffer.from(body)))
		throw new StudyError('CUSTODY', 'Metadata request differs from its declaration')
}

/** Builds the progress of a journal that holds only its declaration.
 * @param declaration - The validated opening row.
 * @returns The progress one row at a time extends.
 * @example
 * ```ts
 * buildStudyExchangeProgress(declaration).attempts // 0
 * ```
 */
export function buildStudyExchangeProgress(
	declaration: StudyExchangeDeclaration,
): StudyExchangeProgress {
	const population = buildStudyExchangeSequence(declaration, 0)
	return {
		declaration,
		prefix: population.filter((row) => row.stage === 'maintenance' || row.stage === 'preflight')
			.length,
		postflight: population.filter((row) => row.stage === 'postflight').length,
		previous: declaration,
		attempts: 0,
		execution: 0,
		goal: undefined,
		closed: false,
	}
}

/** Validates the next row against the journal before it and derives the journal after it.
 * @remarks
 * Each row reads only the progress, so a journal costs one step per row, and a sink appends without
 * revisiting a row it accepted.
 * @param progress - The progress of every row before this one.
 * @param row - The next row, itself already valid.
 * @returns The progress including the row.
 * @throws StudyError - Thrown with `CUSTODY` when the row does not join its preceding attempt and declared sequence.
 * @example
 * ```ts
 * advanceStudyExchangeProgress(progress, row).attempts
 * ```
 */
export function advanceStudyExchangeProgress(
	progress: StudyExchangeProgress,
	row: StudyExchangeRow,
): StudyExchangeProgress {
	const { declaration, previous, prefix } = progress
	if (progress.closed) throw new StudyError('CUSTODY', 'Exchange completion is partial or failed')
	if (row.phase === 'attempt') {
		if (previous.phase !== 'declaration' && previous.phase !== 'response')
			throw new StudyError('CUSTODY', 'Exchange attempt overlaps an unfinished attempt')
		if (row.ordinal !== progress.attempts + 1)
			throw new StudyError('CUSTODY', 'Exchange ordinals are not contiguous')
		const execution = progress.execution + (row.stage === 'execution' ? 1 : 0)
		const goal = row.stage === 'execution' ? declaration.goals.indexOf(row.goal) : progress.goal
		if (
			row.stage === 'execution' &&
			(row.step !== execution ||
				row.ordinal !== prefix + execution ||
				progress.execution >= declaration.record.calls ||
				goal === undefined ||
				goal < 0 ||
				(progress.goal !== undefined && goal < progress.goal))
		)
			throw new StudyError('CUSTODY', 'Execution differs from its horizon, calls or stage order')
		validateStudyExchangeRequest(declaration, row, execution)
		return {
			...progress,
			previous: row,
			attempts: progress.attempts + 1,
			execution,
			goal,
		}
	}
	if (row.phase === 'response' || row.phase === 'failure') {
		if (
			previous.phase !== 'attempt' ||
			canonicalStringify(projectStudyExchangeIdentity(previous)) !==
				canonicalStringify(projectStudyExchangeIdentity(row))
		)
			throw new StudyError('CUSTODY', 'Exchange terminal has no matching attempt')
		return { ...progress, previous: row }
	}
	if (row.phase === 'complete') {
		if (
			previous.phase !== 'response' ||
			row.count !== progress.attempts ||
			row.count !== prefix + progress.execution + progress.postflight ||
			(declaration.procedure !== undefined && progress.execution !== declaration.procedure.length)
		)
			throw new StudyError('CUSTODY', 'Exchange completion is partial or failed')
		return { ...progress, previous: row, closed: true }
	}
	throw new StudyError('CUSTODY', 'Exchange declaration repeats')
}

/** Validates a serialized journal prefix or its complete successful population.
 * @param rows - The owned rows in physical append order.
 * @param complete - If true, requires successful completion; if false, admits an unfinished prefix.
 * @returns The progress after the last row.
 * @throws StudyError - Thrown with `CUSTODY` when a row does not join its preceding attempt and declared sequence.
 * @example
 * ```ts
 * declare const rows: readonly StudyExchangeRow[]
 * validateStudyExchangeRows(rows, false).attempts // the attempts the prefix holds
 * ```
 */
export function validateStudyExchangeRows(
	rows: readonly StudyExchangeRow[],
	complete = true,
): StudyExchangeProgress {
	const declaration = rows[0]
	if (declaration?.phase !== 'declaration' || !rows.every(isStudyExchangeRow))
		throw new StudyError('CUSTODY', 'Exchange declaration or row is invalid')
	const progress = rows
		.values()
		.drop(1)
		.reduce(advanceStudyExchangeProgress, buildStudyExchangeProgress(declaration))
	if (complete && !progress.closed)
		throw new StudyError('CUSTODY', 'Exchange history has no successful completion')
	return progress
}

/** Reads strict complete LF-framed exchange rows with verified bodies and declaration joins.
 * @param bytes - The bounded retained sidecar bytes.
 * @param complete - If true, requires completion; if false, admits a verified unfinished prefix.
 * @returns Owned rows in physical order.
 * @example
 * ```ts
 * declare const bytes: Uint8Array
 * readStudyExchangeRows(bytes)[0]?.phase // 'declaration'
 * ```
 */
export function readStudyExchangeRows(
	bytes: Uint8Array,
	complete = true,
): readonly StudyExchangeRow[] {
	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
		if (!text.endsWith('\n'))
			throw new StudyError('CUSTODY', 'Exchange sidecar ends with a partial record')
		const rows = text
			.split(/\r\n|\n/)
			.slice(0, -1)
			.map((line) => {
				const row = parseJSON(line)
				if (!isStudyExchangeRow(row))
					throw new StudyError('CUSTODY', 'Exchange sidecar contains an invalid row')
				return row
			})
		validateStudyExchangeRows(rows, complete)
		return rows
	} catch (error) {
		throw new StudyError(
			'CUSTODY',
			error instanceof Error ? error.message : 'Invalid exchange bytes',
		)
	}
}

/** Validates complete history envelopes again before a replay may perform dependent work.
 * @param history - The strict-reader result, treated as untrusted at this boundary.
 * @returns Nothing after complete row, file and declaration verification.
 * @example
 * ```ts
 * declare const history: StudyExchangeHistory
 * validateStudyExchangeHistory(history) // returns for a history the strict reader produced
 * validateStudyExchangeHistory({ ...history, exchanges: [] }) // throws a CUSTODY StudyError
 * ```
 */
export function validateStudyExchangeHistory(history: StudyExchangeHistory): void {
	if (
		!isStudyExchangeHistory(history) ||
		history.file.path !== `trials/${history.declaration.trial}/exchanges.jsonl`
	)
		throw new StudyError('CUSTODY', 'Replay requires a verified sealed exchange history')
	const rows = [
		history.declaration,
		...history.exchanges.flatMap((pair) => [pair.attempt, pair.response]),
		history.completion,
	]
	validateStudyExchangeRows(rows)
	const bytes = Buffer.from(rows.map((row) => JSON.stringify(row) + '\n').join(''))
	if (
		bytes.length > history.declaration.record.bytes ||
		history.file.bytes !== bytes.length ||
		history.file.digest !== hashStudyBytes(bytes)
	)
		throw new StudyError('CUSTODY', 'Replay history differs from its retained file identity')
}

/** Joins recorded exchanges to exactly one dispatch and wire evidence identity per ordinal.
 * @param rows - The complete successful sidecar rows.
 * @param evidence - The validated trial evidence rows.
 * @returns Nothing when all retained exchange identities have exact evidence counterparts.
 * @example
 * ```ts
 * declare const rows: readonly StudyExchangeRow[]
 * declare const evidence: readonly StudyEvidence[]
 * validateStudyExchangeEvidence(rows, evidence) // throws a CUSTODY StudyError when an ordinal has no evidence row
 * ```
 */
export function validateStudyExchangeEvidence(
	rows: readonly StudyExchangeRow[],
	evidence: readonly StudyEvidence[],
): void {
	const attempts = rows.filter((row) => row.phase === 'attempt')
	for (const event of ['dispatch', 'wire']) {
		const joined = evidence.filter(
			(row) => row.event === event && isRecord(row.value) && row.value.ordinal !== undefined,
		)
		if (
			joined.length !== attempts.length ||
			!joined.every((row, index) => {
				const request = attempts[index]
				return (
					request !== undefined &&
					isRecord(row.value) &&
					row.value.ordinal === request.ordinal &&
					row.goal === request.goal &&
					row.value.role === request.role &&
					row.value.path === request.path
				)
			})
		)
			throw new StudyError('CUSTODY', 'Exchange sidecar and evidence ordinals do not join exactly')
	}
}

/** Reads and joins a complete trial sidecar before or after sealing.
 * @param directory - The result directory.
 * @param manifest - The verified manifest declaring recording and bounds.
 * @param trial - The exact scheduled trial id.
 * @param file - The inventory identity read for this sidecar.
 * @param evidence - The inventory identity read for the trial's evidence file.
 * @returns Complete rows after byte, declaration and evidence joins.
 * @throws StudyError - Thrown with `CUSTODY` when either identity names another file, either file's bytes differ from its identity, or the sidecar's declaration, the evidence, or their join is invalid.
 * @example
 * ```ts
 * declare const result: StudySealedResult
 * declare const file: StudyFile
 * declare const evidence: StudyFile
 * const rows = await readStudyTrialExchanges(
 * 	result.directory,
 * 	result.manifest,
 * 	'r1-s1-a1',
 * 	file,
 * 	evidence,
 * )
 * rows.at(-1)?.phase // 'complete'
 * ```
 */
export async function readStudyTrialExchanges(
	directory: string,
	manifest: StudyManifest,
	trial: string,
	file: StudyFile,
	evidence: StudyFile,
): Promise<readonly StudyExchangeRow[]> {
	if (evidence.path !== `trials/${trial}/evidence.jsonl`)
		throw new StudyError('CUSTODY', 'Evidence identity names another file')
	const rows = await readStudyTrialSidecar(directory, manifest, trial, file)
	const bytes = await readStudyBytes(
		join(directory, 'execution', 'trials', trial, 'evidence.jsonl'),
		manifest.bounds.trial.bytes,
	)
	if (bytes.length !== evidence.bytes || hashStudyBytes(bytes) !== evidence.digest)
		throw new StudyError('CUSTODY', 'Evidence changed during reading')
	validateStudyExchangeEvidence(rows, validateStudyEvidenceBytes(bytes, manifest, trial))
	return rows
}

/** Reads a complete trial sidecar and checks its bytes and declaration, without joining it to the trial's evidence.
 * @param directory - The result directory.
 * @param manifest - The verified manifest declaring recording and bounds.
 * @param trial - The exact scheduled trial id.
 * @param file - The inventory identity read for this sidecar.
 * @returns Complete rows after the byte and declaration checks; `validateStudyExchangeEvidence` joins them to evidence.
 * @throws StudyError - Thrown with `CUSTODY` when the manifest declares no recording, the bytes differ from the file identity, or the declaration differs from the trial.
 * @example
 * ```ts
 * declare const result: StudySealedResult
 * declare const file: StudyFile
 * const rows = await readStudyTrialSidecar(result.directory, result.manifest, 'r1-s1-a1', file)
 * rows[0]?.phase // 'declaration'
 * ```
 */
export async function readStudyTrialSidecar(
	directory: string,
	manifest: StudyManifest,
	trial: string,
	file: StudyFile,
): Promise<readonly StudyExchangeRow[]> {
	if (manifest.record === undefined || file.path !== `trials/${trial}/exchanges.jsonl`)
		throw new StudyError('CUSTODY', 'Sidecar has no recording declaration')
	const bytes = await readStudyBytes(
		join(directory, 'execution', 'trials', trial, 'exchanges.jsonl'),
		manifest.record.bytes,
	)
	if (bytes.length !== file.bytes || hashStudyBytes(bytes) !== file.digest)
		throw new StudyError('CUSTODY', 'Exchange sidecar changed during reading')
	const rows = readStudyExchangeRows(bytes)
	const declaration = rows[0]
	const scheduled = manifest.schedule.find((entry) => entry.id === trial)
	const scenario = manifest.scenarios.find((entry) => entry.id === scheduled?.scenario)
	if (
		declaration?.phase !== 'declaration' ||
		declaration.trial !== trial ||
		scenario === undefined ||
		canonicalStringify(declaration.goals) !==
			canonicalStringify(scenario.goals.map((goal) => goal.id)) ||
		canonicalStringify(declaration.record) !== canonicalStringify(manifest.record) ||
		canonicalStringify(
			declaration.ancestor === undefined
				? undefined
				: {
						result: declaration.ancestor.result,
						seal: declaration.ancestor.seal,
						identity: declaration.ancestor.identity,
					},
		) !== canonicalStringify(manifest.ancestor) ||
		canonicalStringify(declaration.keyed) !== canonicalStringify(manifest.keyed)
	)
		throw new StudyError('CUSTODY', 'Exchange declaration differs from its trial')
	return rows
}

/** Reads a sealed trial's exact complete exchange history from a result its caller verified, without verifying the result again.
 * @param result - The sealed execution a `readStudyResult` call returned.
 * @param trial - The scheduled trial id.
 * @returns Complete ordered request and response pairs with the sidecar's sealed file identity and the result's seal.
 * @throws StudyError - Thrown with `CUSTODY` when the trial holds no sealed sidecar or evidence file, either file's bytes differ from its sealed digest, or its rows, boundaries, or evidence join are invalid.
 * @example
 * ```ts
 * declare const result: StudySealedResult
 * const history = await readStudyTrialHistory(result, 'r1-s1-a1')
 * history.seal === result.seal.id // true
 * ```
 */
export async function readStudyTrialHistory(
	result: StudySealedResult,
	trial: string,
): Promise<StudyExchangeHistory> {
	const file = result.seal.files.find((entry) => entry.path === `trials/${trial}/exchanges.jsonl`)
	if (file === undefined)
		throw new StudyError('CUSTODY', 'Recorded trial is missing its exchange sidecar')
	const evidence = result.seal.files.find(
		(entry) => entry.path === `trials/${trial}/evidence.jsonl`,
	)
	if (evidence === undefined)
		throw new StudyError('CUSTODY', 'Sealed trial is missing its evidence file')
	const rows = await readStudyTrialExchanges(
		result.directory,
		result.manifest,
		trial,
		file,
		evidence,
	)
	const declaration = rows[0]
	const completion = rows.at(-1)
	if (declaration?.phase !== 'declaration' || completion?.phase !== 'complete')
		throw new StudyError('CUSTODY', 'Exchange boundaries are missing')
	const exchanges: readonly StudyRecordedExchange[] = rows.flatMap((row, index) => {
		const response = rows[index + 1]
		return row.phase === 'attempt' && response?.phase === 'response'
			? [{ attempt: row, response }]
			: []
	})
	const history = { seal: result.seal.id, file, declaration, exchanges, completion }
	validateStudyExchangeHistory(history)
	return history
}

/** Reads a sealed trial's exact complete exchange history after reverifying its entire result.
 * @param result - The sealed execution selected for replay.
 * @param trial - The scheduled trial id.
 * @returns Complete ordered request and response pairs with their verified file and seal identities.
 * @example
 * ```ts
 * declare const result: StudySealedResult
 * const history = await readStudyExchanges(result, 'r1-s1-a1')
 * history.seal === result.seal.id // true
 * ```
 */
export async function readStudyExchanges(
	result: StudySealedResult,
	trial: string,
): Promise<StudyExchangeHistory> {
	const verified = await readStudyResult(result.directory)
	if (verified.status !== 'sealed' || verified.seal.id !== result.seal.id)
		throw new StudyError('CUSTODY', 'Replay result is unsealed or changed')
	return readStudyTrialHistory(verified, trial)
}
