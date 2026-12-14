import type { StudySetEntry } from './types.js'
import { holds, isRecord, isString, isUint8Array } from '@orkestrel/contract'
import { matchesStudyKeys } from '@src/core'

/**
 * Checks whether a value carries a valid portable path and text or binary bytes for {@link computeStudySetDigest}.
 * @param value - The candidate set entry.
 * @returns True if `path` is a portable relative path without control characters or traversal and `bytes` is well-formed text or `Uint8Array`; false otherwise.
 * @example
 * ```ts
 * import { isStudySetEntry } from '@orkestrel/study/server'
 *
 * isStudySetEntry({ path: 'a.json', bytes: '{}\n' }) // true
 * ```
 */
export function isStudySetEntry(value: unknown): value is StudySetEntry {
	return holds(() => {
		if (!isRecord(value) || !matchesStudyKeys(value, ['path', 'bytes'])) return false
		const { path, bytes } = value
		if (
			!isString(path) ||
			path.length === 0 ||
			!path.isWellFormed() ||
			![...path].every((char) => {
				const code = char.charCodeAt(0)
				return code > 0x1f && code !== 0x7f
			}) ||
			path.includes('\\') ||
			path.startsWith('/') ||
			/^[A-Za-z]:/.test(path) ||
			!path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
		)
			return false
		return (
			(isUint8Array(bytes) && ArrayBuffer.isView(bytes)) ||
			(isString(bytes) && bytes.isWellFormed())
		)
	})
}
