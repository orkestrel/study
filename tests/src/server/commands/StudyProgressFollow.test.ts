import { waitForCondition } from '@orkestrel/test'
import { createScratch } from '@orkestrel/test/server'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { StudyProgressFollow } from '../../../../src/server/commands/StudyProgressFollow.js'
import { StudyResultStore } from '../../../../src/server/stores/StudyResultStore.js'
import { buildCompactCustodyManifest, buildCustodyAttempt } from '../../../setupStudy.js'

describe('StudyProgressFollow', () => {
	it('refuses a second execute() call with CONFIG', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'sealed')
			const store = new StudyResultStore({ directory, manifest })
			await store.create()
			for (const trial of manifest.schedule) {
				await store.start(trial)
				await store.finish(buildCustodyAttempt(manifest, trial))
			}
			await store.seal()

			const writes: string[] = []
			const follower = new StudyProgressFollow({
				directory,
				manifest,
				from: undefined,
				format: 'text',
				stdout: {
					write: (text) => {
						writes.push(text)
						return true
					},
				},
				signal: new AbortController().signal,
				interval: 25,
			})
			await expect(follower.execute()).resolves.toBeUndefined()
			await expect(follower.execute()).rejects.toMatchObject({
				code: 'CONFIG',
				message: 'Progress follow can execute only once',
			})
			expect(writes.join('')).toContain(`[progress] ${manifest.id} sealed`)
		} finally {
			scratch.destroy()
		}
	})

	it('filters evidence with --from and emits text advances until seal arrives', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'text-follow')
			const store = new StudyResultStore({ directory, manifest })
			await store.create()
			const trial = manifest.schedule[0]
			const second = manifest.schedule[1]
			if (trial === undefined || second === undefined) throw new Error('Expected two trials')
			const sink = await store.start(trial)
			await sink.append({ event: 'skip', goal: 'write', value: 'before' })
			await sink.append({ event: 'keep', goal: 'read', value: 'after' })

			const writes: string[] = []
			const follower = new StudyProgressFollow({
				directory,
				manifest,
				from: 'read',
				format: 'text',
				stdout: {
					write: (text) => {
						writes.push(text)
						return true
					},
				},
				signal: new AbortController().signal,
				interval: 25,
			})
			const running = follower.execute()
			await waitForCondition(
				'filtered evidence emitted in text format',
				() => writes.some((entry) => entry.includes('keep')),
				{ budget: 3000 },
			)
			expect(writes.join('')).not.toContain('skip')
			expect(writes.join('')).toContain(`${trial.id} read #2 keep`)

			await store.finish(buildCustodyAttempt(manifest, trial))
			await store.start(second)
			await store.finish(buildCustodyAttempt(manifest, second))
			await store.seal()
			await expect(running).resolves.toBeUndefined()
			const output = writes.join('')
			expect(output).toContain(`[progress] ${trial.id} ended ok`)
			expect(output).toContain(`[progress] ${manifest.id} sealed`)
		} finally {
			scratch.destroy()
		}
	})

	it('stops cleanly when its AbortSignal aborts before seal arrives', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'aborted')
			const store = new StudyResultStore({ directory, manifest })
			await store.create()
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Expected trial')
			const sink = await store.start(trial)
			await sink.append({ event: 'note', goal: 'write', value: 'one' })

			const writes: string[] = []
			const controller = new AbortController()
			const follower = new StudyProgressFollow({
				directory,
				manifest,
				from: undefined,
				format: 'ndjson',
				stdout: {
					write: (text) => {
						writes.push(text)
						return true
					},
				},
				signal: controller.signal,
				interval: 25,
			})
			const running = follower.execute()
			await waitForCondition(
				'evidence advance arrived before abort',
				() => writes.some((entry) => entry.includes('"event":"evidence"')),
				{ budget: 3000 },
			)
			controller.abort(new Error('follow cancelled'))
			await expect(running).rejects.toThrow('follow cancelled')
		} finally {
			scratch.destroy()
		}
	})

	it('refuses oversized evidence.jsonl with CUSTODY', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'oversized')
			const store = new StudyResultStore({ directory, manifest })
			await store.create()
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Expected trial')
			await store.start(trial)
			await appendFile(
				join(directory, 'execution', 'trials', trial.id, 'evidence.jsonl'),
				`${JSON.stringify({ event: 'note', goal: 'write', value: 'x'.repeat(manifest.bounds.trial.bytes + 1) })}\n`,
			)

			const follower = new StudyProgressFollow({
				directory,
				manifest,
				from: undefined,
				format: 'ndjson',
				stdout: { write: () => true },
				signal: new AbortController().signal,
				interval: 25,
			})
			await expect(follower.execute()).rejects.toMatchObject({
				code: 'CUSTODY',
				message: 'Evidence exceeds the declared trial',
			})
		} finally {
			scratch.destroy()
		}
	})

	it('refuses invalid JSON or undeclared-goal rows in evidence.jsonl with CUSTODY', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const badJsonDir = join(scratch.path, 'bad-json')
			const badJsonStore = new StudyResultStore({ directory: badJsonDir, manifest })
			await badJsonStore.create()
			const trial = manifest.schedule[0]
			if (trial === undefined) throw new Error('Expected trial')
			await badJsonStore.start(trial)
			await appendFile(
				join(badJsonDir, 'execution', 'trials', trial.id, 'evidence.jsonl'),
				'{not valid json}\n',
			)

			const followBadJson = new StudyProgressFollow({
				directory: badJsonDir,
				manifest,
				from: undefined,
				format: 'ndjson',
				stdout: { write: () => true },
				signal: new AbortController().signal,
				interval: 25,
			})
			await expect(followBadJson.execute()).rejects.toMatchObject({
				code: 'CUSTODY',
				message: `Evidence line 1 of trial ${trial.id} is not a row of a declared goal`,
			})

			const badGoalDir = join(scratch.path, 'bad-goal')
			const badGoalStore = new StudyResultStore({ directory: badGoalDir, manifest })
			await badGoalStore.create()
			await badGoalStore.start(trial)
			await appendFile(
				join(badGoalDir, 'execution', 'trials', trial.id, 'evidence.jsonl'),
				`${JSON.stringify({ event: 'note', goal: 'undeclared', value: 'x' })}\n`,
			)

			const followBadGoal = new StudyProgressFollow({
				directory: badGoalDir,
				manifest,
				from: undefined,
				format: 'ndjson',
				stdout: { write: () => true },
				signal: new AbortController().signal,
				interval: 25,
			})
			await expect(followBadGoal.execute()).rejects.toMatchObject({
				code: 'CUSTODY',
				message: `Evidence line 1 of trial ${trial.id} is not a row of a declared goal`,
			})
		} finally {
			scratch.destroy()
		}
	})
})
