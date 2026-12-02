import type { StudyEvidence } from '@src/core'
import { isStudyName, matchesStudyKeys } from '@src/core'
import { holds, isJSONValue, isRecord, parseJSONAs } from '@orkestrel/contract'

/**
 * Parses one custody evidence line into exact JSON evidence with a declared event and goal name.
 * @remarks
 * A line that equals the JSON text of the row it parses to holds no number token that parses to a
 * non-finite value, so its value is JSON without a walk; any other line is accepted only when
 * `isJSONValue` accepts its value.
 * @param line - One evidence line without its line ending
 * @returns The evidence row, or undefined when the line is not valid evidence
 * @example
 * ```ts
 * parseStudyCustodyRow('{"event":"saved","goal":"write","value":true}') // { event: 'saved', goal: 'write', value: true }
 * parseStudyCustodyRow('{"event":"saved","goal":"write","value":1e999}') // undefined
 * ```
 */
export function parseStudyCustodyRow(line: string): StudyEvidence | undefined {
	return parseJSONAs(
		line,
		(row): row is StudyEvidence =>
			isRecord(row) &&
			matchesStudyKeys(row, ['event', 'goal', 'value']) &&
			isStudyName(row.event) &&
			isStudyName(row.goal) &&
			(holds(() => JSON.stringify(row) === line) || isJSONValue(row.value)),
	)
}
