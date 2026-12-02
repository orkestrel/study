import { waitForCondition } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { StudyProgressPresenter } from '../../../../src/server/commands/StudyProgressPresenter.js'

describe('StudyProgressPresenter', () => {
	it('narrates discrete transitions and heartbeats in line mode without leaking prompt or response text', async () => {
		const writes: string[] = []
		const traces: string[] = []
		const presenter = new StudyProgressPresenter({
			stderr: {
				write: (text) => {
					writes.push(text)
					return true
				},
			},
			mode: 'line',
			heartbeat: 20,
			trace: (line) => traces.push(line),
		})
		try {
			presenter.series({ event: 'start', study: 'demo', total: 1, goals: 1 })
			presenter.series({
				event: 'trial',
				trial: { id: 'r1-s1-a1', scenario: 's1', arm: 'a1', repetition: 0 },
				index: 0,
				total: 1,
				state: 'start',
				duration: undefined,
				failure: undefined,
			})
			presenter.series({
				event: 'goal',
				trial: { id: 'r1-s1-a1', scenario: 's1', arm: 'a1', repetition: 0 },
				goal: 'write',
				index: 0,
				total: 1,
				state: 'start',
				duration: undefined,
				usage: undefined,
				failure: undefined,
			})
			presenter.trace({ event: 'append', goal: 'write', name: 'note' })
			await waitForCondition(
				'heartbeat line emitted',
				() => writes.some((entry) => entry.includes('[study] heartbeat')),
				{ budget: 2000 },
			)
			presenter.series({
				event: 'done',
				total: 1,
				completed: 1,
				failed: 0,
				duration: 12,
			})
		} finally {
			presenter.close()
		}
		expect(writes.every((entry) => entry.endsWith('\n') && !entry.startsWith('\r'))).toBe(true)
		expect(writes.some((entry) => entry.includes('[study] start demo'))).toBe(true)
		expect(writes.some((entry) => entry.includes('[study] r1-s1-a1 write trace=note'))).toBe(true)
		expect(writes.some((entry) => entry.includes('[study] done completed=1/1'))).toBe(true)
		expect(traces).toHaveLength(5)
		expect(traces.every((entry) => JSON.parse(entry).time !== undefined)).toBe(true)
	})

	it('writes single-line carriage-return updates in tty mode and commits a trailing newline on close', () => {
		const writes: string[] = []
		const presenter = new StudyProgressPresenter({
			stderr: {
				isTTY: true,
				columns: 80,
				write: (text) => {
					writes.push(text)
					return true
				},
			},
			mode: 'tty',
			heartbeat: 0,
		})
		presenter.series({
			event: 'exchange',
			trial: { id: 'r1-s1-a1', scenario: 's1', arm: 'a1', repetition: 0 },
			goal: 'write',
			role: 'agent',
			state: 'finish',
			tokens: 4,
			bytes: 16,
			duration: 2,
			replayed: undefined,
			failure: undefined,
		})
		presenter.trace({
			event: 'record',
			goal: 'write',
			dispatch: 1,
			estimate: 10,
			projected: 20,
		})
		expect(writes.every((entry) => entry.startsWith('\r') && !entry.endsWith('\n'))).toBe(true)
		presenter.close()
		expect(writes.at(-1)).toBe('\n')
	})
})
