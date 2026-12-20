import { createStudyScratch } from '../../../setupServer.js'
import { isRunning } from '@orkestrel/test/server'
import { requireValue } from '@orkestrel/test'
import { parseJSON } from '@orkestrel/contract'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { waitForCondition, waitForDelay } from '@orkestrel/test'
import {
	buildStudyCLI,
	buildStudyRecordedSessionOptions,
	createStudyConsumer,
	createStudyWorker,
	readStudySelectionOpens,
	retainStudyExchangeFixture,
	writeStudyGatedWorkerConsumer,
	writeStudySelectionConsumer,
	STUDY_WORKER_IDENTITIES,
} from '../../../setupServer.js'
import {
	buildStudyExchangeDeclaration,
	computeStudyProfileDigest,
	valueToWire,
} from '../../../../src/server/processes/helpers.js'
import { StudyArtifactLoader } from '../../../../src/server/processes/StudyArtifactLoader.js'
import { StudyProcessDriver } from '../../../../src/server/processes/StudyProcessDriver.js'
import { resolveStudyProfile } from '../../../../src/server/commands/helpers.js'
import { parseStudyProfile } from '../../../../src/core/parsers.js'
import { readStudyExchanges, readStudyResult } from '../../../../src/server/stores/helpers.js'
import { hashStudyBytes } from '../../../../src/server/helpers.js'

describe('StudyWorker', () => {
	// F2
	it('refuses a profile-mismatched declaration through its own parent channel before creating a sink', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const entry = await buildStudyCLI(scratch)
			const options = buildStudyRecordedSessionOptions(scratch, entry, new AbortController().signal)
			const destination = requireValue(options.exchanges?.[options.trial.id])
			const worker = createStudyWorker(entry)
			try {
				await expect(
					worker.channel.request(
						'open',
						valueToWire({
							...options,
							signal: undefined,
							exchanges: {
								[options.trial.id]: {
									...destination,
									declaration: { ...destination.declaration, configuration: 'd'.repeat(64) },
								},
							},
						}),
					),
				).rejects.toMatchObject({
					code: 'FAULT',
					message: 'Recording declaration differs from the executing profile or trial',
				})
				expect(scratch.has('exchanges.jsonl')).toBe(false)
			} finally {
				await worker.close()
			}
			expect(isRunning(requireValue(worker.child.pid))).toBe(false)
		} finally {
			scratch.destroy()
		}
	}, 60000)

	// F2
	it('rechecks replay runtime and continuation content through its own parent channel', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const entry = await buildStudyCLI(scratch)
			const retained = await retainStudyExchangeFixture(
				join(scratch.path, 'ancestor'),
				'complete',
				true,
				true,
				true,
			)
			await retained.store.seal()
			const result = await readStudyResult(retained.directory)
			if (result.status !== 'sealed') throw new Error('Missing sealed worker ancestor')
			const trial = requireValue(result.manifest.schedule[0])
			const history = await readStudyExchanges(result, trial.id)
			const options = buildStudyRecordedSessionOptions(scratch, entry, new AbortController().signal)
			const profile = {
				...options.profile,
				settings: { metadata: { ...history.declaration.metadata } },
			}
			const prefix = history.exchanges.findIndex(({ attempt }) => attempt.stage === 'postflight')
			expect(prefix).toBeGreaterThan(0)
			const scenario = requireValue(
				result.manifest.scenarios.find((candidate) => candidate.id === trial.scenario),
			)
			const ancestor = {
				result: result.manifest.id,
				seal: result.seal.id,
				identity: result.manifest.identity,
				file: history.file,
				prefix,
			}
			for (const member of STUDY_WORKER_IDENTITIES) {
				const continuation = member === 'content'
				const declaration = buildStudyExchangeDeclaration(
					profile,
					trial,
					{
						...scenario,
						goals: continuation
							? [...scenario.goals, { id: 'later', input: 'continue' }]
							: scenario.goals,
					},
					false,
					{ ...ancestor, prefix: continuation ? prefix : history.completion.count },
				)
				const worker = createStudyWorker(entry)
				try {
					await expect(
						worker.channel.request(
							'open',
							valueToWire({
								...options,
								signal: undefined,
								trial,
								profile,
								identity: {
									...result.manifest.identity,
									[member]: hashStudyBytes(result.manifest.identity[member] + ':changed'),
								},
								exchanges: {
									[trial.id]: { path: join(scratch.path, 'exchanges.jsonl'), declaration },
								},
								replay: {
									result: retained.directory,
									prefix: { [trial.id]: declaration.ancestor?.prefix },
									offline: !continuation,
								},
							}),
						),
					).rejects.toMatchObject({
						code: 'FAULT',
						message: continuation
							? 'Worker continuation identity or boundary changed'
							: 'Worker replay runtime differs from its ancestor',
					})
					expect(scratch.has('exchanges.jsonl')).toBe(false)
				} finally {
					await worker.close()
				}
				expect(isRunning(requireValue(worker.child.pid))).toBe(false)
			}
		} finally {
			scratch.destroy()
		}
	}, 60000)

	it('refuses a keyed declaration that binds another source, before opening its sidecar', async () => {
		const scratch = createStudyConsumer()
		try {
			const entry = await buildStudyCLI(scratch)
			const retained = await retainStudyExchangeFixture(
				join(scratch.path, 'ancestor'),
				'complete',
				true,
				true,
				true,
			)
			await retained.store.seal()
			const result = await readStudyResult(retained.directory)
			if (result.status !== 'sealed') throw new Error('Missing sealed keyed source')
			const trial = requireValue(result.manifest.schedule[0])
			const history = await readStudyExchanges(result, trial.id)
			const options = buildStudyRecordedSessionOptions(scratch, entry, new AbortController().signal)
			const profile = {
				...options.profile,
				settings: { metadata: { ...history.declaration.metadata } },
			}
			const scenario = requireValue(
				result.manifest.scenarios.find((candidate) => candidate.id === trial.scenario),
			)
			const keyed = { result: retained.directory, roles: ['judge'], offline: false } as const
			const source = {
				result: result.manifest.id,
				seal: 'e'.repeat(64),
				identity: result.manifest.identity,
				roles: keyed.roles,
				offline: keyed.offline,
			}
			const declaration = buildStudyExchangeDeclaration(
				profile,
				trial,
				scenario,
				false,
				undefined,
				source,
			)
			const worker = createStudyWorker(entry)
			try {
				await expect(
					worker.channel.request(
						'open',
						valueToWire({
							...options,
							signal: undefined,
							trial,
							profile,
							identity: result.manifest.identity,
							exchanges: {
								[trial.id]: { path: join(scratch.path, 'exchanges.jsonl'), declaration },
							},
							keyed,
						}),
					),
				).rejects.toMatchObject({
					code: 'FAULT',
					message: 'Worker keyed source differs from its declaration',
				})
				expect(scratch.has('exchanges.jsonl')).toBe(false)
			} finally {
				await worker.close()
			}
		} finally {
			scratch.destroy()
		}
	}, 60000)

	it.each(['prefix', 'keyed'])(
		'rechecks a %s replay source that changed after its parent read it, before opening its sidecar',
		async (mode) => {
			const scratch = createStudyConsumer()
			try {
				const entry = await buildStudyCLI(scratch)
				const retained = await retainStudyExchangeFixture(
					join(scratch.path, 'ancestor'),
					'complete',
					true,
					true,
					true,
				)
				await retained.store.seal()
				const result = await readStudyResult(retained.directory)
				if (result.status !== 'sealed') throw new Error('Missing sealed replay source')
				const trial = requireValue(result.manifest.schedule[0])
				const history = await readStudyExchanges(result, trial.id)
				const options = buildStudyRecordedSessionOptions(
					scratch,
					entry,
					new AbortController().signal,
				)
				const profile = {
					...options.profile,
					settings: { metadata: { ...history.declaration.metadata } },
				}
				const scenario = requireValue(
					result.manifest.scenarios.find((candidate) => candidate.id === trial.scenario),
				)
				const keyed = { result: retained.directory, roles: ['judge'], offline: false } as const
				const declaration =
					mode === 'prefix'
						? buildStudyExchangeDeclaration(profile, trial, scenario, false, {
								result: result.manifest.id,
								seal: result.seal.id,
								identity: result.manifest.identity,
								file: history.file,
								prefix: history.completion.count,
							})
						: buildStudyExchangeDeclaration(profile, trial, scenario, false, undefined, {
								result: result.manifest.id,
								seal: result.seal.id,
								identity: result.manifest.identity,
								roles: keyed.roles,
								offline: keyed.offline,
							})
				appendFileSync(
					join(retained.directory, 'execution', 'trials', trial.id, 'attempt.json'),
					' ',
				)
				const worker = createStudyWorker(entry)
				try {
					await expect(
						worker.channel.request(
							'open',
							valueToWire({
								...options,
								signal: undefined,
								trial,
								profile,
								identity: result.manifest.identity,
								exchanges: {
									[trial.id]: { path: join(scratch.path, 'exchanges.jsonl'), declaration },
								},
								...(mode === 'prefix'
									? {
											replay: {
												result: retained.directory,
												prefix: { [trial.id]: history.completion.count },
												offline: true,
											},
										}
									: { keyed }),
							}),
						),
					).rejects.toMatchObject({
						code: 'FAULT',
						message: 'Execution seal does not match the complete byte inventory',
					})
					expect(scratch.has('exchanges.jsonl')).toBe(false)
				} finally {
					await worker.close()
				}
				expect(isRunning(requireValue(worker.child.pid))).toBe(false)
			} finally {
				scratch.destroy()
			}
		},
		60000,
	)

	it('hands a transported seed to the consumer driver opening and opens fresh without one', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small']),
		)
		try {
			const entry = await buildStudyCLI(scratch)
			const signal = new AbortController().signal
			const declared = parseJSON(requireValue(scratch.read('studies/segments/profiles/local.json')))
			const source = parseStudyProfile(declared)
			const profile = resolveStudyProfile(scratch.path, source)
			const adapter = join(scratch.path, 'studies', 'segments', 'index.ts')
			const loader = new StudyArtifactLoader({ root: scratch.path, entry, profile, adapter })
			const selected = await loader.inspect()
			const driver = new StudyProcessDriver({
				root: scratch.path,
				entry,
				profile,
				adapter,
				driver: 'segments',
				directory: scratch.ensure('trials'),
				identity: {
					...selected,
					fixtures: 'c'.repeat(64),
					profile: computeStudyProfileDigest(source),
				},
			})
			const trial = { id: 'r1-s1-a1', scenario: 'first', arm: 'small', repetition: 0 }
			const seeded = await driver.open(trial, signal, { trial: 'r1-s1-a1', goal: 'g2' })
			await seeded.close()
			const fresh = await driver.open(trial, signal)
			await fresh.close()
			expect(readStudySelectionOpens(scratch)).toEqual([
				{ trial: 'r1-s1-a1', seed: { trial: 'r1-s1-a1', goal: 'g2' } },
				{ trial: 'r1-s1-a1', seed: null },
			])
		} finally {
			scratch.destroy()
		}
	}, 120000)

	it('closes a late driver session when close arrives during open', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small']),
		)
		try {
			const gate = writeStudyGatedWorkerConsumer(scratch, 'open-gate')
			const entry = await buildStudyCLI(scratch)
			const declared = parseJSON(requireValue(scratch.read('studies/segments/profiles/local.json')))
			const source = parseStudyProfile(declared)
			const profile = resolveStudyProfile(scratch.path, source)
			const adapter = join(scratch.path, 'studies', 'segments', 'index.ts')
			const loader = new StudyArtifactLoader({ root: scratch.path, entry, profile, adapter })
			const selected = await loader.inspect()
			const worker = createStudyWorker(entry, process.execArgv)
			const trial = { id: 'r1-s1-a1', scenario: 'first', arm: 'small', repetition: 0 }
			const payload = valueToWire({
				entry,
				root: scratch.path,
				directory: scratch.ensure('trials'),
				adapter,
				driver: 'segments',
				profile,
				identity: {
					...selected,
					fixtures: 'c'.repeat(64),
					profile: computeStudyProfileDigest(source),
				},
				trial,
			})
			try {
				const opening = worker.channel.request('open', payload)
				const settledOpen = Promise.allSettled([opening])
				await Promise.race([
					waitForCondition('worker entered driver.open', () => existsSync(gate.entered), {
						budget: 10000,
						interval: 20,
					}),
					opening.then(
						() => {
							throw new Error('Worker open completed before entering gate')
						},
						(error: unknown) => {
							throw error
						},
					),
				])
				const closing = worker.channel.request('close', true)
				writeFileSync(gate.release, '1')
				await Promise.allSettled([closing, settledOpen])
				const openCount = existsSync(gate.closes)
					? readFileSync(gate.closes, 'utf8').trim().split('\n').filter(Boolean).length
					: 0
				expect(openCount).toBe(1)
			} finally {
				writeFileSync(gate.release, '1')
				await worker.close()
			}
			const finalCount = existsSync(gate.closes)
				? readFileSync(gate.closes, 'utf8').trim().split('\n').filter(Boolean).length
				: 0
			expect(finalCount).toBe(1)
		} finally {
			scratch.destroy()
		}
	}, 120000)

	it('closes a driver session once when disconnect races an active close', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small']),
		)
		try {
			const gate = writeStudyGatedWorkerConsumer(scratch, 'close-gate')
			const entry = await buildStudyCLI(scratch)
			const declared = parseJSON(requireValue(scratch.read('studies/segments/profiles/local.json')))
			const source = parseStudyProfile(declared)
			const profile = resolveStudyProfile(scratch.path, source)
			const adapter = join(scratch.path, 'studies', 'segments', 'index.ts')
			const loader = new StudyArtifactLoader({ root: scratch.path, entry, profile, adapter })
			const selected = await loader.inspect()
			const worker = createStudyWorker(entry, process.execArgv)
			const trial = { id: 'r1-s1-a1', scenario: 'first', arm: 'small', repetition: 0 }
			const payload = valueToWire({
				entry,
				root: scratch.path,
				directory: scratch.ensure('trials'),
				adapter,
				driver: 'segments',
				profile,
				identity: {
					...selected,
					fixtures: 'c'.repeat(64),
					profile: computeStudyProfileDigest(source),
				},
				trial,
			})
			try {
				await worker.channel.request('open', payload)
				const closing = worker.channel.request('close', true)
				await waitForCondition('worker entered session.close', () => existsSync(gate.entered), {
					budget: 10000,
					interval: 20,
				})
				worker.child.disconnect()
				writeFileSync(gate.release, '1')
				await Promise.allSettled([closing])
				await waitForCondition(
					'disconnected worker exits',
					() => worker.child.exitCode !== null || worker.child.signalCode !== null,
					{ budget: 5000, interval: 20 },
				)
			} finally {
				writeFileSync(gate.release, '1')
				await worker.close()
			}
			const count = existsSync(gate.closes)
				? readFileSync(gate.closes, 'utf8').trim().split('\n').filter(Boolean).length
				: 0
			expect(count).toBe(1)
		} finally {
			scratch.destroy()
		}
	}, 120000)

	it('waits for an active open to close its late session when disconnect arrives during open', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small']),
		)
		try {
			const gate = writeStudyGatedWorkerConsumer(scratch, 'open-gate')
			const entry = await buildStudyCLI(scratch)
			const declared = parseJSON(requireValue(scratch.read('studies/segments/profiles/local.json')))
			const source = parseStudyProfile(declared)
			const profile = resolveStudyProfile(scratch.path, source)
			const adapter = join(scratch.path, 'studies', 'segments', 'index.ts')
			const loader = new StudyArtifactLoader({ root: scratch.path, entry, profile, adapter })
			const selected = await loader.inspect()
			const worker = createStudyWorker(entry, process.execArgv)
			const trial = { id: 'r1-s1-a1', scenario: 'first', arm: 'small', repetition: 0 }
			const payload = valueToWire({
				entry,
				root: scratch.path,
				directory: scratch.ensure('trials'),
				adapter,
				driver: 'segments',
				profile,
				identity: {
					...selected,
					fixtures: 'c'.repeat(64),
					profile: computeStudyProfileDigest(source),
				},
				trial,
			})
			try {
				const opening = worker.channel.request('open', payload)
				const settledOpen = Promise.allSettled([opening])
				await Promise.race([
					waitForCondition('worker entered driver.open', () => existsSync(gate.entered), {
						budget: 10000,
						interval: 20,
					}),
					opening.then(
						() => {
							throw new Error('Worker open completed before entering gate')
						},
						(error: unknown) => {
							throw error
						},
					),
				])
				worker.child.disconnect()
				// Bounded absence window confirming the worker stays alive while driver.open() is still gated.
				await waitForDelay(150)
				expect(worker.child.exitCode).toBeNull()
				expect(worker.child.signalCode).toBeNull()
				writeFileSync(gate.release, '1')
				await settledOpen
				await waitForCondition(
					'disconnected worker exits after open cleanup',
					() => worker.child.exitCode !== null || worker.child.signalCode !== null,
					{ budget: 5000, interval: 20 },
				)
			} finally {
				writeFileSync(gate.release, '1')
				await worker.close()
			}
			const count = existsSync(gate.closes)
				? readFileSync(gate.closes, 'utf8').trim().split('\n').filter(Boolean).length
				: 0
			expect(count).toBe(1)
		} finally {
			scratch.destroy()
		}
	}, 120000)
})
