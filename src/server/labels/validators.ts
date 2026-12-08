import type { JSONValue } from '@orkestrel/contract'
import { holds, isArray, isJSONValue, isRecord, isString } from '@orkestrel/contract'
import { matchesStudyKeys } from '@src/core'

/**
 * Checks whether a value holds a retained semantic packet's disclosure and entries.
 * @param value - The candidate packet
 * @returns True if the packet has exact declared keys, optional string disclosure, and valid entries; false otherwise
 * @example
 * ```ts
 * isStudyLabelPacket({ entries: [] }) // true
 * ```
 */
export function isStudyLabelPacket(value: unknown): value is {
	readonly disclosure?: string
	readonly entries: ReadonlyArray<{
		readonly trial: string
		readonly criterion: string
		readonly input: JSONValue
		readonly product?: JSONValue
		readonly assertion: JSONValue
	}>
} {
	return holds(
		() =>
			isRecord(value) &&
			matchesStudyKeys(value, ['entries'], ['disclosure']) &&
			(!Object.hasOwn(value, 'disclosure') || isString(value.disclosure)) &&
			isArray(value.entries) &&
			value.entries.every(
				(entry) =>
					isRecord(entry) &&
					matchesStudyKeys(entry, ['trial', 'criterion', 'input', 'assertion'], ['product']) &&
					isString(entry.trial) &&
					isString(entry.criterion) &&
					isJSONValue(entry.input) &&
					isJSONValue(entry.assertion) &&
					(!Object.hasOwn(entry, 'product') || isJSONValue(entry.product)),
			),
	)
}

/**
 * Checks whether a value holds a retained legend's result, optional rubric, and links.
 * @param value - The candidate legend, the content of a packet's `<packet>.mapping.json`
 * @returns True if the legend has exact declared keys, string result, optional string rubric, and valid links; false otherwise
 * @example
 * ```ts
 * isStudyLabelLegend({ result: 'seal', entries: [] }) // true
 * ```
 */
export function isStudyLabelLegend(value: unknown): value is {
	readonly result: string
	readonly rubric?: string
	readonly entries: ReadonlyArray<{
		readonly trial: string
		readonly criterion: string
		readonly source: {
			readonly trial: string
			readonly criterion: string
		}
	}>
} {
	return holds(
		() =>
			isRecord(value) &&
			matchesStudyKeys(value, ['result', 'entries'], ['rubric']) &&
			isString(value.result) &&
			(!Object.hasOwn(value, 'rubric') || isString(value.rubric)) &&
			isArray(value.entries) &&
			value.entries.every(
				(entry) =>
					isRecord(entry) &&
					matchesStudyKeys(entry, ['trial', 'criterion', 'source']) &&
					isString(entry.trial) &&
					isString(entry.criterion) &&
					isRecord(entry.source) &&
					matchesStudyKeys(entry.source, ['trial', 'criterion']) &&
					isString(entry.source.trial) &&
					isString(entry.source.criterion),
			),
	)
}
