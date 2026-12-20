import type { StudyAttempt, StudyManifest, StudySinkInterface, StudyTrial } from '@src/core'
import type {
	StudyCustodyPhase,
	StudyExchangeDestination,
	StudyExchangeDeclaration,
	StudyResultStoreOptions,
	StudyResultStoreInterface,
	StudySeal,
	StudyTrialCustody,
} from './types.js'
import { StudyError } from '@src/core'
import { canonicalStringify, isNumber, isRecord, isString } from '@orkestrel/contract'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { decodeStudyJSON, encodeStudyJSON, hashStudyBytes, matchesSystemError } from '../helpers.js'
import { STUDY_ATTEMPT_PART, STUDY_CUSTODY_BYTES, STUDY_WRITER_LOCK_BYTES } from './constants.js'
import {
	checkStudyDirectory,
	computeStudySealId,
	readStudyBytes,
	readStudyResult,
	readStudyTrialExchanges,
	restoreStudyWriterLock,
	scanStudyExecution,
	validateStudyEvidenceBytes,
	publishStudyBytes,
	writeStudyBytes,
} from './helpers.js'
import { StudyEvidenceSink } from './StudyEvidenceSink.js'
import {
	isStudyCustodyAttempt,
	isStudyCustodyManifest,
	isStudyCustodyTrial,
	isStudyExchangeDeclaration,
} from './validators.js'

/**
 * Owns append-only execution bytes and seals only a complete terminal population.
 * @example
 * ```ts
 * declare const directory: string
 * declare const manifest: StudyManifest
 * const store = new StudyResultStore({ directory, manifest })
 * await store.create()
 * ```
 */
export class StudyResultStore implements StudyResultStoreInterface {
	static readonly #active = new Map<string, symbol>()
	readonly #directory: string
	readonly #lockPath: string
	#lock: { readonly token: symbol; readonly nonce: string } | undefined
	readonly #manifest: StudyManifest
	readonly #trials = new Map<string, StudyTrialCustody>()
	readonly #resumed = new Set<string>()
	readonly #admissions = new Set<string>()
	readonly #exchanges = new Map<string, StudyExchangeDestination>()
	readonly #operations = new Set<Promise<unknown>>()
	#phase: StudyCustodyPhase = 'new'
	#closed = false
	#shutdown: Promise<void> | undefined
	#bytes = 0

	/**
	 * Owns a validated manifest snapshot without creating any files.
	 * @param options - The result directory and execution declaration
	 * @throws StudyError - Thrown when the manifest is invalid
	 */
	constructor(options: StudyResultStoreOptions) {
		if (!isStudyCustodyManifest(options.manifest))
			throw new StudyError('CONFIG', 'Invalid execution manifest')
		const snapshot = decodeStudyJSON(encodeStudyJSON(options.manifest))
		if (!isStudyCustodyManifest(snapshot))
			throw new StudyError('CONFIG', 'Invalid manifest snapshot')
		this.#manifest = snapshot
		this.#directory = resolve(options.directory)
		this.#lockPath = `${this.#directory}.lock`
	}

	/**
	 * Creates the result directory and initial manifest bytes exclusively.
	 * @returns Nothing after the manifest is synchronized
	 * @throws StudyError - Thrown when creation repeats or custody bounds are exceeded
	 */
	async create(): Promise<void> {
		if (this.#closed || this.#phase !== 'new' || this.#lock !== undefined)
			throw new StudyError('CUSTODY', 'Result creation has already begun')
		if (StudyResultStore.#active.has(this.#directory))
			throw new StudyError('CUSTODY', this.#formatLockMessage())
		const lock = { token: Symbol('study-result-lock'), nonce: randomUUID() }
		StudyResultStore.#active.set(this.#directory, lock.token)
		this.#lock = lock
		this.#phase = 'creating'
		await this.#run(async () => {
			try {
				const bytes = encodeStudyJSON(this.#manifest)
				if (bytes.byteLength > STUDY_CUSTODY_BYTES)
					throw new StudyError('CAPACITY', 'Manifest exceeds the metadata allowance')
				this.#reserve(bytes.byteLength)
				await checkStudyDirectory(dirname(this.#directory))
				if (this.#closed) throw new StudyError('CUSTODY', 'Result store is closed')
				await this.#acquireWriterLock(lock)
				if (this.#closed) throw new StudyError('CUSTODY', 'Result store is closed')
				await mkdir(this.#directory)
				await mkdir(join(this.#directory, 'execution'))
				await mkdir(join(this.#directory, 'execution', 'trials'))
				await writeStudyBytes(join(this.#directory, 'execution', 'manifest.json'), bytes)
				if (this.#closed) throw new StudyError('CUSTODY', 'Result store is closed')
				this.#phase = 'ready'
			} catch (error) {
				await this.#releaseLockEntry(lock)
				if (this.#lock === lock) this.#lock = undefined
				this.#phase = 'failed'
				throw error
			}
		})
	}

	/**
	 * Verifies an existing unsealed execution directory, cleans incomplete trial artifacts, and retains valid completed trials for resumption.
	 * @returns Completed terminal attempts already persisted on disk in schedule order
	 * @throws StudyError - Thrown when custody is missing, sealed, mismatched, locked, or tampered
	 */
	async resume(): Promise<readonly StudyAttempt[]> {
		if (this.#closed || this.#phase !== 'new' || this.#lock !== undefined)
			throw new StudyError('CUSTODY', 'Result creation has already begun')
		if (StudyResultStore.#active.has(this.#directory))
			throw new StudyError('CUSTODY', this.#formatLockMessage())
		const lock = { token: Symbol('study-result-lock'), nonce: randomUUID() }
		StudyResultStore.#active.set(this.#directory, lock.token)
		this.#lock = lock
		this.#phase = 'creating'
		return this.#run(async () => {
			try {
				await checkStudyDirectory(this.#directory).catch((error: unknown) => {
					if (matchesSystemError(error, 'ENOENT'))
						throw new StudyError('CUSTODY', 'Execution result directory does not exist')
					throw error
				})
				await this.#acquireWriterLock(lock)
				if (this.#closed) throw new StudyError('CUSTODY', 'Result store is closed')
				const rootEntries = await readdir(this.#directory, { withFileTypes: true })
				for (const entry of rootEntries) {
					if (entry.isSymbolicLink())
						throw new StudyError('CUSTODY', 'Result contains a symbolic link')
					if (entry.name === 'seal.json')
						throw new StudyError('CUSTODY', 'Result is already sealed')
					if (
						(entry.name !== 'execution' && entry.name !== 'grades' && entry.name !== 'reports') ||
						!entry.isDirectory()
					)
						throw new StudyError('CUSTODY', 'Result contains an unknown path')
				}
				if (!rootEntries.some((entry) => entry.name === 'execution'))
					throw new StudyError('CUSTODY', 'Result is missing execution')
				const execution = join(this.#directory, 'execution')
				await checkStudyDirectory(execution)
				const executionEntries = await readdir(execution, { withFileTypes: true })
				for (const entry of executionEntries) {
					if (entry.isSymbolicLink())
						throw new StudyError('CUSTODY', 'Execution contains a symbolic link')
					if (
						entry.name === 'manifest.json'
							? !entry.isFile()
							: entry.name !== 'trials' || !entry.isDirectory()
					)
						throw new StudyError('CUSTODY', 'Execution contains an unknown path')
				}
				if (!executionEntries.some((entry) => entry.name === 'manifest.json'))
					throw new StudyError('CUSTODY', 'Execution is missing its manifest')
				const manifestBytes = await readStudyBytes(
					join(execution, 'manifest.json'),
					STUDY_CUSTODY_BYTES,
				)
				const diskManifest = decodeStudyJSON(manifestBytes)
				if (
					!isStudyCustodyManifest(diskManifest) ||
					canonicalStringify(diskManifest) !== canonicalStringify(this.#manifest)
				)
					throw new StudyError('CUSTODY', 'Execution manifest differs from resuming declaration')
				this.#reserve(manifestBytes.byteLength)
				const trialsDirectory = join(execution, 'trials')
				const scheduleById = new Map(this.#manifest.schedule.map((trial) => [trial.id, trial]))
				if (!executionEntries.some((entry) => entry.name === 'trials')) await mkdir(trialsDirectory)
				else {
					await checkStudyDirectory(trialsDirectory)
					for (const entry of await readdir(trialsDirectory, { withFileTypes: true })) {
						if (entry.isSymbolicLink())
							throw new StudyError('CUSTODY', 'Execution contains a symbolic link')
						if (!entry.isDirectory() || !scheduleById.has(entry.name))
							throw new StudyError('CUSTODY', 'Execution contains an unknown directory')
					}
				}
				const completed: StudyAttempt[] = []
				for (const trial of this.#manifest.schedule) {
					const folder = join(trialsDirectory, trial.id)
					const entries = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
						if (matchesSystemError(error, 'ENOENT')) return undefined
						throw error
					})
					if (entries === undefined) continue
					for (const entry of entries) {
						if (entry.isSymbolicLink())
							throw new StudyError('CUSTODY', 'Execution contains a symbolic link')
						if (
							!entry.isFile() ||
							(entry.name !== 'attempt.json' &&
								entry.name !== STUDY_ATTEMPT_PART &&
								entry.name !== 'evidence.jsonl' &&
								!(this.#manifest.record !== undefined && entry.name === 'exchanges.jsonl'))
						)
							throw new StudyError('CUSTODY', 'Execution contains an unknown file')
					}
					const hasAttempt = entries.some((entry) => entry.name === 'attempt.json')
					const hasPart = entries.some((entry) => entry.name === STUDY_ATTEMPT_PART)
					if (!hasAttempt) {
						await rm(folder, { recursive: true, force: true })
						continue
					}
					const attemptBytes = await readStudyBytes(
						join(folder, 'attempt.json'),
						STUDY_CUSTODY_BYTES,
					)
					const record = decodeStudyJSON(attemptBytes)
					if (!isStudyCustodyAttempt(record, this.#manifest) || record.trial.id !== trial.id)
						throw new StudyError('CUSTODY', 'Invalid or foreign terminal attempt')
					const complete =
						!hasPart &&
						record.failure === undefined &&
						record.observations.every(
							(observation) =>
								observation.executed &&
								observation.failure === undefined &&
								observation.product !== undefined,
						)
					if (!complete) {
						await rm(folder, { recursive: true, force: true })
						continue
					}
					const evidenceBytes = await readStudyBytes(
						join(folder, 'evidence.jsonl'),
						this.#manifest.bounds.trial.bytes,
					).catch((error: unknown) => {
						if (matchesSystemError(error, 'ENOENT'))
							throw new StudyError('CUSTODY', 'Terminal attempt is missing its evidence file')
						throw error
					})
					validateStudyEvidenceBytes(evidenceBytes, this.#manifest, trial.id)
					const evidenceFile = Object.freeze({
						path: `trials/${trial.id}/evidence.jsonl`,
						bytes: evidenceBytes.byteLength,
						digest: hashStudyBytes(evidenceBytes),
					})
					if (this.#manifest.record !== undefined) {
						const exchangePath = join(folder, 'exchanges.jsonl')
						const exchangeBytes = await readStudyBytes(
							exchangePath,
							this.#manifest.record.bytes,
						).catch((error: unknown) => {
							if (matchesSystemError(error, 'ENOENT'))
								throw new StudyError('CUSTODY', 'Recorded trial is missing its exchange sidecar')
							throw error
						})
						const exchangeFile = Object.freeze({
							path: `trials/${trial.id}/exchanges.jsonl`,
							bytes: exchangeBytes.byteLength,
							digest: hashStudyBytes(exchangeBytes),
						})
						const rows = await readStudyTrialExchanges(
							this.#directory,
							this.#manifest,
							trial.id,
							exchangeFile,
							evidenceFile,
						)
						const declaration = rows[0]
						if (declaration?.phase !== 'declaration')
							throw new StudyError('CUSTODY', 'Recorded trial has no exchange declaration')
						this.#reserve(exchangeBytes.byteLength)
						this.#exchanges.set(
							trial.id,
							Object.freeze({ path: exchangePath, declaration: structuredClone(declaration) }),
						)
					}
					this.#reserve(evidenceBytes.byteLength + attemptBytes.byteLength)
					this.#resumed.add(trial.id)
					completed.push(record)
				}
				if (this.#closed) throw new StudyError('CUSTODY', 'Result store is closed')
				this.#phase = 'ready'
				return Object.freeze(completed)
			} catch (error) {
				await this.#releaseLockEntry(lock)
				if (this.#lock === lock) this.#lock = undefined
				this.#phase = 'failed'
				throw error
			}
		})
	}

	/** Releases the single-writer directory lock when execution pauses or exits without sealing.
	 * @returns Nothing after the directory lock is released.
	 */
	close(): Promise<void> {
		this.#closed = true
		this.#shutdown ??= this.#close()
		return this.#shutdown
	}

	async #close(): Promise<void> {
		while (this.#operations.size > 0) await Promise.allSettled([...this.#operations])
		const lock = this.#lock
		if (lock === undefined) return
		this.#lock = undefined
		await this.#releaseLockEntry(lock)
	}

	#run<T>(work: () => Promise<T>): Promise<T> {
		return this.#track(work())
	}

	#track<T>(operation: Promise<T>): Promise<T> {
		this.#operations.add(operation)
		void operation.then(
			() => this.#operations.delete(operation),
			() => this.#operations.delete(operation),
		)
		return operation
	}

	/** Reserves a trial's entire exchange allowance before any worker starts.
	 * @param trial - The exact scheduled trial whose manifest declares recording.
	 * @param declaration - The parent's single opening row, joined to the manifest's horizon and bounds.
	 * @returns Its exclusive sidecar destination, without creating the trial directory.
	 */
	async exchanges(
		trial: StudyTrial,
		declaration: StudyExchangeDeclaration,
	): Promise<StudyExchangeDestination> {
		const scheduled = this.#manifest.schedule.find((entry) => entry.id === trial.id)
		const scenario = this.#manifest.scenarios.find((entry) => entry.id === trial.scenario)
		if (
			this.#closed ||
			this.#phase !== 'ready' ||
			!isStudyCustodyTrial(trial) ||
			scheduled === undefined ||
			this.#manifest.record === undefined ||
			!isStudyExchangeDeclaration(declaration) ||
			declaration.trial !== trial.id ||
			canonicalStringify(declaration.record) !== canonicalStringify(this.#manifest.record) ||
			canonicalStringify(declaration.goals) !==
				canonicalStringify(scenario?.goals.map((goal) => goal.id)) ||
			canonicalStringify(scheduled) !== canonicalStringify(trial) ||
			this.#exchanges.has(trial.id) ||
			this.#trials.has(trial.id) ||
			this.#resumed.has(trial.id) ||
			this.#admissions.has(trial.id)
		)
			throw new StudyError('CUSTODY', 'Trial sidecar cannot be reserved')
		this.#reserve(this.#manifest.record.bytes)
		const destination = Object.freeze({
			path: join(this.#directory, 'execution', 'trials', scheduled.id, 'exchanges.jsonl'),
			declaration: structuredClone(declaration),
		})
		this.#exchanges.set(scheduled.id, destination)
		return destination
	}

	/**
	 * Creates the evidence sink for an exact scheduled trial exclusively.
	 * @param trial - The scheduled trajectory
	 * @returns The bounded append-only sink
	 * @throws StudyError - Thrown when the trial is foreign, repeated, or late
	 */
	async start(trial: StudyTrial): Promise<StudySinkInterface> {
		if (
			this.#closed ||
			this.#phase !== 'ready' ||
			!isStudyCustodyTrial(trial) ||
			this.#trials.has(trial.id) ||
			this.#resumed.has(trial.id) ||
			this.#admissions.has(trial.id)
		)
			throw new StudyError('CUSTODY', 'Trial cannot start in the current state')
		const scheduled = this.#manifest.schedule.find((entry) => entry.id === trial.id)
		const scenario = this.#manifest.scenarios.find((entry) => entry.id === trial.scenario)
		if (
			scheduled === undefined ||
			scenario === undefined ||
			(this.#manifest.record !== undefined && !this.#exchanges.has(trial.id)) ||
			canonicalStringify(scheduled) !== canonicalStringify(trial)
		)
			throw new StudyError('CUSTODY', 'Trial differs from the execution schedule')
		this.#admissions.add(scheduled.id)
		return this.#run(async () => {
			try {
				const directory = join(this.#directory, 'execution', 'trials', scheduled.id)
				await checkStudyDirectory(dirname(directory))
				await mkdir(directory)
				const file = await open(join(directory, 'evidence.jsonl'), 'wx')
				if (this.#closed) {
					await file.close().catch(() => undefined)
					throw new StudyError('CUSTODY', 'Result store is closed')
				}
				const sink = new StudyEvidenceSink({
					file,
					goals: scenario.goals.map((goal) => goal.id),
					goal: this.#manifest.bounds.goal.bytes,
					trial: this.#manifest.bounds.trial.bytes,
					budget: { reserve: (bytes) => this.#reserve(bytes) },
				})
				this.#trials.set(scheduled.id, { sink, terminal: undefined })
				return sink
			} catch (error) {
				this.#phase = 'failed'
				throw error
			} finally {
				this.#admissions.delete(scheduled.id)
			}
		})
	}

	/**
	 * Closes evidence admission, drains admitted appends, and writes a terminal record.
	 * @param attempt - The complete scheduled goal horizon
	 * @returns Nothing after the terminal record is synchronized
	 * @throws StudyError - Thrown when the terminal record is invalid, repeated, or late
	 */
	finish(attempt: StudyAttempt): Promise<void> {
		try {
			if (
				this.#closed ||
				this.#phase !== 'ready' ||
				!isStudyCustodyAttempt(attempt, this.#manifest)
			)
				throw new StudyError('CUSTODY', 'Attempt differs from the declared horizon')
			const custody = this.#trials.get(attempt.trial.id)
			if (custody === undefined || custody.terminal !== undefined)
				throw new StudyError('CUSTODY', 'Trial is unknown or already terminal')
			const bytes = encodeStudyJSON(attempt)
			if (bytes.byteLength > STUDY_CUSTODY_BYTES)
				throw new StudyError('CAPACITY', 'Attempt exceeds the metadata allowance')
			const drained = custody.sink.close()
			const terminal = this.#track(this.#finish(attempt.trial.id, bytes, drained))
			this.#trials.set(attempt.trial.id, { ...custody, terminal })
			return terminal
		} catch (error) {
			return Promise.reject(error)
		}
	}

	/**
	 * Seals exact execution inventory after every scheduled trial has terminated.
	 * @returns The immutable deterministic execution seal
	 * @throws StudyError - Thrown when custody is incomplete, invalid, or already sealed
	 */
	async seal(): Promise<StudySeal> {
		if (
			this.#closed ||
			this.#phase !== 'ready' ||
			this.#admissions.size !== 0 ||
			this.#trials.size + this.#resumed.size !== this.#manifest.schedule.length ||
			[...this.#trials.values()].some((trial) => trial.terminal === undefined)
		)
			throw new StudyError('CUSTODY', 'Execution is not terminally accounted')
		this.#phase = 'sealing'
		const seal = await this.#run(() => this.#seal())
		await this.close()
		return seal
	}

	async #seal(): Promise<StudySeal> {
		try {
			await Promise.all([...this.#trials.values()].map((trial) => trial.terminal))
			const result = await readStudyResult(this.#directory)
			if (
				result.status !== 'interrupted' ||
				result.manifest === undefined ||
				result.attempts.length !== this.#manifest.schedule.length ||
				canonicalStringify(result.manifest) !== canonicalStringify(this.#manifest)
			)
				throw new StudyError('CUSTODY', 'Execution changed before sealing')
			const files = await scanStudyExecution(join(this.#directory, 'execution'), this.#manifest)
			if (
				files.length !==
				1 + this.#manifest.schedule.length * (this.#manifest.record === undefined ? 2 : 3)
			)
				throw new StudyError('CUSTODY', 'Execution inventory is incomplete')
			for (const trial of this.#manifest.schedule) {
				const evidence = files.find((entry) => entry.path === `trials/${trial.id}/evidence.jsonl`)
				// No test drives this refusal: only a write between the inventory read above and this scan reaches it, and no real seam orders one.
				if (evidence === undefined)
					throw new StudyError('CUSTODY', 'Execution inventory is missing trial evidence')
				if (this.#manifest.record !== undefined) {
					const file = files.find((entry) => entry.path === `trials/${trial.id}/exchanges.jsonl`)
					if (file === undefined || !this.#exchanges.has(trial.id))
						throw new StudyError('CUSTODY', 'Recorded trial has no reserved complete sidecar')
					await readStudyTrialExchanges(this.#directory, this.#manifest, trial.id, file, evidence)
				} else {
					const bytes = await readStudyBytes(
						join(this.#directory, 'execution', 'trials', trial.id, 'evidence.jsonl'),
						this.#manifest.bounds.trial.bytes,
					)
					// No test drives this refusal: only a write between the scan and this read reaches it, and no real seam orders one.
					if (bytes.length !== evidence.bytes || hashStudyBytes(bytes) !== evidence.digest)
						throw new StudyError('CUSTODY', 'Evidence changed during reading')
					validateStudyEvidenceBytes(bytes, this.#manifest, trial.id)
				}
			}
			const seal: StudySeal = Object.freeze({
				result: this.#manifest.id,
				id: computeStudySealId(this.#manifest.id, files),
				files,
			})
			const bytes = encodeStudyJSON(seal)
			if (bytes.byteLength > STUDY_CUSTODY_BYTES)
				throw new StudyError('CAPACITY', 'Seal exceeds the metadata allowance')
			if (
				files.reduce((total, file) => total + file.bytes, bytes.byteLength) >
				this.#manifest.bounds.series.bytes
			)
				throw new StudyError('CAPACITY', 'Seal and execution exceed the series allowance')
			this.#reserve(bytes.byteLength)
			await writeStudyBytes(join(this.#directory, 'seal.json'), bytes)
			const verified = await readStudyResult(this.#directory)
			if (verified.status !== 'sealed' || verified.seal.id !== seal.id)
				throw new StudyError('CUSTODY', 'Execution changed while sealing')
			this.#phase = 'sealed'
			return seal
		} catch (error) {
			this.#phase = 'failed'
			throw error
		}
	}

	static #isLiveProcess(pid: number): boolean {
		try {
			process.kill(pid, 0)
			return true
		} catch (error: unknown) {
			return !matchesSystemError(error, 'ESRCH')
		}
	}

	#formatLockMessage(pid?: number): string {
		const holder =
			pid === undefined
				? 'an active writer'
				: pid === process.pid
					? `another active writer in this process (PID ${String(pid)})`
					: `active writer PID ${String(pid)}`
		return `Execution directory is locked at ${this.#lockPath} by ${holder}; wait for the active run to finish or pause, or delete ${this.#lockPath} only after confirming no writer process is alive`
	}

	#formatInvalidLockMessage(): string {
		return `Execution directory holds an invalid writer lock at ${this.#lockPath}; inspect and remove ${this.#lockPath} only after confirming no writer process is alive`
	}

	async #openWriterLock(lock: { readonly token: symbol; readonly nonce: string }): Promise<void> {
		const flags =
			constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)
		const handle = await open(this.#lockPath, flags)
		try {
			await handle.writeFile(encodeStudyJSON({ pid: process.pid, nonce: lock.nonce }))
			await handle.sync()
		} catch (error) {
			await handle.close().catch(() => undefined)
			await rm(this.#lockPath, { force: true }).catch(() => undefined)
			throw error
		}
		await handle.close()
	}

	async #acquireWriterLock(lock: {
		readonly token: symbol
		readonly nonce: string
	}): Promise<void> {
		await this.#openWriterLock(lock).catch(async (error: unknown) => {
			if (!matchesSystemError(error, 'EEXIST')) throw error
			const existing = await lstat(this.#lockPath).catch(() => undefined)
			if (existing === undefined || existing.isSymbolicLink() || !existing.isFile())
				throw new StudyError('CUSTODY', this.#formatInvalidLockMessage())
			const record: unknown = await readStudyBytes(this.#lockPath, STUDY_WRITER_LOCK_BYTES)
				.then((bytes) => decodeStudyJSON(bytes))
				.catch(() => undefined)
			if (
				!isRecord(record) ||
				!isNumber(record.pid) ||
				!Number.isSafeInteger(record.pid) ||
				record.pid <= 0 ||
				(record.nonce !== undefined && !isString(record.nonce))
			)
				throw new StudyError('CUSTODY', this.#formatInvalidLockMessage())
			if (record.pid === process.pid || StudyResultStore.#isLiveProcess(record.pid))
				throw new StudyError('CUSTODY', this.#formatLockMessage(record.pid))
			const reclaimPath = `${this.#lockPath}.reclaim-${lock.nonce}`
			await rename(this.#lockPath, reclaimPath).catch((renameError: unknown) => {
				if (matchesSystemError(renameError, 'ENOENT'))
					throw new StudyError('CUSTODY', this.#formatLockMessage())
				throw renameError
			})
			const reclaimed: unknown = await readStudyBytes(reclaimPath, STUDY_WRITER_LOCK_BYTES)
				.then((bytes) => decodeStudyJSON(bytes))
				.catch(() => undefined)
			if (
				!isRecord(reclaimed) ||
				reclaimed.pid !== record.pid ||
				reclaimed.nonce !== record.nonce
			) {
				const restored = await restoreStudyWriterLock(reclaimPath, this.#lockPath)
				throw new StudyError(
					'CUSTODY',
					restored
						? this.#formatLockMessage()
						: `${this.#formatLockMessage()} (displaced lock retained at ${reclaimPath})`,
				)
			}
			await rm(reclaimPath, { force: true })
			await this.#openWriterLock(lock).catch((retryError: unknown) => {
				if (matchesSystemError(retryError, 'EEXIST'))
					throw new StudyError('CUSTODY', this.#formatLockMessage())
				throw retryError
			})
		})
	}

	async #releaseLockEntry(lock: { readonly token: symbol; readonly nonce: string }): Promise<void> {
		if (StudyResultStore.#active.get(this.#directory) === lock.token)
			StudyResultStore.#active.delete(this.#directory)
		const existing = await lstat(this.#lockPath).catch(() => undefined)
		if (existing === undefined || existing.isSymbolicLink() || !existing.isFile()) return
		const record: unknown = await readStudyBytes(this.#lockPath, STUDY_WRITER_LOCK_BYTES)
			.then((bytes) => decodeStudyJSON(bytes))
			.catch(() => undefined)
		if (isRecord(record) && record.nonce === lock.nonce)
			await rm(this.#lockPath, { force: true }).catch(() => undefined)
	}

	#reserve(bytes: number): void {
		if (this.#bytes + bytes > this.#manifest.bounds.series.bytes)
			throw new StudyError('CAPACITY', 'Execution bytes exceed the series allowance')
		this.#bytes += bytes
	}

	async #finish(trial: string, bytes: Uint8Array, drained: Promise<void>): Promise<void> {
		try {
			await drained
			this.#reserve(bytes.byteLength)
			const folder = join(this.#directory, 'execution', 'trials', trial)
			await publishStudyBytes(join(folder, 'attempt.json'), bytes, join(folder, STUDY_ATTEMPT_PART))
		} catch (error) {
			this.#phase = 'failed'
			throw error
		}
	}
}
