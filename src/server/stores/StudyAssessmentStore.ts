import type { StudyAssessment, StudyJudgment, StudyLabelSheet, StudyRubric } from '@src/core'
import type {
	StudyAssessmentStoreInterface,
	StudyAssessmentStoreOptions,
	StudyPacketBundle,
	StudyPacketLink,
	StudySealedResult,
} from './types.js'
import {
	StudyError,
	computeStudyScores,
	parseStudyAssessment,
	parseStudyLabelSheet,
	parseStudyRubric,
	isStudyDigest,
} from '@src/core'
import { canonicalStringify } from '@orkestrel/contract'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { decodeStudyJSON, encodeStudyJSON, hashStudyBytes, matchesSystemError } from '../helpers.js'
import { STUDY_CUSTODY_BYTES } from './constants.js'
import {
	checkStudyDirectory,
	buildStudyPacket,
	buildStudyPacketLinks,
	computeStudyPacketDigest,
	readStudyBytes,
	readStudyResult,
	translateStudyPacketLabels,
	writeStudyBytes,
} from './helpers.js'

/**
 * Retains immutable deterministic grading versions independently of execution bytes.
 * @example
 * ```ts
 * declare const result: StudySealedResult
 * declare const rubric: Uint8Array
 * declare const assessment: StudyAssessment
 * const versions = new StudyAssessmentStore({ result, rubric })
 * const id = await versions.write(assessment)
 * await versions.read(id) // the retained assessment
 * ```
 */
export class StudyAssessmentStore implements StudyAssessmentStoreInterface {
	readonly #result: StudySealedResult
	readonly #grades: string
	readonly #rubric: StudyRubric
	readonly #rubricBytes: Uint8Array
	readonly #rubricDigest: string
	readonly #labels: StudyLabelSheet | undefined
	readonly #labelsBytes: Uint8Array | undefined
	readonly #labelsDigest: string | undefined
	readonly #packet: StudyPacketBundle | undefined
	// The verified reading's semantic horizon, built once per rubric identity: its neutral links and its packet.
	readonly #links = new Map<string, readonly StudyPacketLink[]>()
	readonly #packets = new Map<string, StudyPacketBundle | undefined>()
	// The writes not yet settled; a write joins when called and leaves when it settles, and each waits for every earlier one.
	readonly #writes = new Set<Promise<string>>()

	/**
	 * Owns exact imported grading bytes without writing any custody files.
	 * @param options - The verified execution and exact rubric and optional labels bytes
	 * @throws StudyError - Thrown when imported bytes exceed bounds or fail validation
	 * @remarks
	 * The store validates every version against the verified reading `options.result` holds, and
	 * reads the execution again around every read and right before a write publishes.
	 */
	constructor(options: StudyAssessmentStoreOptions) {
		if (options.result.status !== 'sealed')
			throw new StudyError('CUSTODY', 'Grading requires a sealed execution')
		if (
			options.rubric.byteLength > STUDY_CUSTODY_BYTES ||
			(options.labels !== undefined && options.labels.byteLength > STUDY_CUSTODY_BYTES)
		)
			throw new StudyError('CAPACITY', 'Imported grading bytes exceed the metadata allowance')
		this.#result = options.result
		// Fixed here, so after construction only a verification reads the result's directory.
		this.#grades = join(options.result.directory, 'grades')
		this.#rubricBytes = new Uint8Array(options.rubric)
		this.#rubricDigest = hashStudyBytes(this.#rubricBytes)
		this.#rubric = parseStudyRubric(decodeStudyJSON(this.#rubricBytes))
		this.#labelsBytes = options.labels === undefined ? undefined : new Uint8Array(options.labels)
		this.#labelsDigest =
			this.#labelsBytes === undefined ? undefined : hashStudyBytes(this.#labelsBytes)
		this.#labels =
			this.#labelsBytes === undefined
				? undefined
				: parseStudyLabelSheet(decodeStudyJSON(this.#labelsBytes))
		if (
			options.packet !== undefined &&
			(options.packet.content.byteLength > STUDY_CUSTODY_BYTES ||
				options.packet.legend.byteLength > STUDY_CUSTODY_BYTES)
		)
			throw new StudyError('CAPACITY', 'Packet exceeds the grading metadata allowance')
		this.#packet =
			options.packet === undefined
				? undefined
				: {
						content: new Uint8Array(options.packet.content),
						legend: new Uint8Array(options.packet.legend),
					}
	}

	/**
	 * Translates the imported labels through the verified execution's sealed semantic horizon.
	 * @returns The labels' judgments under scheduled trial and criterion identities; empty without imported labels
	 * @throws StudyError - Thrown when the labels bind a different semantic packet or name a foreign identity
	 * @example
	 * ```ts
	 * declare const result: StudySealedResult
	 * declare const rubric: Uint8Array
	 * declare const labels: Uint8Array
	 * new StudyAssessmentStore({ result, rubric, labels }).translate() // the labels under sealed identities
	 * ```
	 */
	translate(): readonly StudyJudgment[] {
		return this.#labels === undefined
			? Object.freeze([])
			: this.#translate(this.#rubric, this.#rubricDigest, this.#labels)
	}

	/**
	 * Retains a deterministic grading version or verifies identical existing bytes.
	 * @param assessment - The complete evidence-backed judgments and artifact bindings
	 * @returns The exact grading-byte SHA-256 identity
	 * @throws StudyError - Thrown when coverage, bindings, or existing bytes are invalid
	 */
	write(assessment: StudyAssessment): Promise<string> {
		try {
			const snapshot = parseStudyAssessment(assessment)
			const bytes = encodeStudyJSON(snapshot)
			if (bytes.byteLength > STUDY_CUSTODY_BYTES)
				throw new StudyError('CAPACITY', 'Grading exceeds the metadata allowance')
			const previous = Promise.allSettled([...this.#writes])
			const operation = previous.then(() => this.#write(snapshot, bytes))
			this.#writes.add(operation)
			void operation.then(
				() => this.#writes.delete(operation),
				() => this.#writes.delete(operation),
			)
			return operation
		} catch (error) {
			return Promise.reject(error)
		}
	}

	/**
	 * Reads an immutable grading version and verifies every bound artifact byte.
	 * @param id - The grading-byte SHA-256 identity
	 * @returns The verified assessment, or undefined when the version does not exist
	 * @throws StudyError - Thrown when an existing version is partial or tampered
	 * @remarks It reads the execution again before and after it reads the version, refusing one that no longer matches the verified reading's seal, and validates the version against that verified reading.
	 */
	async read(id: string): Promise<StudyAssessment | undefined> {
		if (!isStudyDigest(id)) throw new StudyError('EVIDENCE', 'Invalid grading identity')
		await this.#verifyResult()
		return this.#read(id)
	}

	// Reads a version after a check of the execution its caller ran, and checks the execution again after reading it.
	async #read(id: string): Promise<StudyAssessment | undefined> {
		const directory = join(this.#grades, id)
		try {
			await lstat(directory)
		} catch (error) {
			if (matchesSystemError(error, 'ENOENT')) return undefined
			throw error
		}
		await checkStudyDirectory(directory)
		const bytes = await readStudyBytes(join(directory, 'grading.json'), STUDY_CUSTODY_BYTES)
		if (hashStudyBytes(bytes) !== id)
			throw new StudyError('CUSTODY', 'Grading identity differs from its exact bytes')
		const assessment = parseStudyAssessment(decodeStudyJSON(bytes))
		const expected = [
			'grading.json',
			`${assessment.rubric}.rubric.json`,
			...(assessment.labels === undefined ? [] : [`${assessment.labels}.labels.json`]),
			...(assessment.packet === undefined
				? []
				: [`${assessment.packet}.packet.json`, `${assessment.packet}.mapping.json`]),
		]
		const entries = await readdir(directory, { withFileTypes: true })
		if (
			entries.length !== expected.length ||
			entries.some(
				(entry) => !entry.isFile() || entry.isSymbolicLink() || !expected.includes(entry.name),
			)
		)
			throw new StudyError('CUSTODY', 'Grading inventory differs from its bound artifacts')
		const rubricBytes = await readStudyBytes(
			join(directory, `${assessment.rubric}.rubric.json`),
			STUDY_CUSTODY_BYTES,
		)
		if (hashStudyBytes(rubricBytes) !== assessment.rubric)
			throw new StudyError('CUSTODY', 'Rubric bytes differ from the grading identity')
		const rubric = parseStudyRubric(decodeStudyJSON(rubricBytes))
		const labels =
			assessment.labels === undefined
				? undefined
				: await this.#retrieve(directory, assessment.labels)
		const packet: StudyPacketBundle | undefined =
			assessment.packet === undefined
				? undefined
				: {
						content: await readStudyBytes(
							join(directory, `${assessment.packet}.packet.json`),
							STUDY_CUSTODY_BYTES,
						),
						legend: await readStudyBytes(
							join(directory, `${assessment.packet}.mapping.json`),
							STUDY_CUSTODY_BYTES,
						),
					}
		this.#validate(assessment, rubric, labels, packet)
		await this.#verifyResult()
		return assessment
	}

	async #retrieve(directory: string, digest: string): Promise<StudyLabelSheet> {
		const bytes = await readStudyBytes(
			join(directory, `${digest}.labels.json`),
			STUDY_CUSTODY_BYTES,
		)
		if (hashStudyBytes(bytes) !== digest)
			throw new StudyError('CUSTODY', 'Labels bytes differ from the grading identity')
		return parseStudyLabelSheet(decodeStudyJSON(bytes))
	}

	async #write(assessment: StudyAssessment, bytes: Uint8Array): Promise<string> {
		await this.#verifyResult()
		if (assessment.rubric !== this.#rubricDigest || assessment.labels !== this.#labelsDigest)
			throw new StudyError('EVIDENCE', 'Grading does not bind the imported artifact bytes')
		this.#validate(assessment, this.#rubric, this.#labels, this.#packet)
		const id = hashStudyBytes(bytes)
		try {
			await mkdir(this.#grades)
		} catch (error) {
			if (!matchesSystemError(error, 'EEXIST')) throw error
		}
		await checkStudyDirectory(this.#grades)
		const directory = join(this.#grades, id)
		const exists = await lstat(directory).then(
			() => true,
			(error: unknown) => {
				if (matchesSystemError(error, 'ENOENT')) return false
				throw error
			},
		)
		if (exists) {
			const copy = await this.#read(id)
			if (
				copy === undefined ||
				canonicalStringify(copy) !== canonicalStringify(assessment) ||
				hashStudyBytes(
					await readStudyBytes(join(directory, 'grading.json'), STUDY_CUSTODY_BYTES),
				) !== id
			)
				throw new StudyError('CUSTODY', 'Existing grading version is incompatible')
			return id
		}
		const staging = join(this.#grades, `.${id}-${randomUUID()}.tmp`)
		await mkdir(staging)
		try {
			await writeStudyBytes(join(staging, `${this.#rubricDigest}.rubric.json`), this.#rubricBytes)
			if (this.#packet !== undefined && assessment.packet !== undefined) {
				await writeStudyBytes(
					join(staging, `${assessment.packet}.packet.json`),
					this.#packet.content,
				)
				await writeStudyBytes(
					join(staging, `${assessment.packet}.mapping.json`),
					this.#packet.legend,
				)
			}
			if (this.#labelsBytes !== undefined && this.#labelsDigest !== undefined)
				await writeStudyBytes(join(staging, `${this.#labelsDigest}.labels.json`), this.#labelsBytes)
			await writeStudyBytes(join(staging, 'grading.json'), bytes)
			await rename(staging, directory)
		} catch (error) {
			await rm(staging, { recursive: true, force: true }).catch(() => undefined)
			if (
				!matchesSystemError(error, 'EEXIST') &&
				!matchesSystemError(error, 'ENOTEMPTY') &&
				!matchesSystemError(error, 'EPERM')
			)
				throw error
			const copy = await this.#read(id)
			if (copy === undefined) throw error
			if (
				canonicalStringify(copy) !== canonicalStringify(assessment) ||
				hashStudyBytes(
					await readStudyBytes(join(directory, 'grading.json'), STUDY_CUSTODY_BYTES),
				) !== id
			)
				throw new StudyError('CUSTODY', 'Existing grading version is incompatible')
			return id
		}
		await this.#read(id)
		return id
	}

	// Reads the execution again and refuses when it no longer matches the verified reading's seal.
	async #verifyResult(): Promise<void> {
		const result = await readStudyResult(this.#result.directory)
		if (result.status !== 'sealed' || result.seal.id !== this.#result.seal.id)
			throw new StudyError('CUSTODY', 'Execution no longer matches the verified seal')
	}

	// Builds the verified reading's links and packet for a rubric once, and returns the packet.
	#horizon(rubric: StudyRubric, digest: string): StudyPacketBundle | undefined {
		if (!this.#packets.has(digest)) {
			const links = buildStudyPacketLinks(this.#result, rubric)
			const packet = buildStudyPacket(this.#result, rubric, digest, links)
			this.#links.set(digest, links)
			this.#packets.set(digest, packet)
		}
		return this.#packets.get(digest)
	}

	#translate(
		rubric: StudyRubric,
		digest: string,
		labels: StudyLabelSheet,
	): readonly StudyJudgment[] {
		const packet = this.#horizon(rubric, digest)
		const links = this.#links.get(digest)
		if (packet === undefined || links === undefined)
			throw new StudyError('EVIDENCE', 'Labels bind a different semantic packet')
		return translateStudyPacketLabels(packet, links, labels)
	}

	#validate(
		assessment: StudyAssessment,
		rubric: StudyRubric,
		labels: StudyLabelSheet | undefined,
		packet: StudyPacketBundle | undefined,
	): void {
		if (assessment.result !== this.#result.seal.id)
			throw new StudyError('EVIDENCE', 'Grading binds a different execution seal')
		computeStudyScores(this.#result.manifest, rubric, assessment)
		if (assessment.packet !== (packet === undefined ? undefined : computeStudyPacketDigest(packet)))
			throw new StudyError('CUSTODY', 'Grading packet bytes do not match their bundle identity')
		if (packet !== undefined) {
			const expected = this.#horizon(rubric, assessment.rubric)
			if (
				expected === undefined ||
				hashStudyBytes(expected.content) !== hashStudyBytes(packet.content) ||
				hashStudyBytes(expected.legend) !== hashStudyBytes(packet.legend)
			)
				throw new StudyError('CUSTODY', 'Grading packet differs from the sealed semantic horizon')
		}
		if (labels !== undefined && packet === undefined)
			throw new StudyError('EVIDENCE', 'Imported labels require a retained semantic packet')
		const translated =
			labels === undefined ? [] : this.#translate(rubric, assessment.rubric, labels)
		const imported = new Set(translated.map((judgment) => canonicalStringify(judgment)))
		const judgments = new Map(
			assessment.judgments.map((judgment) => [
				canonicalStringify([judgment.trial, judgment.criterion]),
				judgment,
			]),
		)
		for (const trial of this.#result.manifest.schedule) {
			for (const criterion of rubric.criteria) {
				if (criterion.scenario !== trial.scenario) continue
				const judgment = judgments.get(canonicalStringify([trial.id, criterion.id]))
				if (judgment === undefined)
					throw new StudyError('EVIDENCE', 'Grading must record every scheduled criterion judgment')
				if (
					criterion.method === 'semantic' &&
					judgment.verdict !== 'unknown' &&
					!imported.has(canonicalStringify(judgment))
				)
					throw new StudyError('EVIDENCE', 'Semantic verdict has no bound imported label')
			}
		}
		const recorded = new Set(assessment.judgments.map((judgment) => canonicalStringify(judgment)))
		if (translated.some((judgment) => !recorded.has(canonicalStringify(judgment))))
			throw new StudyError(
				'EVIDENCE',
				'Imported label is absent or differs from its recorded judgment',
			)
	}
}
