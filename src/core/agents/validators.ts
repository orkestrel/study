import type { StudyAgentRuntime, StudyLatchInterface } from './types.js'
import type { LedgerGauge } from '@orkestrel/agent'
import { holds, isFiniteNumber, isFunction, isObject } from '@orkestrel/contract'

/**
 * Checks whether a value is a gauge with a finite positive scale and a finite nonnegative overhead.
 * @param value - The candidate gauge; additional members are admitted
 * @returns True if the gauge readings are finite and within their bounds; false otherwise
 * @example
 * ```ts
 * isStudyAgentGauge({ scale: 1, overhead: 0 }) // true
 * ```
 */
export function isStudyAgentGauge(value: unknown): value is LedgerGauge {
	return holds(() => {
		if (!isObject(value) || !('scale' in value) || !('overhead' in value)) return false
		const { scale, overhead } = value
		return isFiniteNumber(scale) && scale > 0 && isFiniteNumber(overhead) && overhead >= 0
	})
}

/**
 * Checks whether a value holds the `check` and `fail` capabilities of a failure latch.
 * @remarks
 * The guard reads only the two function members, so any implementation the interface admits
 * passes. A throwing accessor returns false.
 * @param value - The candidate latch
 * @returns True if `check` and `fail` are both functions; false otherwise
 * @example
 * ```ts
 * isStudyLatch({ check: () => undefined, fail: () => undefined }) // true
 * ```
 */
export function isStudyLatch(value: unknown): value is StudyLatchInterface {
	return holds(
		() =>
			isObject(value) &&
			'check' in value &&
			isFunction(value.check) &&
			'fail' in value &&
			isFunction(value.fail),
	)
}

/**
 * Checks whether a namespace exposes the Agent capabilities the instrumentation invokes.
 * @remarks
 * The guard reads only `estimateRequest` and `measureRequest`, so a namespace without Ledger or
 * conversation factories passes. A throwing accessor returns false.
 * @param value - The admitted namespace
 * @returns True if every required capability is a function; false otherwise
 * @example
 * ```ts
 * isStudyAgentRuntime({ estimateRequest: () => 0 }) // false
 * ```
 */
export function isStudyAgentRuntime(value: unknown): value is StudyAgentRuntime {
	return holds(
		() =>
			isObject(value) &&
			'estimateRequest' in value &&
			isFunction(value.estimateRequest) &&
			'measureRequest' in value &&
			isFunction(value.measureRequest),
	)
}
