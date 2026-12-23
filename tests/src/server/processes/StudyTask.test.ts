import { requireValue, waitForCondition } from '@orkestrel/test'
import { createScratch, isRunning } from '@orkestrel/test/server'
import { describe, expect, it } from 'vitest'
import { StudyDeadline } from '../../../../src/core/engines/StudyDeadline.js'
import { StudyTask } from '../../../../src/server/processes/StudyTask.js'
import {
	STUDY_TASK_INSTRUMENT,
	STUDY_TASK_INVALID_DURATIONS,
	STUDY_TASK_PID,
	STUDY_TASK_RESPONSES,
	STUDY_TASK_STOPS,
	buildStudyTaskOptions,
	buildStudyTaskRequest,
	createStudyTaskFixture,
	readStudyOrphan,
	readStudyPid,
	releaseStudyPid,
	writeStudyOrphan,
} from '../../../setupServer.js'

const request = buildStudyTaskRequest()

describe('StudyTask', () => {
	it('refuses a non-finite, non-positive or excessive deadline before spawning', () => {
		for (const duration of STUDY_TASK_INVALID_DURATIONS) {
			const scratch = createScratch()
			try {
				const fixture = createStudyTaskFixture(scratch, 'valid', duration)
				expect(() => fixture.task.execute(request, new AbortController().signal)).toThrow(
					'Adapter deadline must be finite and at most 60 seconds',
				)
				expect(scratch.has(fixture.pid)).toBe(false)
			} finally {
				scratch.destroy()
			}
		}
	})

	it('verifies the adapter response and stops the child for valid, malformed, repeated and oversized output', async () => {
		for (const { mode, expected } of STUDY_TASK_RESPONSES) {
			const scratch = createScratch()
			try {
				const fixture = createStudyTaskFixture(scratch, mode, 5000)
				const result = new StudyDeadline({
					duration: 8000,
					label: 'direct StudyTask response',
				}).wait(fixture.task.execute(request, new AbortController().signal))
				expect(await Promise.allSettled([result])).toMatchObject([
					expected === undefined
						? { status: 'fulfilled', value: { instrument: STUDY_TASK_INSTRUMENT, value: true } }
						: { status: 'rejected', reason: { code: 'FAULT', message: expected } },
				])
				await waitForCondition('StudyTask child recorded its pid', () => scratch.has(fixture.pid), {
					budget: 3000,
					interval: 10,
				})
				const recorded = requireValue(readStudyPid(scratch, fixture.pid))
				await waitForCondition('recorded StudyTask child stopped', () => !isRunning(recorded), {
					budget: 3000,
					interval: 10,
				})
			} finally {
				await releaseStudyPid(readStudyPid(scratch, STUDY_TASK_PID))
				scratch.destroy()
			}
		}
	}, 40000)

	it.each(STUDY_TASK_STOPS)(
		'enforces `%s` with child cleanup',
		async (mode) => {
			const scratch = createScratch()
			const controller = new AbortController()
			try {
				const fixture = createStudyTaskFixture(scratch, 'hold', mode === 'deadline' ? 5000 : 30000)
				const result = fixture.task.execute(request, controller.signal)
				const settled = Promise.allSettled([result])
				// The child creates the file before it writes the pid, so the wait reads the parsed pid.
				await waitForCondition(
					'StudyTask child recorded its pid',
					() => readStudyPid(scratch, fixture.pid) !== undefined,
					{ budget: 4000, interval: 10 },
				)
				const recorded = requireValue(readStudyPid(scratch, fixture.pid))
				for (const reason of mode === 'abort' ? ['caller abort'] : []) controller.abort(reason)
				const outcomes = await new StudyDeadline({
					duration: mode === 'deadline' ? 10000 : 4000,
					label: `direct StudyTask ${mode}`,
				}).wait(settled)
				expect(outcomes).toMatchObject([
					{
						status: 'rejected',
						reason:
							mode === 'deadline'
								? { code: 'FAULT', message: 'Adapter deadline exceeded' }
								: 'caller abort',
					},
				])
				await waitForCondition('recorded StudyTask child stopped', () => !isRunning(recorded), {
					budget: 3000,
					interval: 10,
				})
			} finally {
				controller.abort()
				await releaseStudyPid(readStudyPid(scratch, STUDY_TASK_PID))
				scratch.destroy()
			}
		},
		30000,
	)

	it("keeps one concurrent execution's failure from another on the same task", async () => {
		const scratch = createScratch()
		const aborted = new AbortController()
		try {
			const fixture = createStudyTaskFixture(scratch, 'valid', 5000)
			const first = fixture.task.execute(request, aborted.signal)
			const second = fixture.task.execute(request, new AbortController().signal)
			aborted.abort('caller abort')
			const outcomes = await new StudyDeadline({
				duration: 8000,
				label: 'concurrent StudyTask observation',
			}).wait(Promise.allSettled([first, second]))
			expect(outcomes).toMatchObject([
				{ status: 'rejected', reason: 'caller abort' },
				{ status: 'fulfilled', value: { instrument: STUDY_TASK_INSTRUMENT, value: true } },
			])
		} finally {
			await releaseStudyPid(readStudyPid(scratch, STUDY_TASK_PID))
			scratch.destroy()
		}
	}, 15000)

	it('rejects an exited root that leaves a detached leaf holding stdout before its deadline', async () => {
		const scratch = createScratch()
		const entry = writeStudyOrphan(scratch, 20000)
		const task = new StudyTask(buildStudyTaskOptions(entry))
		const result = task.execute(request, new AbortController().signal)
		const settled = result.then(
			() => undefined,
			() => undefined,
		)
		try {
			await expect(
				new StudyDeadline({ duration: 4000, label: 'orphaned StudyTask observation' }).wait(result),
			).rejects.toMatchObject({
				code: 'FAULT',
				message: 'Adapter exited without a complete response',
			})
			const receipt = requireValue(readStudyOrphan(scratch))
			expect(isRunning(receipt.root)).toBe(false)
			expect(isRunning(receipt.leaf)).toBe(true)
		} finally {
			await releaseStudyPid(readStudyOrphan(scratch)?.leaf)
			await settled
			scratch.destroy()
		}
	}, 20000)

	it('settles an ordinary exit without a complete response', async () => {
		const scratch = createScratch()
		const entry = scratch.write('exit.cjs', "process.on('message', () => process.exit(0))")
		const task = new StudyTask(buildStudyTaskOptions(entry))
		try {
			await expect(
				new StudyDeadline({ duration: 4000, label: 'ordinary StudyTask exit' }).wait(
					task.execute(request, new AbortController().signal),
				),
			).rejects.toMatchObject({
				code: 'FAULT',
				message: 'Adapter exited without a complete response',
			})
		} finally {
			scratch.destroy()
		}
	}, 10000)
})
