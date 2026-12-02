import { parseJSON } from '@orkestrel/contract'
import { expect, it } from 'vitest'
import { encodeStudyJSON } from '../../../../src/server/helpers.js'
import { parseStudyCustodyRow } from '../../../../src/server/stores/parsers.js'
import { isStudyCustodyEvidence } from '../../../../src/server/stores/validators.js'

// The cost of reading canonical checkpoint-sized evidence lines through the row parser against
// parsing each line and walking its value with the full JSON guard. A canonical line equals the JSON
// text of its row, so the parser skips the walk that the guard pays for every nested member. Run it
// with `npm run test:bench`.

it('reads canonical evidence lines faster than the parse and full guard', async ({ bench }) => {
	const lines = Array.from({ length: 64 }, (_, goal) =>
		new TextDecoder()
			.decode(
				encodeStudyJSON({
					event: 'checkpoint',
					goal: 'write',
					value: {
						goal,
						steps: Array.from({ length: 256 }, (__, step) => ({
							step,
							text: 'remember the recorded fact '.repeat(4),
						})),
					},
				}),
			)
			.slice(0, -1),
	)
	const outcome = await bench.compare(
		bench('parse and guard', () => {
			for (const line of lines) expect(isStudyCustodyEvidence(parseJSON(line))).toBe(true)
		}),
		bench('row parser', () => {
			for (const line of lines) expect(parseStudyCustodyRow(line)).toBeDefined()
		}),
		{ time: 3000, warmupTime: 500 },
	)
	expect(outcome.get('parse and guard')).toBeSlowerThan(outcome.get('row parser'), { delta: 0.25 })
}, 600_000)
