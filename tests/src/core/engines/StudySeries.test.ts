import type {
	StudyFailure,
	StudyProduct,
	StudySeriesEvent,
	StudySessionInterface,
	StudyTrial,
	StudyWager,
} from '../../../../src/core/types.js'
import type { JSONValue } from '@orkestrel/contract'
import { createRecorder, requireValue, waitForCondition, waitForDelay } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { STUDY_WAGER_START } from '../../../../src/core/constants.js'
import { buildStudySchedule } from '../../../../src/core/helpers.js'
import { StudySeries } from '../../../../src/core/engines/index.js'
import { StudyError } from '../../../../src/core/errors.js'
import {
	buildCompactCustodyManifest,
	buildCustodyManifest,
	buildStudyCapacityManifest,
	buildStudyRepetitionManifest,
	createStudyDriverFixture,
	createStudyHistoryDriver,
	createStudyStoreFixture,
} from '../../../setupStudy.js'

describe('StudySeries', () => {
	it('executes the ordered horizon once and refuses repeated execution before any boundary call', async () => {
		const manifest = buildCompactCustodyManifest()
		const driver = createStudyDriverFixture()
		const custody = createStudyStoreFixture()
		const series = new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		})
		const attempts = await series.execute()
		expect(attempts.map((attempt) => attempt.trial.id)).toEqual(
			manifest.schedule.map((trial) => trial.id),
		)
		expect(attempts.every((attempt) => attempt.failure === undefined)).toBe(true)
		expect(
			attempts.map((attempt) => [
				attempt.executed,
				attempt.observations.map((observation) => observation.executed),
			]),
		).toEqual([
			[true, [true, true]],
			[true, [true, true]],
		])
		expect(
			attempts.map((attempt) => attempt.observations.map((observation) => observation.goal)),
		).toEqual([
			['write', 'read'],
			['write', 'read'],
		])
		expect(
			attempts.flatMap((attempt) => attempt.observations.map((entry) => entry.product)),
		).toEqual([
			{ value: 'write', partial: false },
			{ value: 'read', partial: false },
			{ value: 'write', partial: false },
			{ value: 'read', partial: false },
		])
		const ids = manifest.schedule.map((trial) => [trial.id])
		expect(driver.opened.calls.map(([trial]) => [trial.id])).toEqual(ids)
		expect(custody.started.calls.map(([trial]) => [trial.id])).toEqual(ids)
		expect(custody.attempts.calls.map(([attempt]) => [attempt.trial.id])).toEqual(ids)
		expect(driver.closed.calls).toEqual(ids)
		expect(driver.executed.calls).toEqual([['write'], ['read'], ['write'], ['read']])
		await expect(series.execute()).rejects.toMatchObject({ code: 'CONFIG' })
		expect(driver.opened.count).toBe(2)
		expect(driver.executed.count).toBe(4)
		expect(driver.closed.count).toBe(2)
		expect(custody.started.count).toBe(2)
		expect(custody.attempts.count).toBe(2)
	})

	it('opens each scheduled repetition on fresh session state that only its own goals carry forward', async () => {
		const manifest = buildStudyRepetitionManifest()
		const attempts = await new StudySeries({
			manifest,
			driver: createStudyHistoryDriver(),
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
		}).execute()
		expect(attempts.map((attempt) => attempt.trial.repetition)).toEqual([0, 1])
		expect(
			attempts.map((attempt) => attempt.observations.map((observation) => observation.product)),
		).toEqual([
			[
				{ value: 'write', partial: false },
				{ value: 'write,read', partial: false },
			],
			[
				{ value: 'write', partial: false },
				{ value: 'write,read', partial: false },
			],
		])
	})

	it("reads capacity on a later repetition's record when that repetition's admission is refused", async () => {
		const repetitions = buildStudyRepetitionManifest()
		const bounds = repetitions.bounds
		const manifest = {
			...repetitions,
			bounds: {
				request: { ...bounds.request, tokens: 10 },
				goal: { ...bounds.goal, tokens: 20 },
				trial: { ...bounds.trial, tokens: 20 },
				series: { ...bounds.series, tokens: 25 },
			},
		}
		const driver = createStudyDriverFixture({
			execute: async (goal, context): Promise<StudyProduct> => {
				const ticket = await context.meter.admit({ role: 'tool', tokens: 10, bytes: 10 })
				ticket.finish({ role: 'tool', calls: 1, tokens: 10, bytes: 10, duration: 0 })
				return { value: goal.id, partial: false }
			},
		})
		const [first, second, ...rest] = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
		}).execute()
		expect(rest).toEqual([])
		expect(first?.failure).toBeUndefined()
		expect(first?.observations.map((observation) => observation.failure)).toEqual([
			undefined,
			undefined,
		])
		const stop = { layer: 'scope', id: 'Series tokens', max: 25, consumed: 30 }
		expect(second?.executed).toBe(true)
		expect(second?.failure).toMatchObject({ cause: 'capacity', role: 'tool', stop })
		expect(second?.observations[0]).toMatchObject({
			executed: true,
			product: undefined,
			failure: { cause: 'capacity', role: 'tool', stop },
		})
		expect(second?.observations[1]).toMatchObject({
			executed: false,
			failure: { cause: 'capacity', message: expect.stringMatching(/^Goal unexecuted/) },
		})
		expect(driver.executed.calls).toEqual([['write'], ['read'], ['write']])
	})

	it('propagates an attached content failure through the horizon without retry and keeps settled usage', async () => {
		const manifest = buildCompactCustodyManifest()
		const refused: StudyFailure = {
			cause: 'content',
			message: 'Judge content was unusable',
			role: 'judge',
			stop: undefined,
		}
		const driver = createStudyDriverFixture({
			execute: async (_goal, context): Promise<StudyProduct> => {
				const ticket = await context.meter.admit({ role: 'judge', tokens: 10, bytes: 10 })
				ticket.finish({ role: 'judge', calls: 1, tokens: 7, bytes: 9, duration: 1 })
				throw new StudyError('FAULT', refused.message, refused)
			},
		})
		const custody = createStudyStoreFixture()
		const attempts = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		expect(attempts.map((attempt) => attempt.trial.id)).toEqual(
			manifest.schedule.map((trial) => trial.id),
		)
		const [first, second] = attempts
		expect(first?.executed).toBe(true)
		expect(first?.failure).toEqual(refused)
		expect(
			first?.observations.map((observation) => [observation.goal, observation.executed]),
		).toEqual([
			['write', true],
			['read', false],
		])
		expect(first?.observations[0]?.failure).toEqual(refused)
		expect(first?.observations[0]?.product).toBeUndefined()
		expect(first?.observations[0]?.usage).toMatchObject([
			{ role: 'judge', calls: 1, tokens: 7, bytes: 9 },
		])
		expect(first?.observations[1]?.failure).toEqual({
			...refused,
			message: `Goal unexecuted: ${refused.message}`,
		})
		expect(first?.observations[1]?.usage).toEqual([])
		expect(second?.executed).toBe(false)
		expect(second?.failure).toEqual(refused)
		expect(second?.observations.map((observation) => observation.executed)).toEqual([false, false])
		expect(
			second?.observations.every(
				(observation) =>
					observation.product === undefined &&
					observation.failure?.cause === 'content' &&
					observation.failure.role === 'judge' &&
					observation.failure.message === `Goal unexecuted: ${refused.message}`,
			),
		).toBe(true)
		expect(driver.opened.count).toBe(1)
		expect(driver.executed.calls).toEqual([['write']])
		expect(custody.attempts.count).toBe(2)
	})

	it('preserves the declared horizon with interrupted attribution when the parent aborts during execution', async () => {
		const manifest = buildCompactCustodyManifest()
		const parent = new AbortController()
		const gate = Promise.withResolvers<void>()
		const driver = createStudyDriverFixture({
			execute: async (): Promise<StudyProduct> => {
				parent.abort()
				await gate.promise
				return { value: 'late', partial: false }
			},
		})
		const custody = createStudyStoreFixture()
		const task = new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: parent.signal,
		}).execute()
		try {
			const attempts = await task
			expect(attempts.map((attempt) => attempt.trial.id)).toEqual(
				manifest.schedule.map((trial) => trial.id),
			)
			expect(attempts.map((attempt) => attempt.failure?.cause)).toEqual([
				'interrupted',
				'interrupted',
			])
			const [first, second] = attempts
			expect(first?.observations.map((observation) => observation.goal)).toEqual(['write', 'read'])
			expect(first?.observations[0]?.product).toBeUndefined()
			expect(first?.observations[0]?.failure?.cause).toBe('interrupted')
			expect(first?.observations[1]?.product).toBeUndefined()
			expect(first?.observations[1]?.failure?.message).toMatch(/^Goal unexecuted/)
			expect(first?.executed).toBe(true)
			expect(first?.observations.map((observation) => observation.executed)).toEqual([true, false])
			expect(second?.executed).toBe(false)
			expect(second?.observations.map((observation) => observation.goal)).toEqual(['write', 'read'])
			expect(
				second?.observations.every(
					(observation) =>
						observation.product === undefined &&
						observation.failure?.cause === 'interrupted' &&
						observation.failure.message.startsWith('Goal unexecuted'),
				),
			).toBe(true)
			expect(driver.executed.calls).toEqual([['write']])
			expect(driver.opened.count).toBe(1)
			expect(driver.closed.calls).toEqual([[manifest.schedule[0]?.id]])
			expect(custody.attempts.count).toBe(2)
		} finally {
			gate.resolve()
			await Promise.allSettled([task])
		}
	})

	it('closes a session that opens after the parent aborted exactly once', async () => {
		const manifest = buildCompactCustodyManifest()
		const parent = new AbortController()
		const gate = Promise.withResolvers<void>()
		const driver = createStudyDriverFixture({ delay: gate.promise })
		const custody = createStudyStoreFixture()
		const task = new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: parent.signal,
		}).execute()
		try {
			await waitForCondition('driver open called', () => driver.opened.count === 1)
			parent.abort()
			gate.resolve()
			const attempts = await task
			expect(attempts).toHaveLength(2)
			expect(attempts.map((attempt) => attempt.failure?.cause)).toEqual([
				'interrupted',
				'interrupted',
			])
			expect(
				attempts.every((attempt) =>
					attempt.observations.every(
						(observation) =>
							observation.product === undefined &&
							observation.failure?.message.startsWith('Goal unexecuted') === true,
					),
				),
			).toBe(true)
			expect(driver.executed.count).toBe(0)
			expect(attempts.map((attempt) => attempt.executed)).toEqual([true, false])
			expect(
				attempts.every((attempt) =>
					attempt.observations.every((observation) => observation.executed === false),
				),
			).toBe(true)
			expect(driver.opened.count).toBe(1)
			expect(driver.closed.calls).toEqual([[manifest.schedule[0]?.id]])
		} finally {
			gate.resolve()
			parent.abort()
			await Promise.allSettled([task])
		}
	})

	it('reports capacity and omits the product when one goal exceeds the goal output limit', async () => {
		const manifest = buildStudyCapacityManifest({
			request: 16,
			goal: 64,
			trial: 4096,
			series: 65536,
		})
		const driver = createStudyDriverFixture({
			execute: async (goal): Promise<StudyProduct> => ({
				value: goal.id === 'write' ? 'ok' : 'x'.repeat(100),
				partial: false,
			}),
		})
		const custody = createStudyStoreFixture()
		const attempts = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		const first = attempts[0]
		expect(first?.observations[0]?.product).toEqual({ value: 'ok', partial: false })
		expect(first?.failure?.stop).toEqual({
			layer: 'scope',
			id: 'Goal bytes',
			max: 64,
			consumed: 102,
		})
		expect(first?.observations[1]?.product).toBeUndefined()
		expect(first?.observations[1]?.failure?.cause).toBe('capacity')
		expect(first?.failure?.cause).toBe('capacity')
		expect(attempts).toHaveLength(2)
		expect(attempts[1]?.observations.every((entry) => entry.product === undefined)).toBe(true)
		expect(driver.executed.calls).toEqual([['write'], ['read']])
	})

	it('reports capacity and omits the product when cumulative goals exceed the trial output limit', async () => {
		const manifest = buildStudyCapacityManifest({
			request: 16,
			goal: 100,
			trial: 150,
			series: 65536,
		})
		const driver = createStudyDriverFixture({
			execute: async (): Promise<StudyProduct> => ({ value: 'a'.repeat(80), partial: false }),
		})
		const custody = createStudyStoreFixture()
		const attempts = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		const first = attempts[0]
		expect(first?.observations[0]?.product).toEqual({ value: 'a'.repeat(80), partial: false })
		expect(first?.failure?.stop).toEqual({
			layer: 'scope',
			id: 'Trial output',
			max: 150,
			consumed: 164,
		})
		expect(first?.observations[1]?.product).toBeUndefined()
		expect(first?.observations[1]?.failure?.cause).toBe('capacity')
		expect(first?.failure?.cause).toBe('capacity')
		expect(driver.executed.calls).toEqual([['write'], ['read']])
	})

	it('reports capacity and omits the product when cumulative trials exceed the series output limit', async () => {
		const manifest = buildStudyCapacityManifest({
			request: 16,
			goal: 100,
			trial: 200,
			series: 200,
		})
		const driver = createStudyDriverFixture({
			execute: async (): Promise<StudyProduct> => ({ value: 'a'.repeat(80), partial: false }),
		})
		const custody = createStudyStoreFixture()
		const attempts = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		const [first, second] = attempts
		expect(first?.failure).toBeUndefined()
		expect(first?.observations.map((observation) => observation.product)).toEqual([
			{ value: 'a'.repeat(80), partial: false },
			{ value: 'a'.repeat(80), partial: false },
		])
		expect(second?.observations[0]?.product).toBeUndefined()
		expect(second?.observations[0]?.failure?.cause).toBe('capacity')
		expect(second?.failure?.cause).toBe('capacity')
		expect(second?.failure?.stop).toEqual({
			layer: 'scope',
			id: 'Series output',
			max: 200,
			consumed: 246,
		})
		expect(second?.observations[1]?.failure?.stop).toEqual(second?.failure?.stop)
		expect(second?.observations[1]?.product).toBeUndefined()
		expect(second?.observations[1]?.failure?.message).toMatch(/^Goal unexecuted/)
		expect(driver.executed.calls).toEqual([['write'], ['read'], ['write']])
	})

	it('records execution that returns a product without any metered request as executed with empty usage', async () => {
		const manifest = buildCompactCustodyManifest()
		const driver = createStudyDriverFixture()
		const custody = createStudyStoreFixture()
		const attempts = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		const observations = attempts.flatMap((attempt) => attempt.observations)
		expect(observations).toHaveLength(4)
		for (const observation of observations) {
			expect(observation.executed).toBe(true)
			expect(observation.usage).toEqual([])
			expect(observation.product).toEqual({ value: observation.goal, partial: false })
			expect(observation.failure).toBeUndefined()
		}
	})

	it('separates an attempted goal fault from the unexecuted remainder and from the later trial that inherits it', async () => {
		const manifest = buildCompactCustodyManifest()
		const driver = createStudyDriverFixture({
			execute: async (): Promise<StudyProduct> => {
				throw new Error('Driver fault')
			},
		})
		const custody = createStudyStoreFixture()
		const [first, second, ...rest] = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		expect(rest).toEqual([])
		expect(first?.executed).toBe(true)
		expect(first?.failure).toEqual({
			cause: 'infrastructure',
			message: 'Driver fault',
			role: undefined,
		})
		expect(first?.observations.map((observation) => observation.executed)).toEqual([true, false])
		expect(first?.observations[0]).toMatchObject({
			product: undefined,
			failure: { cause: 'infrastructure', message: 'Driver fault' },
		})
		expect(first?.observations[1]).toMatchObject({
			product: undefined,
			usage: [],
			duration: 0,
			failure: { cause: 'infrastructure', message: 'Goal unexecuted: Driver fault' },
		})
		expect(second?.executed).toBe(false)
		expect(second?.observations.map((observation) => observation.executed)).toEqual([false, false])
		expect(driver.executed.calls).toEqual([['write']])
		expect(driver.opened.count).toBe(1)
	})

	it('records an open fault as an executed trial with no executed goal and cascades the later trial', async () => {
		const manifest = buildCompactCustodyManifest()
		const driver = createStudyDriverFixture({ refuse: new Error('Open refused') })
		const custody = createStudyStoreFixture()
		const attempts = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		const [first, second] = attempts
		expect(attempts).toHaveLength(2)
		expect(first?.executed).toBe(true)
		expect(first?.failure?.cause).toBe('infrastructure')
		expect(first?.observations.map((observation) => observation.executed)).toEqual([false, false])
		expect(second?.executed).toBe(false)
		expect(second?.observations.map((observation) => observation.executed)).toEqual([false, false])
		expect(driver.opened.count).toBe(1)
		expect(driver.executed.count).toBe(0)
		expect(driver.closed.count).toBe(0)
		expect(custody.started.count).toBe(2)
		expect(custody.attempts.count).toBe(2)
	})

	it('keeps the product of a goal that finishes after its deadline and leaves the rest unexecuted', async () => {
		const baseline = buildStudyCapacityManifest({
			request: 16,
			goal: 64,
			trial: 4096,
			series: 65536,
		})
		const manifest = {
			...baseline,
			bounds: {
				...baseline.bounds,
				request: { ...baseline.bounds.request, duration: 25 },
				goal: { ...baseline.bounds.goal, duration: 50 },
			},
		}
		const waits = createRecorder<[number]>()
		// The synchronous wait outlasts the goal duration before any timer can fire.
		const driver = createStudyDriverFixture({
			execute: async (): Promise<StudyProduct> => {
				const started = performance.now()
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
				waits.handler(performance.now() - started)
				return { value: 'ok', partial: false }
			},
		})
		const custody = createStudyStoreFixture()
		const [first, second] = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		expect(waits.calls.map(([wait]) => wait >= manifest.bounds.goal.duration)).toEqual([true])
		expect(first?.executed).toBe(true)
		expect(first?.failure?.cause).toBe('deadline')
		expect(first?.observations.map((observation) => observation.executed)).toEqual([true, false])
		expect(first?.observations[0]?.product).toEqual({ value: 'ok', partial: false })
		expect(first?.observations[0]?.failure?.cause).toBe('deadline')
		expect(second?.executed).toBe(false)
		expect(second?.observations.map((observation) => observation.executed)).toEqual([false, false])
		expect(driver.executed.calls).toEqual([['write']])
	})

	it('hands the seed to each trial opening, undefined without one, and checks the selected schedule', async () => {
		const manifest = buildCompactCustodyManifest()
		const trial = requireValue(manifest.schedule[1])
		const selection = { trial: trial.id, goals: undefined, seed: undefined }
		const selected = { ...manifest, schedule: [trial], selection }
		const opened = createRecorder<readonly [string, JSONValue | undefined]>()
		const custody = createStudyStoreFixture()
		const seeded = await new StudySeries({
			manifest: selected,
			driver: {
				async open(entry, _signal, seed): Promise<StudySessionInterface> {
					opened.handler(entry.id, seed)
					return {
						async execute(goal): Promise<StudyProduct> {
							return { value: goal.id, partial: false }
						},
						async close(): Promise<void> {},
					}
				},
			},
			store: custody.store,
			signal: new AbortController().signal,
			seed: { trial: 'r1-s1-a1', goal: 'read' },
		}).execute()
		expect(seeded.map((attempt) => attempt.trial.id)).toEqual([trial.id])
		expect(seeded.every((attempt) => attempt.failure === undefined)).toBe(true)
		const fresh = await new StudySeries({
			manifest,
			driver: {
				async open(entry, _signal, seed): Promise<StudySessionInterface> {
					opened.handler(entry.id, seed)
					return {
						async execute(goal): Promise<StudyProduct> {
							return { value: goal.id, partial: false }
						},
						async close(): Promise<void> {},
					}
				},
			},
			store: custody.store,
			signal: new AbortController().signal,
		}).execute()
		expect(fresh).toHaveLength(2)
		expect(opened.calls).toEqual([
			[trial.id, { trial: 'r1-s1-a1', goal: 'read' }],
			['r1-s1-a1', undefined],
			[trial.id, undefined],
		])
		await expect(
			new StudySeries({
				manifest: { ...manifest, selection },
				driver: createStudyDriverFixture().driver,
				store: custody.store,
				signal: new AbortController().signal,
			}).execute(),
		).rejects.toMatchObject({ code: 'CONFIG' })
	})

	it('emits start, trial, goal, exchange, budget, and done milestones without prompt or response text and isolates observer faults', async () => {
		const manifest = buildCompactCustodyManifest()
		const events = createRecorder<readonly [StudySeriesEvent]>()
		const driver = createStudyDriverFixture({
			execute: async (goal, context): Promise<StudyProduct> => {
				const ticket = await context.meter.admit({ role: 'agent', tokens: 5, bytes: 16 })
				ticket.finish({ role: 'agent', calls: 1, tokens: 3, bytes: 12, duration: 1 })
				return { value: `SECRET_PRODUCT_${goal.id}`, partial: false }
			},
		})
		const attempts = await new StudySeries({
			manifest,
			driver: driver.driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			observer: (event) => {
				events.handler(event)
				throw new Error('observer fault ignored')
			},
		}).execute()
		expect(attempts.every((attempt) => attempt.failure === undefined)).toBe(true)
		const recorded = events.calls.map(([event]) => event)
		expect(recorded[0]).toEqual({
			event: 'start',
			study: manifest.definition.name,
			total: manifest.schedule.length,
			goals: manifest.schedule.length * 2,
		})
		expect(recorded.at(-1)).toMatchObject({
			event: 'done',
			total: manifest.schedule.length,
			completed: manifest.schedule.length,
			failed: 0,
		})
		expect(recorded.some((entry) => entry.event === 'trial' && entry.state === 'start')).toBe(true)
		expect(recorded.some((entry) => entry.event === 'trial' && entry.state === 'finish')).toBe(true)
		expect(recorded.some((entry) => entry.event === 'goal' && entry.state === 'start')).toBe(true)
		expect(recorded.some((entry) => entry.event === 'goal' && entry.state === 'finish')).toBe(true)
		expect(
			recorded.some(
				(entry) =>
					entry.event === 'exchange' &&
					entry.state === 'finish' &&
					entry.role === 'agent' &&
					entry.tokens === 3,
			),
		).toBe(true)
		expect(recorded.some((entry) => entry.event === 'budget' && entry.label === 'Goal')).toBe(true)
		expect(JSON.stringify(recorded)).not.toContain('SECRET_PRODUCT')
	})

	it('pauses cooperatively on trial-count and wall-clock budgets and resumes remaining trials without re-execution', async () => {
		const manifest = buildCompactCustodyManifest()
		const trial0 = requireValue(manifest.schedule[0])
		const trial1 = requireValue(manifest.schedule[1])
		const driver1 = createStudyDriverFixture()
		const store1 = createStudyStoreFixture()
		const series1 = new StudySeries({
			manifest,
			driver: driver1.driver,
			store: store1.store,
			signal: new AbortController().signal,
			budget: { trials: 1 },
		})
		const attempts1 = await series1.execute()
		const chunk1 = requireValue(series1.result)
		expect(chunk1.attempts).toEqual(attempts1)
		expect(chunk1.status).toBe('budget-exhausted')
		expect(chunk1.executed).toEqual([trial0])
		expect(chunk1.resumed).toEqual([])
		expect(chunk1.pending).toEqual([trial1])
		expect(chunk1.attempts.map((attempt) => attempt.trial.id)).toEqual([trial0.id])
		expect(driver1.opened.calls.map(([trial]) => trial.id)).toEqual([trial0.id])

		const driver2 = createStudyDriverFixture()
		const store2 = createStudyStoreFixture()
		const series2 = new StudySeries({
			manifest,
			driver: driver2.driver,
			store: store2.store,
			signal: new AbortController().signal,
			resume: chunk1.attempts,
		})
		const attempts2 = await series2.execute()
		const chunk2 = requireValue(series2.result)
		expect(chunk2.attempts).toEqual(attempts2)
		expect(chunk2.status).toBe('completed')
		expect(chunk2.resumed).toEqual([trial0])
		expect(chunk2.executed).toEqual([trial1])
		expect(chunk2.pending).toEqual([])
		expect(chunk2.attempts.map((attempt) => attempt.trial.id)).toEqual([trial0.id, trial1.id])
		expect(driver2.opened.calls.map(([trial]) => trial.id)).toEqual([trial1.id])

		const timedOpened = createRecorder<readonly [string]>()
		const timedSeries = new StudySeries({
			manifest,
			driver: {
				async open(trial): Promise<StudySessionInterface> {
					timedOpened.handler(trial.id)
					// delay-control: exceeds the 1ms group budget duration so the first trial still executes and the second pauses
					await waitForDelay(20)
					return {
						async execute(goal): Promise<StudyProduct> {
							return { value: goal.id, partial: false }
						},
						async close(): Promise<void> {},
					}
				},
			},
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			budget: { duration: 1 },
		})
		await timedSeries.execute()
		const timedResult = requireValue(timedSeries.result)
		expect(timedResult.status).toBe('budget-exhausted')
		expect(timedResult.executed).toEqual([trial0])
		expect(timedResult.pending).toEqual([trial1])
		expect(timedOpened.calls).toEqual([[trial0.id]])

		const resumedTimedSeries = new StudySeries({
			manifest,
			driver: createStudyDriverFixture().driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			resume: timedResult.attempts,
			budget: { duration: 1 },
		})
		await resumedTimedSeries.execute()
		const resumedTimedResult = requireValue(resumedTimedSeries.result)
		expect(resumedTimedResult.status).toBe('completed')
		expect(resumedTimedResult.resumed).toEqual([trial0])
		expect(resumedTimedResult.executed).toEqual([trial1])
		expect(resumedTimedResult.pending).toEqual([])
	})

	it('preserves failure handling and complete failed horizon after operational failure even when budget or wager is set', async () => {
		const manifest = buildCompactCustodyManifest()
		const [trial0, trial1] = manifest.schedule
		if (trial0 === undefined || trial1 === undefined) throw new Error('Expected two trials')
		const failDriver = createStudyDriverFixture({
			execute: async () => {
				throw new StudyError('FAULT', 'driver crashed')
			},
		})
		const budgetStore = createStudyStoreFixture()
		const budgetSeries = new StudySeries({
			manifest,
			driver: failDriver.driver,
			store: budgetStore.store,
			signal: new AbortController().signal,
			budget: { trials: 1 },
		})
		const budgetAttempts = await budgetSeries.execute()
		const budgetResult = requireValue(budgetSeries.result)
		expect(budgetResult.status).toBe('operational-failure')
		expect(budgetResult.pending).toEqual([])
		expect(budgetAttempts).toHaveLength(2)
		expect(budgetAttempts[0]?.trial.id).toBe(trial0.id)
		expect(budgetAttempts[0]?.executed).toBe(true)
		expect(budgetAttempts[0]?.failure).toBeDefined()
		expect(budgetAttempts[1]?.trial.id).toBe(trial1.id)
		expect(budgetAttempts[1]?.executed).toBe(false)
		expect(budgetAttempts[1]?.failure).toBeDefined()

		const wagerStore = createStudyStoreFixture()
		const wagerSeries = new StudySeries({
			manifest,
			driver: createStudyDriverFixture({
				execute: async () => {
					throw new StudyError('FAULT', 'wager failure')
				},
			}).driver,
			store: wagerStore.store,
			signal: new AbortController().signal,
			wager: {
				observe: () => true,
				options: { rate: 0.1, alpha: 0.05 },
			},
		})
		const wagerAttempts = await wagerSeries.execute()
		const wagerResult = requireValue(wagerSeries.result)
		expect(wagerResult.status).toBe('operational-failure')
		expect(wagerResult.pending).toEqual([])
		expect(wagerAttempts).toHaveLength(2)
		expect(wagerAttempts[1]?.executed).toBe(false)
	})

	it('refuses duplicate, unknown, failed, or mismatched goal resumed attempts and snapshots getters before validation', async () => {
		const manifest = buildCompactCustodyManifest()
		const driver1 = createStudyDriverFixture()
		const chunk1Attempts = await new StudySeries({
			manifest,
			driver: driver1.driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			budget: { trials: 1 },
		}).execute()
		const validAttempt = requireValue(chunk1Attempts[0])
		const foreignTrial: StudyTrial = { ...validAttempt.trial, id: 'r1-s1-foreign' }
		const invalidReads = createRecorder<readonly []>()
		const flippingFailure = Object.defineProperty({ ...validAttempt }, 'failure', {
			enumerable: true,
			get: () => {
				invalidReads.handler()
				return invalidReads.calls.length === 1
					? {
							cause: 'infrastructure' as const,
							message: 'first read failed',
							role: undefined,
							stop: undefined,
						}
					: undefined
			},
		})
		const invalidResumes = [
			[validAttempt, validAttempt],
			[{ ...validAttempt, trial: foreignTrial }],
			[{ ...validAttempt, executed: false }],
			[
				{
					...validAttempt,
					failure: {
						cause: 'infrastructure' as const,
						message: 'prior fail',
						role: 'agent' as const,
						stop: undefined,
					},
				},
			],
			[flippingFailure],
			[{ ...validAttempt, observations: validAttempt.observations.slice(0, 1) }],
		]
		for (const badResume of invalidResumes) {
			const guardDriver = createStudyDriverFixture()
			await expect(
				new StudySeries({
					manifest,
					driver: guardDriver.driver,
					store: createStudyStoreFixture().store,
					signal: new AbortController().signal,
					resume: badResume,
				}).execute(),
			).rejects.toMatchObject({ code: 'CONFIG' })
			expect(guardDriver.opened.calls).toEqual([])
		}
		expect(invalidReads.calls).toHaveLength(1)

		const safeReads = createRecorder<readonly []>()
		const validThenMutating = Object.defineProperty({ ...validAttempt }, 'failure', {
			enumerable: true,
			get: () => {
				safeReads.handler()
				return safeReads.calls.length === 1
					? undefined
					: {
							cause: 'infrastructure' as const,
							message: 'late mutation',
							role: undefined,
							stop: undefined,
						}
			},
		})
		const safeSeries = new StudySeries({
			manifest,
			driver: createStudyDriverFixture().driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			resume: [validThenMutating],
		})
		const safeAttempts = await safeSeries.execute()
		expect(safeReads.calls).toHaveLength(1)
		expect(safeAttempts[0]?.failure).toBeUndefined()
	})

	it('terminates early through opt-in sequential betting e-process, isolates observe and notify faults, and enforces resume wager consistency', async () => {
		const baseline = buildCustodyManifest()
		const definition = {
			...baseline.definition,
			arms: ['small'] as const,
			scenarios: ['first'] as const,
			order: Array.from({ length: 12 }, () => ['small'] as const),
		}
		const scenarios = baseline.scenarios.filter((scenario) => scenario.id === 'first')
		const manifest = buildCustodyManifest({
			definition,
			scenarios,
			schedule: buildStudySchedule(definition, scenarios),
		})
		const updates = createRecorder<readonly [StudyWager]>()
		const driver1 = createStudyDriverFixture()
		const series1 = new StudySeries({
			manifest,
			driver: driver1.driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			wager: {
				observe: () => true,
				options: { rate: 0.1, alpha: 0.05 },
				notify: (wager) => {
					updates.handler(wager)
					throw new Error('update observer fault isolated')
				},
			},
		})
		await series1.execute()
		const result1 = requireValue(series1.result)
		expect(result1.status).toBe('early-stopped')
		expect(result1.wager?.stopped).toBe(true)
		expect(result1.wager?.wealth).toBeGreaterThanOrEqual(20)
		expect(result1.executed.length).toBeLessThan(manifest.schedule.length)
		expect(result1.pending.length).toBeGreaterThan(0)
		expect(driver1.opened.calls.length).toBe(result1.executed.length)
		expect(updates.calls.at(-1)?.[0]).toEqual(result1.wager)

		const neutralDriver = createStudyDriverFixture()
		const partialSeries = new StudySeries({
			manifest,
			driver: neutralDriver.driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			budget: { trials: 3 },
			wager: {
				observe: (_attempt, index) => (index === 1 ? undefined : true),
				options: { rate: 0.25, alpha: 0.05 },
			},
		})
		await partialSeries.execute()
		const partialResult = requireValue(partialSeries.result)
		expect(partialResult.status).toBe('budget-exhausted')
		expect(partialResult.wager?.observations).toBe(2)
		expect(partialResult.wager?.stopped).toBe(false)

		await expect(
			new StudySeries({
				manifest,
				driver: createStudyDriverFixture().driver,
				store: createStudyStoreFixture().store,
				signal: new AbortController().signal,
				resume: partialResult.attempts.slice(0, 1),
				wager: {
					observe: () => true,
					options: { rate: 0.25, alpha: 0.05 },
					initial: requireValue(partialResult.wager),
				},
			}).execute(),
		).rejects.toMatchObject({ code: 'CONFIG' })

		await expect(
			new StudySeries({
				manifest,
				driver: createStudyDriverFixture().driver,
				store: createStudyStoreFixture().store,
				signal: new AbortController().signal,
				wager: {
					observe: () => true,
					options: { rate: 0.25, alpha: 0.05 },
					initial: {
						observations: 3,
						events: 3,
						wealth: 25,
						evidence: Math.log(25),
						stopped: false,
					},
				},
			}).execute(),
		).rejects.toMatchObject({ code: 'CONFIG' })

		const resumedDriver = createStudyDriverFixture()
		const resumedSeries = new StudySeries({
			manifest,
			driver: resumedDriver.driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			resume: partialResult.attempts,
			wager: {
				observe: () => true,
				options: { rate: 0.25, alpha: 0.05 },
				initial: requireValue(partialResult.wager),
			},
		})
		await resumedSeries.execute()
		const resumedResult = requireValue(resumedSeries.result)
		expect(resumedResult.status).toBe('early-stopped')
		expect(resumedResult.wager?.stopped).toBe(true)

		const faultStore = createStudyStoreFixture()
		const faultSeries = new StudySeries({
			manifest,
			driver: createStudyDriverFixture().driver,
			store: faultStore.store,
			signal: new AbortController().signal,
			wager: {
				observe: (_attempt, index) => {
					if (index === 0) throw new Error('observe crashed')
					if (index === 1) return 2
					return true
				},
				options: { rate: 0.25, alpha: 0.05 },
			},
		})
		const faultAttempts = await faultSeries.execute()
		const faultResult = requireValue(faultSeries.result)
		expect(faultAttempts.length).toBeGreaterThanOrEqual(2)
		expect(faultAttempts.every((entry) => entry.failure === undefined)).toBe(true)
		expect(faultResult.attempts).toEqual(faultAttempts)

		const alreadyStoppedDriver = createStudyDriverFixture()
		const stoppedSeries = new StudySeries({
			manifest,
			driver: alreadyStoppedDriver.driver,
			store: createStudyStoreFixture().store,
			signal: new AbortController().signal,
			wager: {
				observe: () => false,
				initial: {
					...STUDY_WAGER_START,
					observations: 3,
					events: 3,
					wealth: 25,
					evidence: Math.log(25),
					stopped: true,
				},
			},
		})
		await stoppedSeries.execute()
		const stoppedBeforeStart = requireValue(stoppedSeries.result)
		expect(stoppedBeforeStart.status).toBe('early-stopped')
		expect(stoppedBeforeStart.executed).toEqual([])
		expect(stoppedBeforeStart.pending.length).toBe(manifest.schedule.length)
		expect(alreadyStoppedDriver.opened.calls).toEqual([])
	})
})
