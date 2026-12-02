import type { StudyAgentResponse, StudyAgentTraceMilestone } from './types.js'
import { isStudyName, matchesStudyKeys } from '@src/core'
import {
	holds,
	isArray,
	isBoolean,
	isFiniteNumber,
	isJSONValue,
	isNumber,
	isRecord,
	isString,
} from '@orkestrel/contract'
import { isToolCall } from '@orkestrel/tool'

/**
 * Checks whether a scripted response has JSON calls and workload controls.
 * @remarks
 * The guard accepts exact own data keys: `content` and `calls` are required; `consume`, `abort`,
 * `tokens`, `bytes` and `truncated` are optional. Each call must satisfy the Tool package's call
 * guard and carry JSON arguments. The guard sets no size limit on content, calls or `consume`; a
 * consumer composes its own workload bounds. A throwing accessor returns false.
 * @param value - The candidate response
 * @returns True if every declared response member is valid; false otherwise
 * @example
 * ```ts
 * isStudyAgentResponse({ content: 'done', calls: [] }) // true
 * ```
 */
export function isStudyAgentResponse(value: unknown): value is StudyAgentResponse {
	return holds(
		() =>
			isRecord(value) &&
			matchesStudyKeys(
				value,
				['content', 'calls'],
				['consume', 'abort', 'tokens', 'bytes', 'truncated'],
			) &&
			isString(value.content) &&
			isArray(value.calls) &&
			value.calls.every(isToolCall) &&
			isJSONValue(value.calls) &&
			(value.consume === undefined || (isString(value.consume) && value.consume.length > 0)) &&
			(value.abort === undefined || isBoolean(value.abort)) &&
			(value.truncated === undefined || isBoolean(value.truncated)) &&
			['tokens', 'bytes'].every(
				(key) =>
					value[key] === undefined ||
					(isNumber(value[key]) && Number.isSafeInteger(value[key]) && value[key] >= 0),
			),
	)
}

/**
 * Checks whether a value is a bounded trace milestone carrying no prompt or response text.
 * @param value - The candidate milestone.
 * @returns True if the value is a valid record or append milestone; false otherwise.
 * @example
 * ```ts
 * isStudyTraceMilestone({ event: 'append', goal: 'write', name: 'note' }) // true
 * ```
 */
export function isStudyTraceMilestone(value: unknown): value is StudyAgentTraceMilestone {
	return holds(() => {
		if (!isRecord(value)) return false
		if (value.goal !== undefined && !isStudyName(value.goal)) return false
		if (value.event === 'record') {
			return (
				matchesStudyKeys(value, ['event', 'dispatch', 'estimate'], ['goal', 'projected']) &&
				isNumber(value.dispatch) &&
				Number.isSafeInteger(value.dispatch) &&
				value.dispatch > 0 &&
				isFiniteNumber(value.estimate) &&
				value.estimate >= 0 &&
				(value.projected === undefined || isFiniteNumber(value.projected))
			)
		}
		if (value.event === 'append') {
			return matchesStudyKeys(value, ['event', 'name'], ['goal']) && isStudyName(value.name)
		}
		return false
	})
}
