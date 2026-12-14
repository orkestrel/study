import type { StudySetEntry } from './types.js'
import { matchesStudyKeys, StudyError } from '@src/core'
import {
	attempt,
	canonicalStringify,
	holds,
	isArray,
	isError,
	isRecord,
	isSafeInteger,
	parseJSON,
} from '@orkestrel/contract'
import { createHash } from 'node:crypto'
import { isAbsolute, relative, sep } from 'node:path'
import { isStudySetEntry } from './validators.js'

/** Reports whether a caught value is a Node error carrying the given system code.
 * @remarks Requires an `Error` from this realm. Structured cloning, such as a worker's `postMessage`,
 * drops a Node error's system code, so the cloned error does not match.
 * @param value - The caught value.
 * @param code - The system error code to match.
 * @returns True if the value is an Error from this realm carrying the code; false otherwise.
 * @example Match a system error
 * ```ts
 * import { matchesSystemError } from '@orkestrel/study/server'
 *
 * const error = Object.assign(new Error('Missing declaration'), { code: 'ENOENT' })
 * matchesSystemError(error, 'ENOENT') // true
 * matchesSystemError({ code: 'ENOENT' }, 'ENOENT') // false
 * ```
 */
export function matchesSystemError(value: unknown, code: string): boolean {
	return holds(() => isError(value) && 'code' in value && value.code === code)
}

/** Checks strict lexical containment under a selected directory.
 * @param root - The canonical directory.
 * @param path - The candidate absolute file.
 * @returns True if the file is below the directory; false otherwise.
 * @example
 * ```ts
 * import { join } from 'node:path'
 *
 * declare const root: string
 * containsArtifact(root, join(root, 'dist', 'index.js')) // true
 * containsArtifact(root, root) // false
 * ```
 */
export function containsArtifact(root: string, path: string): boolean {
	const location = relative(root, path)
	return (
		location !== '' &&
		location !== '..' &&
		!location.startsWith(`..${sep}`) &&
		!isAbsolute(location)
	)
}

/**
 * Computes the lowercase SHA-256 identity of exact bytes or UTF-8 text.
 * @param input - The retained bytes, or text identified by its UTF-8 bytes
 * @returns The lowercase hexadecimal digest
 * @example Identify captured bytes
 * ```ts
 * import { hashStudyBytes } from '@orkestrel/study/server'
 *
 * hashStudyBytes('retained evidence')
 * ```
 */
export function hashStudyBytes(input: string | Uint8Array): string {
	return createHash('sha256').update(input).digest('hex')
}

/**
 * Encodes deterministic JSON bytes without synthesizing execution metadata.
 * @param value - The validated record
 * @returns The exact canonical UTF-8 bytes
 * @throws StudyError - Thrown when the record cannot be serialized
 * @example Encode custody bytes
 * ```ts
 * import { encodeStudyJSON } from '@orkestrel/study/server'
 *
 * encodeStudyJSON({ id: 1 })
 * ```
 */
export function encodeStudyJSON(value: unknown): Uint8Array {
	const wire = JSON.stringify(value)
	const text = wire === undefined ? undefined : canonicalStringify(parseJSON(wire))
	if (text === undefined) throw new StudyError('EVIDENCE', 'Record cannot be encoded')
	return Buffer.from(`${text}\n`, 'utf8')
}

/**
 * Decodes strict UTF-8 custody bytes and parses their JSON text.
 * @param bytes - The exact retained bytes
 * @returns The parsed value, or undefined when the text is not JSON
 * @throws TypeError - Thrown when the bytes are not valid UTF-8
 * @example
 * ```ts
 * decodeStudyJSON(new TextEncoder().encode('{"id":1}')) // { id: 1 }
 * ```
 */
export function decodeStudyJSON(bytes: Uint8Array): unknown {
	return parseJSON(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

/**
 * Computes a deterministic order-independent SHA-256 digest over portable relative file paths and exact bytes.
 * @remarks
 * Validates and snapshots every entry once, refuses duplicate paths, empty sets, traversal segments,
 * control characters, and lone surrogates with `StudyError('CONFIG')`, then hashes
 * `${path}\n${sha256(bytes)}\n` in UTF-16 code-unit path order.
 * @param entries - Non-empty list of portable file entries.
 * @returns The lowercase hexadecimal SHA-256 set digest.
 * @throws StudyError - Thrown with `CONFIG` when entries are empty, malformed, or duplicate a path.
 * @example
 * ```ts
 * import { computeStudySetDigest } from '@orkestrel/study/server'
 *
 * computeStudySetDigest([{ path: 'a.json', bytes: '{}\n' }]).length // 64
 * ```
 */
export function computeStudySetDigest(entries: readonly StudySetEntry[]): string {
	const entryLength = attempt(() => (isArray(entries) ? entries.length : undefined))
	if (!entryLength.success || !isSafeInteger(entryLength.value) || entryLength.value <= 0) {
		throw new StudyError('CONFIG', 'Study set digest requires a non-empty entry list')
	}
	const copied = Array.from({ length: entryLength.value }, (_, index) => {
		const read = attempt(() => {
			if (!Object.hasOwn(entries, index)) return undefined
			const raw = entries[index]
			return isRecord(raw) && matchesStudyKeys(raw, ['path', 'bytes'])
				? { path: raw.path, bytes: raw.bytes }
				: undefined
		})
		const candidate = read.success ? read.value : undefined
		if (!isStudySetEntry(candidate)) {
			throw new StudyError('CONFIG', `Study set entry at index ${index} is invalid`)
		}
		return candidate
	})
	if (new Set(copied.map((entry) => entry.path)).size !== copied.length) {
		throw new StudyError('CONFIG', 'Study set entries cannot contain duplicate paths')
	}
	const payload = copied
		.toSorted((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
		.map((entry) => `${entry.path}\n${hashStudyBytes(entry.bytes)}\n`)
		.join('')
	return createHash('sha256').update(payload).digest('hex')
}
