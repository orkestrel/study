import type { StudyProduct } from '../../../../src/core/types.js'
import { createScratch } from '@orkestrel/test/server'
import { spawnSync } from 'node:child_process'
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { requireValue } from '@orkestrel/test'
import { StudySeries } from '../../../../src/core/engines/index.js'
import { encodeStudyJSON, hashStudyBytes } from '../../../../src/server/helpers.js'
import { STUDY_ATTEMPT_PART } from '../../../../src/server/stores/constants.js'
import { readStudyExchanges, readStudyResult } from '../../../../src/server/stores/helpers.js'
import { StudyEvidenceSink } from '../../../../src/server/stores/StudyEvidenceSink.js'
import { StudyResultStore } from '../../../../src/server/stores/StudyResultStore.js'
import {
	buildCompactCustodyManifest,
	buildCustodyAttempt,
	buildCustodyManifest,
	buildStudyCapacityManifest,
	buildStudyObservation,
	createStudyDriverFixture,
	STUDY_ADMISSION_CASES,
	STUDY_ADMISSION_DURATIONS,
	STUDY_CUSTODY_MUTATIONS,
	STUDY_EXCHANGE_MUTATIONS,
	STUDY_OPEN_EXCHANGE_MUTATIONS,
} from '../../../setupStudy.js'
import {
	applyStudyCustodyMutation,
	retainStudyExchangeFixture,
	retainStudyFixture,
} from '../../../setupServer.js'

describe('StudyResultStore', () => {
	// O5; contended runs read at most 3756 ms; 40000 holds 10x that.
	it.each(STUDY_OPEN_EXCHANGE_MUTATIONS)(
		'refuses sealing %s open sidecars under the manifest and evidence join',
		async (mutation) => {
			const scratch = createScratch()
			try {
				const fixture = await retainStudyExchangeFixture(
					join(scratch.path, 'open'),
					mutation,
					true,
					true,
					true,
				)
				await expect(fixture.store.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
				expect(scratch.has('open/seal.json')).toBe(false)
			} finally {
				scratch.destroy()
			}
		},
		40000,
	)
	// O5; contended runs read at most 4478 ms; 45000 holds 10x that.
	it('seals the complete independent open sidecar control', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyExchangeFixture(
				join(scratch.path, 'open'),
				'complete',
				true,
				true,
				true,
			)
			await fixture.store.seal()
			expect((await readStudyResult(fixture.directory)).status).toBe('sealed')
		} finally {
			scratch.destroy()
		}
	}, 45000)

	// Contended runs read at most 4680 ms; 50000 holds 10x that.
	it('seals only complete joined exchange sidecars and reads them under their exact seal', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyExchangeFixture(join(scratch.path, 'recorded'))
			await fixture.store.seal()
			const result = await readStudyResult(fixture.directory)
			if (result.status !== 'sealed') throw new Error('Fixture did not seal')
			const trial = result.manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing trial')
			const history = await readStudyExchanges(result, trial.id)
			expect(history.exchanges.length).toBe(7)
			expect(history.seal).toBe(result.seal.id)
			await appendFile(join(result.directory, 'execution', history.file.path), 'changed')
			await expect(readStudyExchanges(result, trial.id)).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	}, 50000)
	// Contended runs read at most 1871 ms; 20000 holds 10x that.
	it.each(STUDY_EXCHANGE_MUTATIONS)(
		'refuses sealing %s exchange history',
		async (mutation) => {
			const scratch = createScratch()
			try {
				const fixture = await retainStudyExchangeFixture(join(scratch.path, 'recorded'), mutation)
				await expect(fixture.store.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
				expect(scratch.has('recorded/seal.json')).toBe(false)
			} finally {
				scratch.destroy()
			}
		},
		20000,
	)
	it('refuses an unrecorded sidecar and a recorded trial without its sidecar, preserving unknown-file refusal', async () => {
		const scratch = createScratch()
		try {
			const unrecorded = await retainStudyExchangeFixture(
				join(scratch.path, 'unrecorded'),
				'complete',
				false,
			)
			await expect(unrecorded.store.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
			const gap = await retainStudyExchangeFixture(
				join(scratch.path, 'missing'),
				'complete',
				true,
				false,
			)
			await expect(gap.store.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
			const unknown = await retainStudyExchangeFixture(join(scratch.path, 'unknown'))
			scratch.write('unknown/execution/unexpected.json', '{}')
			await expect(unknown.store.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	})
	// Contended runs read at most 1673 ms; 20000 holds 10x that.
	it('owns an exact scheduled trial by value across its filesystem awaits', async () => {
		const scratch = createScratch()
		const sinks: StudyEvidenceSink[] = []
		try {
			const manifest = buildCompactCustodyManifest()
			const original = manifest.schedule[0]
			if (original === undefined) throw new Error('Missing fixture trial')
			const directory = join(scratch.path, 'result')
			const results = new StudyResultStore({ directory, manifest })
			await results.create()
			const copy = { ...original }
			const start = results.start(copy)
			copy.id = 'mutated'
			const first = await start
			for (const entry of first instanceof StudyEvidenceSink ? [first] : []) sinks.push(entry)
			await results.finish(buildCustodyAttempt(manifest, original))
			for (const trial of manifest.schedule.slice(1)) {
				const sink = await results.start(trial)
				for (const entry of sink instanceof StudyEvidenceSink ? [sink] : []) sinks.push(entry)
				await results.finish(buildCustodyAttempt(manifest, trial))
			}
			await results.seal()
			const snapshot = await readStudyResult(directory)
			expect(snapshot.status).toBe('sealed')
			expect(snapshot.attempts.map((attempt) => attempt.trial.id)).toEqual(
				manifest.schedule.map((trial) => trial.id),
			)
			expect(scratch.has('result/execution/trials/mutated')).toBe(false)
		} finally {
			await Promise.allSettled(sinks.map((sink) => sink.close()))
			scratch.destroy()
		}
	}, 20000)

	it('publishes a terminal attempt through its part file, leaving none behind', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing fixture trial')
			const directory = join(scratch.path, 'result')
			const results = new StudyResultStore({ directory, manifest })
			await results.create()
			await results.start(trial)
			const folder = join(directory, 'execution', 'trials', trial.id)
			await writeFile(join(folder, STUDY_ATTEMPT_PART), 'partial')
			await expect(results.finish(buildCustodyAttempt(manifest, trial))).rejects.toMatchObject({
				code: 'EEXIST',
			})
			await expect(readFile(join(folder, 'attempt.json'))).rejects.toMatchObject({ code: 'ENOENT' })
			const clean = join(scratch.path, 'clean')
			const store = new StudyResultStore({ directory: clean, manifest })
			await store.create()
			await store.start(trial)
			await store.finish(buildCustodyAttempt(manifest, trial))
			const names = readdirSync(join(clean, 'execution', 'trials', trial.id))
			expect(names).toContain('attempt.json')
			expect(names).not.toContain(STUDY_ATTEMPT_PART)
		} finally {
			scratch.destroy()
		}
	})

	// Contended runs read at most 3089 ms; 35000 holds 10x that.
	it('reserves seal artifact bytes before publishing a complete execution seal', async () => {
		const scratch = createScratch()
		try {
			const baseline = await retainStudyFixture(join(scratch.path, 'baseline'))
			const allowance = baseline.seal.files.reduce((total, file) => total + file.bytes, 32)
			const manifest = buildCustodyManifest({
				bounds: {
					...baseline.manifest.bounds,
					trial: { ...baseline.manifest.bounds.trial, bytes: 4096 },
					series: { ...baseline.manifest.bounds.series, bytes: allowance },
				},
			})
			const directory = join(scratch.path, 'result')
			const results = new StudyResultStore({ directory, manifest })
			await results.create()
			for (const trial of manifest.schedule) {
				const sink = await results.start(trial)
				await sink.append({ event: 'saved', goal: 'write', value: 'remember' })
				await results.finish(buildCustodyAttempt(manifest, trial))
			}
			await expect(results.seal()).rejects.toMatchObject({ code: 'CAPACITY' })
			expect(scratch.has('result/seal.json')).toBe(false)
			expect((await readStudyResult(directory)).status).toBe('interrupted')
			await appendFile(
				join(baseline.directory, 'seal.json'),
				' '.repeat(baseline.manifest.bounds.series.bytes),
			)
			await expect(readStudyResult(baseline.directory)).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	}, 35000)
	it('keeps construction inert and refuses existing empty or occupied directories', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCustodyManifest()
			const directory = join(scratch.path, 'result')
			const results = new StudyResultStore({ directory, manifest })
			expect(scratch.has('result')).toBe(false)
			await mkdir(directory)
			await expect(results.create()).rejects.toMatchObject({ code: 'EEXIST' })
			expect(scratch.names('result')).toEqual([])
			scratch.write('occupied/original.txt', 'keep')
			await expect(
				new StudyResultStore({ directory: join(scratch.path, 'occupied'), manifest }).create(),
			).rejects.toMatchObject({ code: 'EEXIST' })
			expect(scratch.read('occupied/original.txt')).toBe('keep')
		} finally {
			scratch.destroy()
		}
	})

	it('drains concurrent appends in admission order and refuses repeated or late terminal work', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCustodyManifest()
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing fixture trial')
			const results = new StudyResultStore({ directory: join(scratch.path, 'result'), manifest })
			await results.create()
			const sink = await results.start(trial)
			const first = sink.append({ event: 'saved', goal: 'write', value: 1 })
			const second = sink.append({ event: 'saved', goal: 'write', value: 2 })
			const terminal = results.finish(buildCustodyAttempt(manifest, trial))
			await expect(sink.append({ event: 'saved', goal: 'write', value: 3 })).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			await expect(results.finish(buildCustodyAttempt(manifest, trial))).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			await Promise.all([first, second, terminal])
			const bytes = await readFile(
				join(scratch.path, 'result', 'execution', 'trials', trial.id, 'evidence.jsonl'),
				'utf8',
			)
			expect(bytes).toBe(
				'{"event":"saved","goal":"write","value":1}\n{"event":"saved","goal":"write","value":2}\n',
			)
			await expect(results.start(trial)).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(
				results.finish({ ...buildCustodyAttempt(manifest, trial), observations: [] }),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(
				results.finish({
					...buildCustodyAttempt(manifest, trial),
					trial: { ...trial, id: 'unknown' },
				}),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(results.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	})

	// Contended runs read at most 1859 ms; 20000 holds 10x that.
	it('accounts for explicit unexecuted attempts and seals only the complete horizon', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCustodyManifest()
			const results = new StudyResultStore({ directory: join(scratch.path, 'result'), manifest })
			await results.create()
			for (const trial of manifest.schedule) {
				await results.start(trial)
				const attempt = buildCustodyAttempt(manifest, trial)
				await results.finish({
					...attempt,
					executed: false,
					failure: {
						cause: 'infrastructure',
						message: 'Unavailable',
						role: undefined,
						stop: undefined,
					},
					observations: attempt.observations.map((observation) =>
						buildStudyObservation(observation.goal, false, {
							failure: {
								cause: 'interrupted',
								message: 'Never dispatched',
								role: undefined,
								stop: undefined,
							},
						}),
					),
				})
			}
			const seal = await results.seal()
			const snapshot = await readStudyResult(join(scratch.path, 'result'))
			expect(snapshot.status).toBe('sealed')
			if (snapshot.status !== 'sealed') throw new Error('Missing seal')
			expect(snapshot.seal.id).toBe(seal.id)
			expect(
				snapshot.attempts.every((attempt) =>
					attempt.observations.every((observation) => observation.product === undefined),
				),
			).toBe(true)
			await expect(results.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(
				results.start(
					manifest.schedule[0] ?? { id: 'unknown', scenario: 'first', arm: 'small', repetition: 0 },
				),
			).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('reserves encoded series bytes before writes and preserves interrupted custody on terminal capacity failure', async () => {
		const scratch = createScratch()
		try {
			const baseline = buildCustodyManifest()
			const manifest = buildCustodyManifest({
				bounds: {
					...baseline.bounds,
					request: { ...baseline.bounds.request, bytes: 64 },
					goal: { ...baseline.bounds.goal, bytes: 64 },
					trial: { ...baseline.bounds.trial, bytes: 128 },
					series: { ...baseline.bounds.series, bytes: 2300 },
				},
			})
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing trial')
			const directory = join(scratch.path, 'result')
			const results = new StudyResultStore({ directory, manifest })
			await results.create()
			const sink = await results.start(trial)
			await expect(
				sink.append({ event: 'saved', goal: 'write', value: 'x'.repeat(100) }),
			).rejects.toMatchObject({ code: 'CAPACITY' })
			expect(
				await readFile(join(directory, 'execution', 'trials', trial.id, 'evidence.jsonl'), 'utf8'),
			).toBe('')
			await sink.append({ event: 'saved', goal: 'write', value: true })
			await expect(
				results.finish({
					...buildCustodyAttempt(manifest, trial),
					observations: buildCustodyAttempt(manifest, trial).observations.map((observation) => ({
						...observation,
						product: { value: 'x'.repeat(1000), partial: false },
					})),
				}),
			).rejects.toMatchObject({ code: 'CAPACITY' })
			expect(scratch.has(`result/execution/trials/${trial.id}/attempt.json`)).toBe(false)
			expect((await readStudyResult(directory)).status).toBe('interrupted')
			await expect(
				sink.append({ event: 'saved', goal: 'write', value: false }),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(results.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	})

	// Contended runs read at most 743 ms; 10000 holds 10x that.
	it.each(STUDY_ADMISSION_CASES)(
		'seals only admitted output after a goal deadline: $name',
		async ({ expired, oversized, cause, product }) => {
			const scratch = createScratch()
			try {
				const baseline = buildStudyCapacityManifest({
					request: 16,
					goal: 64,
					trial: 8192,
					series: 65536,
				})
				// The fast arm read at most 587 ms; its 10000 ms deadlines hold 10x, so none fires before admission.
				const fast = 10000
				const manifest = {
					...baseline,
					bounds: {
						...baseline.bounds,
						request: {
							...baseline.bounds.request,
							duration: expired ? STUDY_ADMISSION_DURATIONS.request : fast,
						},
						goal: {
							...baseline.bounds.goal,
							duration: expired ? STUDY_ADMISSION_DURATIONS.goal : fast,
						},
						trial: {
							...baseline.bounds.trial,
							duration: expired ? baseline.bounds.trial.duration : fast,
						},
					},
				}
				// The synchronous wait outlasts the goal duration before any timer can fire.
				const driver = createStudyDriverFixture({
					execute: async (): Promise<StudyProduct> => {
						if (expired)
							Atomics.wait(
								new Int32Array(new SharedArrayBuffer(4)),
								0,
								0,
								STUDY_ADMISSION_DURATIONS.wait,
							)
						return { value: oversized ? 'x'.repeat(100) : 'ok', partial: true }
					},
				})
				const directory = join(scratch.path, 'result')
				const results = new StudyResultStore({ directory, manifest })
				await results.create()
				const attempts = await new StudySeries({
					manifest,
					driver: driver.driver,
					store: results,
					signal: new AbortController().signal,
				}).execute()
				await results.seal()
				const snapshot = await readStudyResult(directory)
				expect(driver.executed.calls[0]).toEqual(['write'])
				const first = attempts[0]?.observations[0]
				if (first === undefined) throw new Error('Missing first observation')
				expect(first.failure?.cause).toBe(cause)
				expect(attempts[0]?.failure?.cause).toBe(cause)
				expect(first.product).toEqual(product)
				expect(first.executed).toBe(true)
				expect(attempts.map((attempt) => attempt.trial.id)).toEqual(
					manifest.schedule.map((trial) => trial.id),
				)
				for (const attempt of attempts) expect(attempt.observations).toHaveLength(2)
				expect(snapshot.status).toBe('sealed')
				if (snapshot.status !== 'sealed') throw new Error('Missing seal')
				expect(snapshot.attempts).toEqual(attempts)
				expect(snapshot.attempts[0]?.observations[0]?.product).toEqual(first.product)
			} finally {
				scratch.destroy()
			}
		},
		10000,
	)

	it('seals fulfilled capacity attempts when a driver product exceeds the series output limit', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildStudyCapacityManifest({
				request: 1024,
				goal: 4096,
				trial: 8192,
				series: 16384,
			})
			const directory = join(scratch.path, 'result')
			const results = new StudyResultStore({ directory, manifest })
			await results.create()
			const oversized = 'x'.repeat(manifest.bounds.series.bytes + 1)
			const driver = createStudyDriverFixture({
				execute: async (): Promise<StudyProduct> => ({ value: oversized, partial: false }),
			})
			const attempts = await new StudySeries({
				manifest,
				driver: driver.driver,
				store: results,
				signal: new AbortController().signal,
			}).execute()
			expect(attempts).toHaveLength(manifest.schedule.length)
			const first = attempts[0]
			expect(first?.failure?.cause).toBe('capacity')
			expect(first?.observations[0]?.product).toBeUndefined()
			expect(first?.observations[0]?.failure?.cause).toBe('capacity')
			expect(first?.observations[1]?.product).toBeUndefined()
			expect(first?.observations[1]?.failure?.message).toMatch(/^Goal unexecuted/)
			expect(first?.executed).toBe(true)
			expect(first?.observations.map((observation) => observation.executed)).toEqual([true, false])
			for (const attempt of attempts.slice(1)) {
				expect(
					attempt.observations.every(
						(observation) =>
							observation.product === undefined &&
							observation.failure?.message.startsWith('Goal unexecuted') === true,
					),
				).toBe(true)
				expect(attempt.executed).toBe(false)
				expect(attempt.observations.map((observation) => observation.executed)).toEqual([
					false,
					false,
				])
			}
			const seal = await results.seal()
			const snapshot = await readStudyResult(directory)
			expect(snapshot.status).toBe('sealed')
			if (snapshot.status !== 'sealed') throw new Error('Missing seal')
			expect(snapshot.seal.id).toBe(seal.id)
			expect(snapshot.attempts.map((attempt) => attempt.trial.id)).toEqual(
				manifest.schedule.map((trial) => trial.id),
			)
			expect(snapshot.attempts[0]?.observations[0]?.product).toBeUndefined()
		} finally {
			scratch.destroy()
		}
	})

	it('forwards a genuine terminal custody capacity rejection through the series and stays unsealed', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildStudyCapacityManifest({
				request: 64,
				goal: 1200,
				trial: 2300,
				series: 2300,
			})
			const directory = join(scratch.path, 'result')
			const results = new StudyResultStore({ directory, manifest })
			await results.create()
			const driver = createStudyDriverFixture({
				execute: async (): Promise<StudyProduct> => ({ value: 'x'.repeat(1100), partial: false }),
			})
			await expect(
				new StudySeries({
					manifest,
					driver: driver.driver,
					store: results,
					signal: new AbortController().signal,
				}).execute(),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing trial')
			expect(scratch.has(`result/execution/trials/${trial.id}/attempt.json`)).toBe(false)
			expect(scratch.has('result/seal.json')).toBe(false)
			expect((await readStudyResult(directory)).status).toBe('interrupted')
			await expect(results.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	})

	// Contended runs read at most 2091 ms; 25000 holds 10x that.
	it('retains explicit execution facts through a sealed round trip', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			expect(
				result.attempts.map((attempt) => [
					attempt.executed,
					attempt.observations.map((observation) => observation.executed),
				]),
			).toEqual(result.manifest.schedule.map(() => [true, [true, true]]))
			const trial = result.manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing trial')
			const text = await readFile(
				join(result.directory, 'execution', 'trials', trial.id, 'attempt.json'),
				'utf8',
			)
			expect(text.match(/"executed":true/g)).toHaveLength(3)
		} finally {
			scratch.destroy()
		}
	}, 25000)

	// Contended runs read at most 2280 ms; 25000 holds 10x that.
	it('binds the sealed inventory to the exact bytes of every execution fact and detects a changed byte', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			for (const file of result.seal.files) {
				const bytes = await readFile(join(result.directory, 'execution', ...file.path.split('/')))
				expect(hashStudyBytes(bytes)).toBe(file.digest)
			}
			const trial = result.manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing trial')
			await appendFile(join(result.directory, 'execution', 'trials', trial.id, 'attempt.json'), ' ')
			await expect(readStudyResult(result.directory)).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	}, 25000)

	it('refuses a terminal record whose goals failed or went unexecuted without a terminal failure', async () => {
		const scratch = createScratch()
		const sinks: StudyEvidenceSink[] = []
		try {
			const manifest = buildCompactCustodyManifest()
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing fixture trial')
			const results = new StudyResultStore({ directory: join(scratch.path, 'result'), manifest })
			await results.create()
			const sink = await results.start(trial)
			for (const entry of sink instanceof StudyEvidenceSink ? [sink] : []) sinks.push(entry)
			const attempt = buildCustodyAttempt(manifest, trial)
			await expect(
				results.finish({
					...attempt,
					observations: [
						buildStudyObservation('write', true),
						buildStudyObservation('read', false),
					],
				}),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(results.finish({ ...attempt, executed: false })).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			expect(scratch.has(`result/execution/trials/${trial.id}/attempt.json`)).toBe(false)
		} finally {
			await Promise.allSettled(sinks.map((sink) => sink.close()))
			scratch.destroy()
		}
	})

	// Contended runs read at most 1504 ms; 20000 holds 10x that.
	it('reads a crash before seal as interrupted even when every attempt is present', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			await rm(join(result.directory, 'seal.json'))
			const snapshot = await readStudyResult(result.directory)
			expect(snapshot.status).toBe('interrupted')
			expect(snapshot.attempts.map((attempt) => attempt.trial.id)).toEqual(
				result.manifest.schedule.map((trial) => trial.id),
			)
		} finally {
			scratch.destroy()
		}
	}, 20000)

	// Contended runs read at most 4412 ms; 45000 holds 10x that.
	it.each(STUDY_CUSTODY_MUTATIONS)(
		'rejects %s execution inventory',
		async (mutation) => {
			const scratch = createScratch()
			try {
				const result = await retainStudyFixture(join(scratch.path, 'result'))
				const trial = result.manifest.schedule[0]
				if (trial === undefined) throw new Error('Missing trial')
				await applyStudyCustodyMutation(result, trial, mutation)
				await expect(readStudyResult(result.directory)).rejects.toMatchObject({ code: 'CUSTODY' })
			} finally {
				scratch.destroy()
			}
		},
		45000,
	)

	it('rejects real directory links in custody without following their target', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(join(scratch.path, 'result'))
			scratch.write('outside/secret.txt', 'outside')
			scratch.link('result/execution/linked', join(scratch.path, 'outside'))
			await expect(readStudyResult(result.directory)).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(
				readStudyResult(join(result.directory, 'execution', 'linked')),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			expect(scratch.read('outside/secret.txt')).toBe('outside')
		} finally {
			scratch.destroy()
		}
	})

	it('resumes completed non-recorded trials, cleans incomplete trial folders, refuses duplicates, and seals cleanly', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'resumed')
			const trial0 = requireValue(manifest.schedule[0])
			const trial1 = requireValue(manifest.schedule[1])
			const store1 = new StudyResultStore({ directory, manifest })
			await store1.create()
			const sink0 = await store1.start(trial0)
			await sink0.append({ event: 'saved', goal: 'write', value: 'ok' })
			await store1.finish(buildCustodyAttempt(manifest, trial0))

			const sink1 = await store1.start(trial1)
			await sink1.append({ event: 'partial', goal: 'write', value: 'mid-crash' })
			for (const entry of sink1 instanceof StudyEvidenceSink ? [sink1] : []) await entry.close()
			await writeFile(
				join(directory, 'execution', 'trials', trial1.id, STUDY_ATTEMPT_PART),
				'{"partial":',
			)

			await expect(new StudyResultStore({ directory, manifest }).resume()).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			expect(readdirSync(join(directory, 'execution', 'trials'))).toEqual([trial0.id, trial1.id])
			await store1.close()

			const store2 = new StudyResultStore({ directory, manifest })
			const resumed = await store2.resume()
			expect(resumed.map((attempt) => attempt.trial.id)).toEqual([trial0.id])
			expect(readdirSync(join(directory, 'execution', 'trials'))).toEqual([trial0.id])
			await expect(store2.start(trial0)).rejects.toMatchObject({ code: 'CUSTODY' })

			const retrySink1 = await store2.start(trial1)
			await retrySink1.append({ event: 'saved', goal: 'write', value: 'retry' })
			await store2.finish(buildCustodyAttempt(manifest, trial1))
			await store2.seal()
			expect((await readStudyResult(directory)).status).toBe('sealed')
		} finally {
			scratch.destroy()
		}
	})

	it('refuses resume when a live process lock or symlink lock exists and reclaims stale dead-process locks', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'locked')
			const trial0 = requireValue(manifest.schedule[0])
			const trial1 = requireValue(manifest.schedule[1])
			const store1 = new StudyResultStore({ directory, manifest })
			await store1.create()
			const sink0 = await store1.start(trial0)
			await sink0.append({ event: 'saved', goal: 'write', value: 'ok' })
			await store1.finish(buildCustodyAttempt(manifest, trial0))
			const sink1 = await store1.start(trial1)
			await sink1.append({ event: 'partial', goal: 'write', value: 'in-progress' })
			for (const entry of sink1 instanceof StudyEvidenceSink ? [sink1] : []) await entry.close()
			await store1.close()

			const lockPath = `${directory}.lock`
			await writeFile(lockPath, encodeStudyJSON({ pid: process.pid }))
			await expect(new StudyResultStore({ directory, manifest }).resume()).rejects.toMatchObject({
				code: 'CUSTODY',
				message: expect.stringContaining(lockPath),
			})
			await expect(new StudyResultStore({ directory, manifest }).resume()).rejects.toMatchObject({
				code: 'CUSTODY',
				message: expect.stringContaining(String(process.pid)),
			})
			expect(readdirSync(join(directory, 'execution', 'trials'))).toEqual([trial0.id, trial1.id])
			await rm(lockPath)

			const targetDirectory = scratch.ensure('lock-target')
			scratch.link('locked.lock', targetDirectory)
			await expect(new StudyResultStore({ directory, manifest }).resume()).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			expect(readdirSync(join(directory, 'execution', 'trials'))).toEqual([trial0.id, trial1.id])
			await rm(lockPath)

			const exited = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true })
			if (!exited.pid) throw new Error('Expected exited child PID')
			await writeFile(lockPath, encodeStudyJSON({ pid: exited.pid }))
			const concurrentA = new StudyResultStore({ directory, manifest })
			const concurrentB = new StudyResultStore({ directory, manifest })
			const [outcomeA, outcomeB] = await Promise.allSettled([
				concurrentA.resume(),
				concurrentB.resume(),
			])
			expect(outcomeA.status).toBe('fulfilled')
			if (outcomeB.status !== 'rejected') throw new Error('Expected concurrent lock rejection')
			expect(outcomeB.reason).toMatchObject({
				code: 'CUSTODY',
				message: expect.stringContaining(lockPath),
			})
			await concurrentA.close()
			await concurrentB.close()

			const store2 = new StudyResultStore({ directory, manifest })
			const recovered = await store2.resume()
			expect(recovered.map((attempt) => attempt.trial.id)).toEqual([trial0.id])
			expect(readdirSync(join(directory, 'execution', 'trials'))).toEqual([trial0.id])
			expect(readdirSync(scratch.path).filter((entry) => entry.includes('.reclaim-'))).toEqual([])
			await writeFile(
				lockPath,
				encodeStudyJSON({ pid: process.pid, nonce: 'foreign-writer-nonce' }),
			)
			await store2.close()
			expect(await readFile(lockPath, 'utf8')).toContain('foreign-writer-nonce')
			await rm(lockPath)

			const store3 = new StudyResultStore({ directory, manifest })
			await store3.resume()
			const sinkRetry = await store3.start(trial1)
			await sinkRetry.append({ event: 'saved', goal: 'write', value: 'done' })
			await store3.finish(buildCustodyAttempt(manifest, trial1))
			await store3.seal()
			expect((await readStudyResult(directory)).status).toBe('sealed')
		} finally {
			scratch.destroy()
		}
	})

	it('preserves completed recorded trial sidecars across resume and rejects duplicate exchanges reservation', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyExchangeFixture(join(scratch.path, 'recorded-resume'))
			await fixture.store.close()
			const trial0 = requireValue(fixture.manifest.schedule[0])
			const store2 = new StudyResultStore({
				directory: fixture.directory,
				manifest: fixture.manifest,
			})
			const resumed = await store2.resume()
			expect(resumed.map((attempt) => attempt.trial.id)).toEqual(
				fixture.manifest.schedule.map((trial) => trial.id),
			)
			const declarationBytes = (
				await readFile(
					join(fixture.directory, 'execution', 'trials', trial0.id, 'exchanges.jsonl'),
					'utf8',
				)
			).split('\n')[0]
			await expect(
				store2.exchanges(trial0, JSON.parse(requireValue(declarationBytes))),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			await store2.seal()
			const sealed = await readStudyResult(fixture.directory)
			expect(sealed.status).toBe('sealed')
		} finally {
			scratch.destroy()
		}
	}, 45000)

	it('refuses resume on missing, sealed, mismatched-manifest, tampered-evidence, or symlinked custody directories', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const trial0 = requireValue(manifest.schedule[0])
			await expect(
				new StudyResultStore({ directory: join(scratch.path, 'missing'), manifest }).resume(),
			).rejects.toMatchObject({ code: 'CUSTODY' })

			const sealed = await retainStudyFixture(join(scratch.path, 'sealed'))
			await expect(
				new StudyResultStore({ directory: sealed.directory, manifest: sealed.manifest }).resume(),
			).rejects.toMatchObject({ code: 'CUSTODY' })

			const mismatchDirectory = join(scratch.path, 'mismatch')
			const storeMismatch = new StudyResultStore({ directory: mismatchDirectory, manifest })
			await storeMismatch.create()
			await expect(
				new StudyResultStore({
					directory: mismatchDirectory,
					manifest: { ...manifest, id: 'different-id' },
				}).resume(),
			).rejects.toMatchObject({ code: 'CUSTODY' })

			const tamperedDirectory = join(scratch.path, 'tampered')
			const storeTampered = new StudyResultStore({ directory: tamperedDirectory, manifest })
			await storeTampered.create()
			const sink0 = await storeTampered.start(trial0)
			await sink0.append({ event: 'saved', goal: 'write', value: 'ok' })
			await storeTampered.finish(buildCustodyAttempt(manifest, trial0))
			await writeFile(
				join(tamperedDirectory, 'execution', 'trials', trial0.id, 'evidence.jsonl'),
				encodeStudyJSON({ event: 'saved', goal: 'unknown-goal', value: 'tampered' }),
			)
			await expect(
				new StudyResultStore({ directory: tamperedDirectory, manifest }).resume(),
			).rejects.toMatchObject({ code: 'CUSTODY' })

			const symlinkDirectory = join(scratch.path, 'symlinked')
			const storeSymlink = new StudyResultStore({ directory: symlinkDirectory, manifest })
			await storeSymlink.create()
			scratch.write('outside/secret.txt', 'outside')
			scratch.link('symlinked/execution/trials/linked', join(scratch.path, 'outside'))
			await expect(
				new StudyResultStore({ directory: symlinkDirectory, manifest }).resume(),
			).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	})

	it('refuses ready state and subsequent writes once close interrupts create', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'close-create')
			const trial0 = requireValue(manifest.schedule[0])
			const store = new StudyResultStore({ directory, manifest })
			const creating = store.create()
			const closing = store.close()
			await Promise.allSettled([creating, closing])
			await expect(creating).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(store.start(trial0)).rejects.toMatchObject({ code: 'CUSTODY' })
			expect(readdirSync(scratch.path).includes('close-create.lock')).toBe(false)
		} finally {
			scratch.destroy()
		}
	})

	it('refuses ready state once close interrupts resume', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'close-resume')
			const trial0 = requireValue(manifest.schedule[0])
			const initial = new StudyResultStore({ directory, manifest })
			await initial.create()
			await initial.close()
			const store = new StudyResultStore({ directory, manifest })
			const resuming = store.resume()
			const closing = store.close()
			await Promise.allSettled([resuming, closing])
			await expect(resuming).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(store.start(trial0)).rejects.toMatchObject({ code: 'CUSTODY' })
			expect(readdirSync(scratch.path).includes('close-resume.lock')).toBe(false)
		} finally {
			scratch.destroy()
		}
	})

	it('refuses start, finish, and seal once close releases a ready store', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'closed-ready')
			const trial0 = requireValue(manifest.schedule[0])
			const store = new StudyResultStore({ directory, manifest })
			await store.create()
			await store.close()
			await expect(store.start(trial0)).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(store.finish(buildCustodyAttempt(manifest, trial0))).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			await expect(store.seal()).rejects.toMatchObject({ code: 'CUSTODY' })
		} finally {
			scratch.destroy()
		}
	})

	it('waits for an active seal to finish writing before close releases the lock', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'close-seal')
			const store = new StudyResultStore({ directory, manifest })
			await store.create()
			for (const trial of manifest.schedule) {
				const sink = await store.start(trial)
				await sink.append({ event: 'saved', goal: 'write', value: 'ok' })
				await store.finish(buildCustodyAttempt(manifest, trial))
			}
			const sealing = store.seal()
			const closing = store.close()
			await closing
			expect((await readStudyResult(directory)).status).toBe('sealed')
			await expect(sealing).resolves.toMatchObject({ result: manifest.id })
			expect(readdirSync(scratch.path).includes('close-seal.lock')).toBe(false)
		} finally {
			scratch.destroy()
		}
	})
})
