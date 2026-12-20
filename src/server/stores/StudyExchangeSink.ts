import type {
	StudyExchangeDeclaration,
	StudyExchangeProgress,
	StudyExchangeRow,
	StudyExchangeSinkInterface,
	StudyExchangeSinkOptions,
} from './types.js'
import type { StudyFault } from '../types.js'
import { StudyError, isStudyRecord } from '@src/core'
import { parseJSON, cloneJSONValue, canonicalStringify } from '@orkestrel/contract'
import { advanceStudyExchangeProgress, validateStudyExchangeRows } from './helpers.js'
import { isStudyExchangeRow, isStudyExchangeDeclaration } from './validators.js'

/**
 * Retains ordered exchange rows under a parent-reserved serialized byte allowance.
 * @example
 * ```ts
 * declare const options: StudyExchangeSinkOptions
 * declare const declaration: StudyExchangeDeclaration
 * const sink = new StudyExchangeSink(options)
 * await sink.append(declaration)
 * sink.next // 1
 * await sink.close()
 * ```
 */
export class StudyExchangeSink implements StudyExchangeSinkInterface {
	readonly #options: StudyExchangeSinkOptions
	readonly #writes = new Set<Promise<void>>()
	#progress: StudyExchangeProgress | undefined
	#bytes = 0
	#fault: StudyFault | undefined
	#shutdown: Promise<void> | undefined

	/** Owns the descriptor and restores a verified prefix without rewriting it.
	 * @param options - The exclusive descriptor, byte bound and optional retained rows.
	 */
	constructor(options: StudyExchangeSinkOptions) {
		if (!isStudyRecord(options.record))
			throw new StudyError('CONFIG', 'Invalid exchange byte allowance')
		this.#options = { ...options, record: { ...options.record } }
		if (options.retained !== undefined) {
			const rows = structuredClone(options.retained)
			this.#progress = validateStudyExchangeRows(rows, false)
			if (
				rows[0]?.phase !== 'declaration' ||
				canonicalStringify(rows[0].record) !== canonicalStringify(this.#options.record)
			)
				throw new StudyError('CUSTODY', 'Retained exchange bounds differ from the reservation')
			this.#bytes = rows.reduce(
				(total, row) => total + Buffer.byteLength(JSON.stringify(row) + '\n'),
				0,
			)
			if (this.#bytes > this.#options.record.bytes)
				throw new StudyError('CAPACITY', 'Retained exchange prefix exceeds its allowance')
		}
	}

	/** Holds the next contiguous one-based HTTP ordinal, including the retained prefix. */
	get next(): number {
		return (this.#progress?.attempts ?? 0) + 1
	}

	/** Holds the accepted opening declaration, including a retained prefix. */
	get declaration(): StudyExchangeDeclaration | undefined {
		const first = this.#progress?.declaration
		if (first === undefined) return undefined
		const snapshot = cloneJSONValue(first)
		if (!isStudyExchangeDeclaration(snapshot))
			throw new StudyError('CUSTODY', 'Invalid accepted declaration')
		return snapshot
	}

	/** Appends one owned row after validating order and reserving its complete serialized size.
	 * @param row - The next declaration, attempt, terminal or completion.
	 * @returns Completion after synchronized retention; callers await each append before proceeding.
	 */
	append(row: StudyExchangeRow): Promise<void> {
		if (this.#shutdown !== undefined)
			return Promise.reject(
				new StudyError('CUSTODY', 'Exchange append requires drained open admission'),
			)
		try {
			if (this.#writes.size !== 0)
				throw new StudyError('CUSTODY', 'Exchange append requires drained open admission')
			const text = JSON.stringify(row) + '\n'
			const owned = parseJSON(text)
			if (!isStudyExchangeRow(owned)) throw new StudyError('CUSTODY', 'Invalid exchange row')
			if (
				owned.phase === 'declaration' &&
				canonicalStringify(owned.record) !== canonicalStringify(this.#options.record)
			)
				throw new StudyError('CUSTODY', 'Exchange declaration differs from its reserved bounds')
			if (this.#fault !== undefined && owned.phase !== 'failure') throw this.#fault.error
			const progress =
				this.#progress === undefined
					? validateStudyExchangeRows([owned], false)
					: advanceStudyExchangeProgress(this.#progress, owned)
			const bytes = Buffer.from(text)
			const reservation =
				owned.phase === 'attempt'
					? Buffer.byteLength(
							JSON.stringify({
								...owned,
								phase: 'failure',
								reason: 'Exchange failed',
								body: undefined,
								digest: undefined,
								size: undefined,
							}) + '\n',
						) + 1024
					: 0
			if (this.#bytes + bytes.length + reservation > this.#options.record.bytes)
				throw new StudyError('CAPACITY', 'Serialized exchange bytes exceed the trial allowance')
			this.#progress = progress
			this.#bytes += bytes.length
			const write = this.#write(bytes)
			this.#writes.add(write)
			void write.then(
				() => this.#writes.delete(write),
				() => this.#writes.delete(write),
			)
			return write
		} catch (error) {
			this.#fault ??= { error }
			return Promise.reject(error)
		}
	}

	/** Closes admission, drains accepted writes and synchronizes the owned descriptor.
	 * @returns Completion after descriptor release, with a retained refusal propagated.
	 */
	close(): Promise<void> {
		this.#shutdown ??= Promise.allSettled([...this.#writes])
			.then(async () => {
				await this.#options.file.sync()
				if (this.#fault !== undefined) throw this.#fault.error
			})
			.finally(async () => {
				await this.#options.file.close()
			})
		return this.#shutdown
	}

	async #write(bytes: Uint8Array): Promise<void> {
		try {
			await this.#options.file.writeFile(bytes)
			await this.#options.file.sync()
		} catch (error) {
			this.#fault ??= { error }
			throw error
		}
	}
}
