import { describe, expect, it } from 'vitest'
import { STUDY_OVERFLOW_VALUES, STUDY_NONCANONICAL_ROWS } from '../../../setupServer.js'
import { parseStudyCustodyRow } from '../../../../src/server/stores/parsers.js'

describe('parseStudyCustodyRow', () => {
	it('returns the row of a canonical line', () => {
		expect(
			parseStudyCustodyRow('{"event":"saved","goal":"write","value":{"items":[1,"x",null]}}'),
		).toEqual({
			event: 'saved',
			goal: 'write',
			value: { items: [1, 'x', null] },
		})
	})

	it.each(STUDY_OVERFLOW_VALUES)(
		'refuses a number token that parses to a non-finite value: %s',
		(value) => {
			expect(
				parseStudyCustodyRow(`{"event":"saved","goal":"write","value":${value}}`),
			).toBeUndefined()
		},
	)

	it.each(STUDY_NONCANONICAL_ROWS)(
		'accepts a line whose text differs from its JSON text: %s',
		(line) => {
			expect(parseStudyCustodyRow(line)).toMatchObject({ event: 'saved', goal: 'write' })
		},
	)

	it('accepts a value nested past the depth JSON.stringify serializes, and refuses one ending in an overflow', () => {
		const depth = 20000
		expect(
			parseStudyCustodyRow(
				`{"event":"saved","goal":"write","value":${'['.repeat(depth)}1${']'.repeat(depth)}}`,
			),
		).toBeDefined()
		expect(
			parseStudyCustodyRow(
				`{"event":"saved","goal":"write","value":${'['.repeat(depth)}1e999${']'.repeat(depth)}}`,
			),
		).toBeUndefined()
	})

	it.each([
		'',
		'{',
		'null',
		'[]',
		'{"event":"saved","goal":"write"}',
		'{"event":"saved","goal":"write","value":1,"extra":1}',
		'{"event":"","goal":"write","value":1}',
		'{"event":"saved","goal":1,"value":1}',
	])('refuses a line that is not an evidence row: %s', (line) => {
		expect(parseStudyCustodyRow(line)).toBeUndefined()
	})
})
