import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { StudyCommand } from '../../../../src/server/commands/StudyCommand.js'
import {
	STUDY_BENCH_POPULATIONS,
	collectStudyForest,
	createStudyScratch,
	writeStudyBenchConsumer,
} from '../../../setupServer.js'

// No gate collects this file; build first, then run it through `npm run test:bench`.

it.for(STUDY_BENCH_POPULATIONS)(
	'reads the per-trial wall of a native execution at $name',
	{ timeout: 1_800_000 },
	async (population, { bench }) => {
		const root = realpathSync(resolve('.'))
		const entry = join(root, 'dist', 'bin', 'main.js')
		if (!existsSync(entry)) throw new Error('Build the package first: npm run build')
		const agent = realpathSync(join(root, 'node_modules/@orkestrel/agent/dist/src/core/index.js'))
		const scratch = createStudyScratch(resolve('tmp/units'), 'artifact-bench-')
		try {
			writeStudyBenchConsumer(scratch, population, collectStudyForest(root), agent)
			const command = new StudyCommand({ root: scratch.path, entry })
			const trials = population.arms * population.scenarios * population.repetitions
			const result = await bench(population.name, async () => {
				const value = await command.execute(
					['execute', 'census', '--out', join(scratch.path, 'tmp', 'studies', randomUUID())],
					new AbortController().signal,
				)
				expect(value).toMatchObject({ status: 'completed' })
			}).run({ iterations: 5, time: 0, warmupIterations: 1, warmupTime: 0 })
			console.log(`${population.name} per-trial p50=${String(result.latency.p50 / trials)} ms`)
			expect(result.latency.p50).toBeGreaterThan(0)
		} finally {
			scratch.destroy()
		}
	},
)
