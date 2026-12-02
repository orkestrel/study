import { createScratch } from '@orkestrel/test/server'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buildStudyRubric } from '../../../setupStudy.js'
import { buildCustodyAssessment, retainStudyWideFixture } from '../../../setupServer.js'
import { StudyAssessmentStore } from '../../../../src/server/stores/StudyAssessmentStore.js'
import { encodeStudyJSON } from '../../../../src/server/helpers.js'

// The cost of a grading write against a read of the same version, over a result whose verification
// dominates both. A read verifies the execution twice and a write verifies it twice plus publishing a
// few small files, so a write costs about one read; a third verification reads about half again
// slower. Run it with `npm run test:bench`.

it('writes a grading version at about the cost of one read', async ({ bench }) => {
	const scratch = createScratch({ prefix: 'study-assessment-bench-' })
	try {
		const result = await retainStudyWideFixture(join(scratch.path, 'result'))
		const rubric = buildStudyRubric()
		const store = new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric) })
		const assessment = buildCustodyAssessment(result, rubric)
		const id = await store.write(assessment)
		const outcome = await bench.compare(
			bench('read a version', async () => {
				await store.read(id)
			}),
			bench('write a version', async () => {
				await store.write({ ...assessment, grader: `bench-${randomUUID()}` })
			}),
			{ time: 3000, warmupTime: 500 },
		)
		expect(outcome.get('write a version')).not.toBeSlowerThan(outcome.get('read a version'), {
			delta: 0.25,
		})
	} finally {
		scratch.destroy()
	}
}, 600_000)
