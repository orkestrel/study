import {
	buildCustodyAssessment,
	buildStudyWireRow,
	createStudyScratch,
	restoreStudyEnvironment,
	retainStudyFixture,
	STUDY_SOURCE_ROWS,
} from '../../../setupServer.js'
import { createScratch, isRunning, readInventory } from '@orkestrel/test/server'
import { isArray, isRecord, parseJSON } from '@orkestrel/contract'
import { createRecorder, requireValue, waitForCondition } from '@orkestrel/test'
import { createHash } from 'node:crypto'
import { appendFileSync, cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readStudyClosure } from '../../../../src/server/commands/helpers.js'
import { StudyCLI } from '../../../../src/server/launchers/StudyCLI.js'
import { StudyInstall } from '../../../../src/server/launchers/StudyInstall.js'
import { StudyCommand } from '../../../../src/server/commands/StudyCommand.js'
import { parseStudyArguments } from '../../../../src/server/commands/parsers.js'
import { parseStudyProfile } from '../../../../src/core/parsers.js'
import { encodeStudyJSON, hashStudyBytes } from '../../../../src/server/helpers.js'
import { StudyAssessmentStore } from '../../../../src/server/stores/StudyAssessmentStore.js'
import { StudyResultStore } from '../../../../src/server/stores/StudyResultStore.js'
import { createOllamaFixture } from '@orkestrel/ollama/server'
import {
	buildCompactCustodyManifest,
	buildCustodyAttempt,
	buildStudyRubric,
	createOllamaReply,
	OllamaReplyQueue,
	STUDY_OLLAMA_FIXTURE,
	STUDY_OPEN_BOUND_CASES,
	STUDY_OLLAMA_PARTIAL_ROW,
} from '../../../setupStudy.js'
import {
	readStudyExchangeRows,
	readStudyExchanges,
	readStudyResult,
	scanStudyDivergence,
} from '../../../../src/server/stores/helpers.js'
import {
	buildStudyCLI,
	buildStudyLibrary,
	collectStudyRoots,
	createStudyConsumer,
	resolveStudyEntry,
	mutateStudyExchangeRows,
	writeStudyRecordingConsumer,
	createStudyReplayFixture,
	STUDY_REPLAY_DIVERGENCE_CASES,
	createStudyContinuationFixture,
	buildStudyContinuationRefusals,
	retainStudyContinuationSource,
	readStudyPid,
	STUDY_CONTINUATION_DIVERGENCES,
	STUDY_CONTINUATION_SOURCES,
	STUDY_CONTINUATION_COMMANDS,
	STUDY_SELECTION_NUMBERS,
	STUDY_SELECTION_PROFILE,
	STUDY_SELECTION_RUBRIC,
	STUDY_SELECTION_ROW,
	buildStudySelectionRefusals,
	readStudySealDigests,
	readStudySelectionOpens,
	STUDY_STRICT_RUBRIC,
	STUDY_STRICT_RUBRIC_PATH,
	writeStudySelectionConsumer,
	STUDY_HISTORY_EXTRAS,
	STUDY_HISTORY_RUNS,
	buildStudyCostFixture,
	buildStudySpreadFixture,
	writeStudyHistoryFixture,
} from '../../../setupServer.js'

describe('recording and replay command handoff', () => {
	it('`triage` seals open custody and replays prefix and keyed histories with progress attribution', async () => {
		const fixture = await createStudyReplayFixture(false, true)
		const signal = new AbortController().signal
		try {
			const { command, recorded, history, scratch, result, server } = fixture
			const original = history.exchanges.filter(({ attempt }) => attempt.role === 'triage')
			expect(original.map(({ attempt }) => [attempt.goal, attempt.path])).toEqual([
				['write', '/v1/systemone'],
				['recall', '/v1/systemone'],
			])
			expect(history.declaration.models.triage).toEqual({
				name: 'decision',
				digest: 'c'.repeat(64),
			})
			expect(history.declaration.procedure).toBeUndefined()
			for (const mode of ['prefix', 'keyed', 'offline']) {
				const before = server.requests.length
				const output = join(scratch.path, mode)
				await expect(
					command.execute(
						[
							'execute',
							'assessment',
							'--out',
							output,
							'--replay',
							recorded,
							...(mode === 'prefix'
								? [
										'--prefix',
										JSON.stringify({ [history.declaration.trial]: history.completion.count }),
									]
								: ['--roles', mode === 'keyed' ? '["triage"]' : '["triage","agent","metadata"]']),
							'--offline',
							mode === 'keyed' ? 'false' : 'true',
						],
						signal,
					),
				).resolves.toMatchObject({ status: 'completed' })
				const replayed = await readStudyResult(output)
				if (replayed.status !== 'sealed') throw new Error('Triage replay did not seal')
				const retained = await readStudyExchanges(replayed, history.declaration.trial)
				expect(retained.exchanges.filter(({ attempt }) => attempt.role === 'triage')).toEqual(
					original,
				)
				expect(
					replayed.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
				).toEqual(
					result.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
				)
				const live = server.requests.slice(before)
				expect(live.filter((request) => request.path === '/v1/systemone')).toEqual([])
				expect(live.filter((request) => request.path === '/api/chat')).toHaveLength(
					mode === 'keyed' ? 1 : 0,
				)
				expect(mode === 'keyed' ? [] : live).toEqual([])
				const progress = await command.execute(['progress', output, '--from', 'write'], signal)
				if (!isRecord(progress) || progress.command !== 'progress')
					throw new Error('Missing progress result')
				expect(progress.progress).toMatchObject({
					trials: [
						{
							goals: [
								{
									goal: 'write',
									usage: expect.arrayContaining([
										{
											role: 'triage',
											calls: 1,
											replayed: 1,
											prompt: 0,
											completion: 0,
											cached: 0,
											total: 0,
											length: 0,
										},
									]),
								},
								{
									goal: 'recall',
									usage: expect.arrayContaining([
										{
											role: 'triage',
											calls: 1,
											replayed: 1,
											prompt: 0,
											completion: 0,
											cached: 0,
											total: 0,
											length: 0,
										},
									]),
								},
							],
						},
					],
				})
				expect(
					replayed.attempts
						.flatMap((attempt) => attempt.observations.flatMap((goal) => goal.usage))
						.filter((usage) => usage.role === 'triage'),
				).toEqual([
					expect.objectContaining({ role: 'triage', calls: 1, tokens: 13, replayed: true }),
					expect.objectContaining({ role: 'triage', calls: 1, tokens: 13, replayed: true }),
				])
			}
			const before = server.requests.length
			const profilePath = 'studies/files/profiles/local.json'
			const profileText = requireValue(scratch.read(profilePath))
			const { record: _record, ...unrecorded } = fixture.profile
			scratch.write(profilePath, JSON.stringify(unrecorded))
			try {
				await expect(
					command.execute(
						[
							'execute',
							'assessment',
							'--out',
							join(scratch.path, 'unrecorded'),
							'--replay',
							recorded,
							'--roles',
							'["triage"]',
							'--offline',
							'false',
						],
						signal,
					),
				).rejects.toMatchObject({
					code: 'CONFIG',
					message: 'Keyed replay requires the profile to declare recording',
				})
				expect(scratch.has('unrecorded')).toBe(false)
				expect(server.requests).toHaveLength(before)
			} finally {
				scratch.write(profilePath, profileText)
			}
			const sidecar = `baseline/execution/${history.file.path}`
			scratch.write(
				sidecar,
				requireValue(scratch.read(sidecar)).replace(
					'"path":"/v1/systemone"',
					'"path":"/api/generate"',
				),
			)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						join(scratch.path, 'tampered'),
						'--replay',
						recorded,
						'--roles',
						'["triage"]',
						'--offline',
						'false',
					],
					signal,
				),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			expect(server.requests).toHaveLength(before)
			expect(scratch.has('tampered')).toBe(false)
		} finally {
			await fixture.close()
		}
	}, 240000)
	// F1
	it.each(STUDY_CONTINUATION_COMMANDS)(
		'`%s` refuses a continuation profile changed between its early comparison and executing preparation',
		async (operation) => {
			const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
			const subject = await buildStudyLibrary(
				library,
				resolve('src/server/ollama/StudyOllamaTransport.ts'),
			)
			const fixture = await createStudyContinuationFixture(subject)
			try {
				const { scratch, command, recorded, profile } = fixture
				const path = 'studies/files/profiles/local.json'
				const original = requireValue(scratch.read(path))
				const provider = requireValue(profile.provider)
				const daemon = requireValue(provider.daemon)
				const changed = JSON.stringify({
					...profile,
					provider: {
						...provider,
						daemon: { ...daemon, environment: { ...daemon.environment, OLLAMA_NUM_PARALLEL: '2' } },
					},
				})
				const traffic = scratch.read('daemon-requests.jsonl')
				const pid = readStudyPid(scratch, 'daemon.pid')
				const workers = scratch.read('workers.log')
				const signal = new AbortController().signal
				const checkpoints = createRecorder<readonly []>()
				Object.defineProperty(signal, 'throwIfAborted', {
					value: () => {
						AbortSignal.prototype.throwIfAborted.call(signal)
						checkpoints.handler()
						// The caller check and scenario read precede the per-trial continuation checkpoint.
						if (checkpoints.count === 3) scratch.write(path, changed)
					},
				})
				try {
					await expect(
						command.execute(
							[
								operation,
								'assessment',
								'--extend',
								recorded,
								...(operation === 'execute' ? ['--out', join(scratch.path, 'refused')] : []),
							],
							signal,
						),
					).rejects.toMatchObject({
						code: 'CONFIG',
						message: 'Continuation recording configuration changed',
					})
					expect(checkpoints.count).toBeGreaterThanOrEqual(3)
					expect(scratch.read(path)).toBe(changed)
					expect(scratch.read('daemon-requests.jsonl')).toBe(traffic)
					expect(readStudyPid(scratch, 'daemon.pid')).toBe(pid)
					expect(scratch.read('workers.log')).toBe(workers)
					expect(scratch.has('refused')).toBe(false)
				} finally {
					scratch.write(path, original)
				}
			} finally {
				await fixture.close()
				library.destroy()
			}
		},
		120000,
	)

	// CT2
	it('refuses changed continuation declarations before daemon startup or worker opening and binds the ancestor seal', async () => {
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const subject = await buildStudyLibrary(
			library,
			resolve('src/server/ollama/StudyOllamaTransport.ts'),
		)
		const fixture = await createStudyContinuationFixture(subject)
		try {
			const { scratch, command, recorded } = fixture
			const traffic = scratch.read('daemon-requests.jsonl')
			const workers = scratch.read('workers.log')
			const daemon = readStudyPid(scratch, 'daemon.pid')
			for (const row of buildStudyContinuationRefusals(fixture)) {
				scratch.write(row.path, row.changed)
				try {
					await expect(
						command.execute(
							['check', 'assessment', '--extend', recorded],
							new AbortController().signal,
						),
					).rejects.toMatchObject({ code: 'CONFIG' })
					await expect(
						command.execute(
							[
								'execute',
								'assessment',
								'--extend',
								recorded,
								'--out',
								join(scratch.path, 'refused'),
							],
							new AbortController().signal,
						),
					).rejects.toMatchObject({ code: 'CONFIG' })
					expect(scratch.read('daemon-requests.jsonl')).toBe(traffic)
					expect(scratch.read('workers.log')).toBe(workers)
					expect(readStudyPid(scratch, 'daemon.pid')).toBe(daemon)
					expect(scratch.has('refused')).toBe(false)
				} finally {
					scratch.write(row.path, row.original)
				}
			}
			await expect(
				command.execute(
					['execute', 'assessment', '--extend', join(scratch.path, 'missing')],
					new AbortController().signal,
				),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			for (const row of STUDY_CONTINUATION_SOURCES) {
				const ancestor = await retainStudyContinuationSource(
					fixture,
					row.name,
					row.recorded,
					row.declared,
					row.sealed,
				)
				await expect(
					command.execute(
						['execute', 'assessment', '--extend', ancestor, '--out', join(scratch.path, 'refused')],
						new AbortController().signal,
					),
				).rejects.toMatchObject({ code: row.code })
				expect(scratch.read('daemon-requests.jsonl')).toBe(traffic)
				expect(scratch.read('workers.log')).toBe(workers)
				expect(scratch.has('refused')).toBe(false)
			}
			const argumentsCount = process.execArgv.length
			process.execArgv.push('--no-warnings')
			try {
				await expect(
					command.execute(
						['execute', 'assessment', '--extend', recorded, '--out', join(scratch.path, 'refused')],
						new AbortController().signal,
					),
				).rejects.toMatchObject({
					code: 'CONFIG',
					message: 'Continuation runtime or content changed',
				})
			} finally {
				process.execArgv.splice(argumentsCount)
			}
			const ordinary = await command.execute(['check', 'assessment'], new AbortController().signal)
			const checked = await command.execute(
				['check', 'assessment', '--extend', recorded],
				new AbortController().signal,
			)
			const alternate = await retainStudyContinuationSource(fixture, 'alternate', true, false)
			const second = await command.execute(
				['check', 'assessment', '--extend', alternate],
				new AbortController().signal,
			)
			if (
				!isRecord(ordinary) ||
				!isRecord(checked) ||
				!isRecord(second) ||
				typeof ordinary.fingerprint !== 'string' ||
				typeof checked.fingerprint !== 'string'
			)
				throw new Error('Missing checked fingerprints')
			expect(checked.fingerprint).not.toBe(ordinary.fingerprint)
			expect(checked.fingerprint).not.toBe(second.fingerprint)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--extend',
						recorded,
						'--expected',
						ordinary.fingerprint,
						'--out',
						join(scratch.path, 'refused'),
					],
					new AbortController().signal,
				),
			).rejects.toMatchObject({ code: 'CONFIG' })
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--extend',
						alternate,
						'--expected',
						checked.fingerprint,
						'--out',
						join(scratch.path, 'refused'),
					],
					new AbortController().signal,
				),
			).rejects.toMatchObject({ code: 'CONFIG' })
			expect(scratch.read('daemon-requests.jsonl')).toBe(traffic)
			expect(scratch.read('workers.log')).toBe(workers)
			expect(readStudyPid(scratch, 'daemon.pid')).toBe(daemon)
			expect(scratch.has('refused')).toBe(false)
		} finally {
			await fixture.close()
			library.destroy()
		}
	}, 240000)

	// CT2
	it.each(STUDY_CONTINUATION_DIVERGENCES)(
		'retains an environment-driven %s prefix divergence with zero live model requests',
		async (change) => {
			const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
			const subject = await buildStudyLibrary(
				library,
				resolve('src/server/ollama/StudyOllamaTransport.ts'),
			)
			const fixture = await createStudyContinuationFixture(subject)
			const previous = process.env.STUDY_EXTENSION_CHANGE
			try {
				const { scratch, command, recorded, history } = fixture
				const before = requireValue(scratch.read('daemon-requests.jsonl'))
					.split(/\r\n|\n/)
					.filter(Boolean).length
				process.env.STUDY_EXTENSION_CHANGE = change
				const error = await command
					.execute(
						['execute', 'assessment', '--extend', recorded, '--out', join(scratch.path, 'live')],
						new AbortController().signal,
					)
					.then(
						() => undefined,
						(failure: unknown) => failure,
					)
				expect(isRunning(requireValue(readStudyPid(scratch, 'daemon.pid')))).toBe(false)
				expect(isRunning(requireValue(readStudyPid(scratch, 'runner.pid')))).toBe(false)
				expect(error).toMatchObject({ code: 'CUSTODY' })
				const traffic = requireValue(scratch.read('daemon-requests.jsonl'))
					.split(/\r\n|\n/)
					.filter(Boolean)
					.slice(before)
					.map((line) => parseJSON(line))
					.filter(isRecord)
				expect(traffic.map((row) => row.path)).toEqual([
					'/api/version',
					'/api/tags',
					'/api/generate',
					'/api/generate',
				])
				const rows = readStudyExchangeRows(
					Buffer.from(requireValue(scratch.read(`live/execution/${history.file.path}`))),
					false,
				)
				const failure = rows.find((row) => row.phase === 'failure')
				if (failure?.phase !== 'failure') throw new Error('Missing prefix failure terminal')
				expect(failure.ordinal).toBe(change === 'body' ? 7 : 8)
				expect(failure.reason).toContain(change === 'body' ? 'member=body' : 'member=path')
				expect(failure.reason).toContain(
					change === 'body'
						? 'ordinal=7 step=1 role=agent path=/api/chat'
						: 'ordinal=8 step=absent role=metadata path=/api/version',
				)
				expect(failure.reason).toContain('goal=write')
				expect(rows.some((row) => row.phase === 'complete')).toBe(false)
				const divergence = requireValue(scanStudyDivergence(history, rows))
				expect(divergence.ordinal).toBe(failure.ordinal)
				expect(divergence.actual?.goal).toBe('write')
				expect(divergence.actual?.role).toBe('agent')
				expect(divergence.expected?.stage).toBe(change === 'body' ? 'execution' : 'postflight')
				expect((await readStudyResult(join(scratch.path, 'live'))).status).toBe('interrupted')
			} finally {
				restoreStudyEnvironment('STUDY_EXTENSION_CHANGE', previous)
				await fixture.close()
				library.destroy()
			}
		},
		120000,
	)
	// RP1
	it('replays a complete open recording offline with equal products and zero sends', async () => {
		const fixture = await createStudyReplayFixture()
		try {
			const { command, recorded, history, scratch, result, server } = fixture
			const before = server.requests.length
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						join(scratch.path, 'offline'),
						'--replay',
						recorded,
						'--prefix',
						JSON.stringify({ [history.declaration.trial]: history.completion.count }),
						'--offline',
						'true',
					],
					new AbortController().signal,
				),
			).resolves.toMatchObject({ status: 'completed' })
			const replayed = await readStudyResult(join(scratch.path, 'offline'))
			if (replayed.status !== 'sealed') throw new Error('Open replay did not seal')
			expect(server.requests.length).toBe(before)
			expect(
				replayed.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			).toEqual(
				result.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			)
			const rows = readStudyExchangeRows(
				Buffer.from(requireValue(scratch.read(`offline/execution/${history.file.path}`))),
			)
			expect(scanStudyDivergence(history, rows)).toBeUndefined()
		} finally {
			await fixture.close()
		}
	}, 120000)

	// RP2
	it.each(STUDY_REPLAY_DIVERGENCE_CASES)(
		'retains %s divergence at its recorded position with zero sends',
		async (change) => {
			const fixture = await createStudyReplayFixture()
			try {
				const { profile, history, command, recorded, server, scratch } = fixture
				const settings = profile.settings
				if (!isRecord(settings) || !isArray(settings.requests))
					throw new Error('Missing replay requests')
				const requests = settings.requests
				const modified =
					change === 'extra'
						? [...requests, requests.at(-1)]
						: requests.map((request, index) => {
								if (
									index !== 0 ||
									!isRecord(request) ||
									typeof request.body !== 'string' ||
									change === 'early'
								)
									return request
								return {
									...request,
									body:
										change === 'same-length'
											? request.body.replace('remember', 'Remember')
											: request.body.replace('remember', 'remember more'),
								}
							})
				scratch.write(
					'studies/files/profiles/changed.json',
					JSON.stringify({
						...profile,
						name: 'changed',
						record: { ...profile.record, calls: change === 'early' ? 1 : 4 },
						settings: { ...settings, requests: modified },
						bounds: {
							...profile.bounds,
							goal: { ...profile.bounds.goal, calls: 3, tokens: 24576 },
							trial: { ...profile.bounds.trial, calls: 6, tokens: 49152 },
						},
					}),
				)
				const before = server.requests.length
				const output = join(scratch.path, 'changed')
				await expect(
					command.execute(
						[
							'execute',
							'assessment',
							'--profile',
							'changed',
							'--out',
							output,
							'--replay',
							recorded,
							'--prefix',
							JSON.stringify({ [history.declaration.trial]: history.completion.count }),
							'--offline',
							'true',
						],
						new AbortController().signal,
					),
				).rejects.toMatchObject({ code: 'CUSTODY' })
				const rows = readStudyExchangeRows(
					Buffer.from(requireValue(scratch.read(`changed/execution/${history.file.path}`))),
					false,
				)
				const divergence = requireValue(scanStudyDivergence(history, rows))
				expect(server.requests.length).toBe(before)
				expect(divergence.ordinal).toBe(change === 'extra' ? 8 : change === 'early' ? 6 : 5)
				expect(divergence.expected).toEqual(history.exchanges[divergence.ordinal - 1]?.attempt)
				const actual = divergence.actual
				const expected = requireValue(divergence.expected)
				const failure = rows.find((row) => row.phase === 'failure')
				const reason = failure?.phase === 'failure' ? failure.reason : undefined
				const body = Buffer.from(expected.body, 'base64')
				const offset =
					change === 'early'
						? undefined
						: change === 'extra'
							? 0
							: body.indexOf('remember') + (change === 'same-length' ? 0 : 8)
				expect(divergence.offset).toBe(offset)
				expect(actual === undefined).toBe(change === 'early')
				expect(expected.stage).toBe(change === 'extra' ? 'postflight' : 'execution')
				expect(actual?.path).toBe(
					change === 'early' ? undefined : change === 'extra' ? '/api/generate' : '/api/chat',
				)
				expect(actual?.size === expected.size).toBe(change === 'same-length')
				expect(failure?.phase === 'failure' ? failure.ordinal : undefined).toBe(actual?.ordinal)
				expect(rows.some((row) => row.phase === 'failure')).toBe(change !== 'early')
				expect(reason?.length ?? 0).toBeLessThanOrEqual(256)
				expect(reason?.includes(`ordinal=${divergence.ordinal}`)).toBe(
					change === 'early' ? undefined : true,
				)
				expect(reason?.includes(`step=${expected.step ?? 'absent'}`)).toBe(
					change === 'early' ? undefined : true,
				)
				expect(reason?.includes(`goal=${expected.goal}`)).toBe(
					change === 'early' ? undefined : true,
				)
				expect(reason?.includes(`role=${expected.role}`)).toBe(
					change === 'early' ? undefined : true,
				)
				expect(reason?.includes(`path=${expected.path}`)).toBe(
					change === 'early' ? undefined : true,
				)
				expect(
					reason?.includes(
						change === 'extra'
							? 'member=path'
							: `member=body offset=${offset} sizes=${expected.size}/${actual?.size}`,
					),
				).toBe(change === 'early' ? undefined : true)
				expect(rows.some((row) => row.phase === 'complete')).toBe(false)
			} finally {
				await fixture.close()
			}
		},
		120000,
	)

	// RP4
	it('refuses invalid prefixes and seals with record calls beyond the metadata allowance and linked ancestry', async () => {
		const fixture = await createStudyReplayFixture()
		try {
			const { command, recorded, scratch, history, result, server } = fixture
			const before = server.requests.length
			for (const [prefix, offline] of [
				[history.completion.count - 1, true],
				[1, false],
				[history.completion.count - 1, false],
			] as const) {
				await expect(
					command.execute(
						[
							'execute',
							'assessment',
							'--out',
							join(scratch.path, 'refused'),
							'--replay',
							recorded,
							'--prefix',
							JSON.stringify({ [history.declaration.trial]: prefix }),
							'--offline',
							String(offline),
						],
						new AbortController().signal,
					),
				).rejects.toMatchObject({ code: 'CONFIG' })
				expect(scratch.has('refused')).toBe(false)
			}
			expect(history.completion.count).toBeGreaterThan(history.declaration.metadata.calls)
			await command.execute(
				[
					'execute',
					'assessment',
					'--out',
					join(scratch.path, 'linked'),
					'--replay',
					recorded,
					'--prefix',
					JSON.stringify({ [history.declaration.trial]: history.completion.count }),
					'--offline',
					'true',
				],
				new AbortController().signal,
			)
			const replayed = await readStudyResult(join(scratch.path, 'linked'))
			if (replayed.status !== 'sealed') throw new Error('Bounded replay did not seal')
			const ancestor = {
				result: result.manifest.id,
				seal: result.seal.id,
				identity: result.manifest.identity,
			}
			expect(replayed.manifest.ancestor).toEqual(ancestor)
			expect(
				(await readStudyExchanges(replayed, history.declaration.trial)).declaration.ancestor,
			).toEqual({ ...ancestor, file: history.file, prefix: history.completion.count })
			expect(server.requests.length).toBe(before)
		} finally {
			await fixture.close()
		}
	}, 120000)
	it.each(STUDY_OPEN_BOUND_CASES)(
		'retains interrupted custody and charges when open record.%s stops a trial',
		async (bound) => {
			const scratch = createStudyConsumer()
			const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
			const server = await createOllamaFixture({
				...STUDY_OLLAMA_FIXTURE,
				reply: createOllamaReply(
					new OllamaReplyQueue(
						bound === 'duration'
							? [{ path: '/api/chat', body: STUDY_OLLAMA_PARTIAL_ROW, open: true }]
							: [],
					),
				),
			})
			try {
				const subject = await buildStudyLibrary(
					library,
					resolve('src/server/ollama/StudyOllamaTransport.ts'),
				)
				writeStudyRecordingConsumer(scratch, server.url, subject, true)
				const profile = parseStudyProfile(
					parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
				)
				scratch.write(
					'studies/files/profiles/local.json',
					JSON.stringify({
						...profile,
						record: {
							bytes: 32768,
							calls: bound === 'calls' ? 1 : 8,
							duration: bound === 'duration' ? 100 : 15000,
						},
					}),
				)
				const entry = await buildStudyCLI(scratch)
				const command = new StudyCommand({ root: scratch.path, entry })
				const output = join(scratch.path, 'bounded')
				await expect(
					command.execute(['execute', 'assessment', '--out', output], new AbortController().signal),
				).rejects.toMatchObject({ code: 'CUSTODY' })
				const result = await readStudyResult(output)
				expect(result.status).toBe('interrupted')
				const attempt = result.attempts[0]
				if (attempt === undefined) throw new Error('Missing bounded attempt')
				expect(attempt.failure).toMatchObject({
					cause: bound === 'calls' ? 'capacity' : 'deadline',
					stop: {
						layer: 'scope',
						id: bound === 'calls' ? 'Recording calls' : 'Recording duration',
					},
				})
				expect(
					attempt.observations
						.flatMap((goal) => goal.usage)
						.reduce((sum, usage) => sum + usage.calls, 0),
				).toBeGreaterThan(0)
				const rows = readStudyExchangeRows(
					Buffer.from(
						scratch.read(`bounded/execution/trials/${attempt.trial.id}/exchanges.jsonl`) ?? '',
					),
					false,
				)
				expect(
					rows.filter((row) => row.phase === 'attempt' && row.stage === 'execution'),
				).toHaveLength(1)
				expect(rows.some((row) => row.phase === 'complete')).toBe(false)
				expect(rows.some((row) => row.phase === 'failure' && row.stage === 'execution')).toBe(
					bound === 'duration',
				)
				expect(scratch.has('bounded/seal.json')).toBe(false)
			} finally {
				await server.destroy()
				library.destroy()
				scratch.destroy()
			}
		},
		120000,
	)

	it('`keyed` serves a listed role from a sealed recording and sends every other request live', async () => {
		const fixture = await createStudyReplayFixture()
		const signal = new AbortController().signal
		try {
			const { scratch, command, recorded, server } = fixture
			const before = server.requests.length
			const output = join(scratch.path, 'keyed')
			const options = process.env.NODE_OPTIONS
			// A runtime identity binds NODE_OPTIONS, so this run differs from the recording's runtime.
			process.env.NODE_OPTIONS = '--no-warnings'
			const executed = await command
				.execute(
					[
						'execute',
						'assessment',
						'--out',
						output,
						'--replay',
						recorded,
						'--roles',
						'["judge"]',
						'--offline',
						'false',
					],
					signal,
				)
				.finally(() => {
					if (options === undefined) delete process.env.NODE_OPTIONS
					else process.env.NODE_OPTIONS = options
				})
			expect(executed).toMatchObject({ status: 'completed' })
			const live = server.requests.slice(before).map((request) => request.path)
			expect(live.filter((path) => path === '/api/generate')).toEqual([])
			expect(live.filter((path) => path === '/api/chat').length).toBeGreaterThan(0)
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('Keyed replay did not seal')
			expect(result.manifest.identity.runtime).not.toBe(fixture.result.manifest.identity.runtime)
			expect(result.manifest.keyed).toEqual({
				result: fixture.result.manifest.id,
				seal: fixture.result.seal.id,
				identity: fixture.result.manifest.identity,
				roles: ['judge'],
				offline: false,
			})
			expect(result.manifest.ancestor).toBeUndefined()
			const trial = requireValue(result.manifest.schedule[0]).id
			const history = await readStudyExchanges(result, trial)
			expect(history.declaration.keyed).toEqual(result.manifest.keyed)
			const original = fixture.history.exchanges.find(({ attempt }) => attempt.role === 'judge')
			const served = history.exchanges.find(({ attempt }) => attempt.role === 'judge')
			expect(served?.response.body).toBe(original?.response.body)
			const wires = (scratch.read(`keyed/execution/trials/${trial}/evidence.jsonl`) ?? '')
				.split('\n')
				.filter((line) => line !== '')
				.map((line) => parseJSON(line))
				.flatMap((row) =>
					isRecord(row) && row.event === 'wire' && isRecord(row.value) ? [row.value] : [],
				)
			expect(wires.filter((wire) => wire.replayed === true).map((wire) => wire.role)).toEqual([
				'judge',
			])
			const progress = await command.execute(['progress', output, '--from', 'write'], signal)
			const usage = JSON.stringify(progress)
			const charges = result.attempts.flatMap((attempt) =>
				attempt.observations.flatMap((observation) => observation.usage),
			)
			expect(charges.filter((entry) => entry.replayed === true).map(({ role }) => role)).toEqual([
				'judge',
			])
			expect(usage).toContain('"role":"judge","calls":1,"replayed":1')
			expect(usage).toContain('"role":"agent","calls":1,"replayed":0')
		} finally {
			await fixture.close()
		}
	}, 240000)

	it('`keyed` serves a whole recording offline with no send and refuses a miss before send', async () => {
		const fixture = await createStudyReplayFixture()
		const signal = new AbortController().signal
		try {
			const { scratch, command, recorded, server } = fixture
			const before = server.requests.length
			const whole = join(scratch.path, 'whole')
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						whole,
						'--replay',
						recorded,
						'--roles',
						'["agent","judge","metadata"]',
						'--offline',
						'true',
					],
					signal,
				),
			).resolves.toMatchObject({ status: 'completed' })
			expect(server.requests).toHaveLength(before)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						join(scratch.path, 'miss'),
						'--replay',
						recorded,
						'--roles',
						'["judge"]',
						'--offline',
						'true',
					],
					signal,
				),
			).rejects.toBeDefined()
			expect(server.requests).toHaveLength(before)
		} finally {
			await fixture.close()
		}
	}, 240000)

	it('`keyed` qualifies its quality twin from an offline capacity recording, and refuses a changed bound', async () => {
		const fixture = await createStudyReplayFixture(false, false, true)
		const signal = new AbortController().signal
		try {
			const { scratch, command, recorded, server, result, history } = fixture
			const roles = [...new Set(history.exchanges.map(({ attempt }) => attempt.role))]
			const keyed = ['--replay', recorded, '--roles', JSON.stringify(roles), '--offline', 'true']
			const before = server.requests.length
			const output = join(scratch.path, 'qualified')
			expect(roles.length).toBeGreaterThan(0)
			await expect(
				command.execute(['execute', 'quality', '--out', output, ...keyed], signal),
			).resolves.toMatchObject({ status: 'completed' })
			const sealed = await readStudyResult(output)
			if (sealed.status !== 'sealed') throw new Error('Keyed quality replay did not seal')
			expect(sealed.manifest.definition.purpose).toBe('quality')
			expect(sealed.manifest.qualification).toBe(result.seal.id)
			expect(sealed.manifest.keyed).toMatchObject({
				result: result.manifest.id,
				seal: result.seal.id,
				identity: result.manifest.identity,
				offline: true,
			})
			expect([...(sealed.manifest.keyed?.roles ?? [])].toSorted()).toEqual(roles.toSorted())
			expect(
				sealed.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			).toEqual(
				result.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			)
			expect(server.requests).toHaveLength(before)
			const profile = parseJSON(requireValue(scratch.read('studies/files/profiles/local.json')))
			if (!isRecord(profile) || !isRecord(profile.bounds) || !isRecord(profile.bounds.series))
				throw new Error('Missing qualified profile bounds')
			const duration = fixture.profile.bounds.series.duration + 1
			scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({
					...profile,
					bounds: { ...profile.bounds, series: { ...profile.bounds.series, duration } },
				}),
			)
			await expect(
				command.execute(
					['execute', 'quality', '--out', join(scratch.path, 'unqualified'), ...keyed],
					signal,
				),
			).rejects.toMatchObject({
				code: 'CONFIG',
				message: expect.stringContaining(
					'Qualification requires a compatible complete capacity result',
				),
			})
			expect(server.requests).toHaveLength(before)
			expect(scratch.has('unqualified')).toBe(false)
		} finally {
			await fixture.close()
		}
	}, 240000)

	it('`keyed` refuses custody for a tampered recorded row before any send or result', async () => {
		const fixture = await createStudyReplayFixture()
		const signal = new AbortController().signal
		try {
			const { scratch, command, recorded, server, result, profile } = fixture
			const trial = requireValue(result.manifest.schedule[0]).id
			const provider = requireValue(profile.provider)
			const original = requireValue(scratch.read('studies/files/profiles/local.json'))
			scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({
					...profile,
					provider: { ...provider, digest: { ...provider.digest, model: 'c'.repeat(64) } },
				}),
			)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						join(scratch.path, 'other-models'),
						'--replay',
						recorded,
						'--roles',
						'["judge"]',
						'--offline',
						'false',
					],
					signal,
				),
			).rejects.toMatchObject({
				code: 'CONFIG',
				message: expect.stringContaining('declares other models'),
			})
			scratch.write('studies/files/profiles/local.json', original)
			appendFileSync(join(recorded, 'execution', 'trials', trial, 'exchanges.jsonl'), ' ')
			const before = server.requests.length
			const output = join(scratch.path, 'tampered')
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						output,
						'--replay',
						recorded,
						'--roles',
						'["judge"]',
						'--offline',
						'false',
					],
					signal,
				),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			expect(server.requests).toHaveLength(before)
			expect(scratch.has('tampered')).toBe(false)
		} finally {
			await fixture.close()
		}
	}, 240000)

	it('`keyed` refuses a profile that declares no recording, before any result', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const source = join(scratch.path, 'source')
			await command.execute(['execute', 'selection', '--out', source], signal)
			await expect(
				command.execute(
					[
						'execute',
						'selection',
						'--out',
						join(scratch.path, 'keyed'),
						'--replay',
						source,
						'--roles',
						'["judge"]',
						'--offline',
						'false',
					],
					signal,
				),
			).rejects.toMatchObject({
				code: 'CONFIG',
				message: 'Keyed replay requires the profile to declare recording',
			})
			expect(scratch.has('keyed')).toBe(false)
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`keyed` refuses completion as offline when an adapter ignores an offline replay', async () => {
		const fixture = await createStudyReplayFixture()
		const signal = new AbortController().signal
		try {
			const { scratch, command, recorded, server } = fixture
			const source = requireValue(scratch.read('studies/files/index.ts'))
			expect(source).toContain('{ replay }')
			scratch.write('studies/files/index.ts', source.replace('{ replay }', '{}'))
			const before = server.requests.length
			const output = await command
				.execute(
					[
						'execute',
						'assessment',
						'--out',
						join(scratch.path, 'ignored'),
						'--replay',
						recorded,
						'--roles',
						'["agent","judge","metadata"]',
						'--offline',
						'true',
					],
					signal,
				)
				.catch((error: unknown) => error)
			expect(output).not.toMatchObject({ status: 'completed' })
			expect(server.requests.length).toBeGreaterThan(before)
			const attempts = (await readStudyResult(join(scratch.path, 'ignored'))).attempts
			expect(JSON.stringify(attempts)).toContain('never reached')
		} finally {
			await fixture.close()
		}
	}, 240000)

	it.each(['prefix', 'roles'])(
		'refuses a %s replay of a source changed outside its sidecars before adapter validation, any worker, or a result',
		async (mode) => {
			const fixture = await createStudyReplayFixture()
			try {
				const { scratch, command, recorded, result, history } = fixture
				const trial = requireValue(result.manifest.schedule[0]).id
				appendFileSync(join(recorded, 'execution', 'trials', trial, 'attempt.json'), ' ')
				const validations = scratch.read('validations.log')
				const workers = scratch.read('workers.log')
				await expect(
					command.execute(
						[
							'execute',
							'assessment',
							'--out',
							join(scratch.path, 'changed'),
							'--replay',
							recorded,
							...(mode === 'prefix'
								? ['--prefix', JSON.stringify({ [trial]: history.completion.count })]
								: ['--roles', '["agent","judge","metadata"]']),
							'--offline',
							'true',
						],
						new AbortController().signal,
					),
				).rejects.toMatchObject({ code: 'CUSTODY' })
				expect(scratch.has('changed')).toBe(false)
				expect(scratch.read('validations.log')).toBe(validations)
				expect(scratch.read('workers.log')).toBe(workers)
			} finally {
				await fixture.close()
			}
		},
		120000,
	)

	it('retains a worker wire cut in evidence beside the attempt and the exchange failure', async () => {
		const scratch = createStudyConsumer()
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const server = await createOllamaFixture({
			...STUDY_OLLAMA_FIXTURE,
			reply: createOllamaReply(
				new OllamaReplyQueue([{ path: '/api/chat', body: 'x'.repeat(4096) }]),
			),
		})
		try {
			const subject = await buildStudyLibrary(
				library,
				resolve('src/server/ollama/StudyOllamaTransport.ts'),
			)
			writeStudyRecordingConsumer(scratch, server.url, subject, true)
			const profile = parseStudyProfile(
				parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
			)
			scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({
					...profile,
					bounds: {
						...profile.bounds,
						request: { ...profile.bounds.request, bytes: 2048 },
					},
				}),
			)
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const output = join(scratch.path, 'cut')
			await expect(
				command.execute(['execute', 'assessment', '--out', output], new AbortController().signal),
			).rejects.toBeDefined()
			const result = await readStudyResult(output)
			const attempt = requireValue(result.attempts[0])
			expect(attempt.failure).toMatchObject({ stop: { layer: 'scope', id: 'Wire bytes' } })
			const folder = `cut/execution/trials/${attempt.trial.id}`
			const rows = (scratch.read(`${folder}/evidence.jsonl`) ?? '')
				.split('\n')
				.filter((line) => line !== '')
				.map((line) => parseJSON(line))
			const events = rows.flatMap((row) => (isRecord(row) ? [row.event] : []))
			expect(events.filter((name) => name === 'dispatch').length).toBe(
				events.filter((name) => name === 'wire').length + 1,
			)
			expect(events.filter((name) => name === 'stop')).toHaveLength(1)
			expect(events.filter((name) => name === 'failure')).toHaveLength(1)
			const exchanges = readStudyExchangeRows(
				Buffer.from(scratch.read(`${folder}/exchanges.jsonl`) ?? ''),
				false,
			)
			expect(exchanges.some((row) => row.phase === 'failure' && row.stage === 'execution')).toBe(
				true,
			)
		} finally {
			await server.destroy()
			library.destroy()
			scratch.destroy()
		}
	}, 120000)

	// O1
	it('seals unpredicted agent and judge bodies without a procedure and joins their ordinals', async () => {
		const scratch = createStudyConsumer()
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const server = await createOllamaFixture({
			...STUDY_OLLAMA_FIXTURE,
			reply: createOllamaReply(),
		})
		try {
			const subject = await buildStudyLibrary(
				library,
				resolve('src/server/ollama/StudyOllamaTransport.ts'),
			)
			writeStudyRecordingConsumer(scratch, server.url, subject, true)
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const output = join(scratch.path, 'open')
			expect(
				await command.execute(
					['execute', 'assessment', '--out', output],
					new AbortController().signal,
				),
			).toMatchObject({ status: 'completed' })
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('Open recording did not seal')
			const histories = await Promise.all(
				result.manifest.schedule.map((trial) => readStudyExchanges(result, trial.id)),
			)
			expect(
				histories.flatMap((history) =>
					history.exchanges.map(({ attempt }) => ({
						path: attempt.path,
						body: Buffer.from(attempt.body, 'base64').toString(),
					})),
				),
			).toEqual(server.requests.map(({ path, body }) => ({ path, body })))
			for (const history of histories) {
				expect(history.declaration.procedure).toBeUndefined()
				expect(history.declaration.goals).toEqual(['write', 'recall'])
				expect(history.declaration.record).toEqual(result.manifest.record)
				expect(history.declaration.configuration).toMatch(/^[a-f0-9]{64}$/)
				const executions = history.exchanges.filter(({ attempt }) => attempt.stage === 'execution')
				expect(
					executions.map(({ attempt }) => [
						attempt.ordinal,
						attempt.step,
						attempt.role,
						attempt.goal,
					]),
				).toEqual([
					[5, 1, 'agent', 'write'],
					[6, 2, 'agent', 'recall'],
					[7, 3, 'judge', 'recall'],
				])
				expect(executions.map(({ attempt }) => attempt.digest)).toEqual(
					executions.map(({ attempt }) => hashStudyBytes(Buffer.from(attempt.body, 'base64'))),
				)
				const evidence = (
					scratch.read(`open/execution/trials/${history.declaration.trial}/evidence.jsonl`) ?? ''
				)
					.split(/\r\n|\n/)
					.filter(Boolean)
					.map((line) => parseJSON(line))
					.filter(isRecord)
				for (const event of ['dispatch', 'wire']) {
					expect(
						evidence
							.filter(
								(row) =>
									row.event === event && isRecord(row.value) && row.value.ordinal !== undefined,
							)
							.map((row) => ({ goal: row.goal, value: row.value })),
					).toEqual(
						history.exchanges.map(({ attempt }) => ({
							goal: attempt.goal,
							value: expect.objectContaining({
								ordinal: attempt.ordinal,
								role: attempt.role,
								path: attempt.path,
							}),
						})),
					)
				}
			}
		} finally {
			await server.destroy()
			library.destroy()
			scratch.destroy()
		}
	}, 120000)

	it('records, seals and replays captured bodies in a fresh offline worker with zero fixture requests', async () => {
		const scratch = createStudyConsumer()
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const server = await createOllamaFixture({
			...STUDY_OLLAMA_FIXTURE,
			reply: createOllamaReply(),
		})
		try {
			const subject = await buildStudyLibrary(
				library,
				resolve('src/server/ollama/StudyOllamaTransport.ts'),
			)
			writeStudyRecordingConsumer(scratch, server.url, subject)
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const original = join(scratch.path, 'recorded')
			const live = await command
				.execute(['execute', 'assessment', '--out', original], new AbortController().signal)
				.catch(async (error: unknown) => {
					const snapshot = await readStudyResult(original).catch(() => undefined)
					throw new Error(
						`${error instanceof Error ? error.message : String(error)}; retained failures: ${JSON.stringify(snapshot?.attempts.map((attempt) => attempt.failure))}; peer routes: ${server.requests.map((request) => request.path).join(', ')}`,
					)
				})
			expect(live).toMatchObject({ status: 'completed' })
			const recorded = await readStudyResult(original)
			if (recorded.status !== 'sealed') throw new Error('Recording did not seal')
			const trial = recorded.manifest.schedule[0]
			if (trial === undefined) throw new Error('Missing recorded trial')
			const history = await readStudyExchanges(recorded, trial.id)
			const profile = parseStudyProfile(
				parseJSON(scratch.read('studies/files/profiles/local.json') ?? ''),
			)
			const offline = {
				...profile,
				name: 'offline',
				bounds: {
					request: { ...profile.bounds.request, duration: 4000 },
					goal: { ...profile.bounds.goal, duration: 6000 },
					trial: { ...profile.bounds.trial, duration: 12000 },
					series: { ...profile.bounds.series, duration: 24000 },
				},
			}
			scratch.write('studies/files/profiles/offline.json', JSON.stringify(offline))
			const before = server.requests.length
			const output = join(scratch.path, 'replayed')
			const replayed = await command.execute(
				[
					'execute',
					'assessment',
					'--profile',
					'offline',
					'--out',
					output,
					'--replay',
					original,
					'--prefix',
					JSON.stringify({ [trial.id]: history.exchanges.length }),
					'--offline',
					'true',
				],
				new AbortController().signal,
			)
			expect(replayed).toMatchObject({ status: 'completed' })
			expect(server.requests.length).toBe(before)
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('Offline replay did not seal')
			expect(recorded.manifest.bounds).toEqual(profile.bounds)
			expect(result.manifest.bounds).toEqual(offline.bounds)
			expect(result.manifest.bounds.request.duration).not.toBe(
				recorded.manifest.bounds.request.duration,
			)
			expect(result.attempts[0]?.observations[0]?.product).toEqual({
				value: 'Receipt retained.',
				partial: false,
			})
			expect(
				result.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			).toEqual(
				recorded.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			)
			const workers = (scratch.read('workers.log') ?? '').split(/\r\n|\n/).filter(Boolean)
			expect(workers.length).toBe(2)
			expect(workers[0]).not.toBe(workers[1])
			const evidence = recorded.seal.files.find((file) => file.path.endsWith('evidence.jsonl'))
			if (evidence === undefined) throw new Error('Missing evidence measurement')
			scratch.write(
				'journal-measurement.json',
				JSON.stringify({ sidecar: history.file.bytes, evidence: evidence.bytes }),
			)
			process.stdout.write(
				`Exchange measurement: sidecar=${history.file.bytes} evidence=${evidence.bytes}\n`,
			)
			expect(history.file.bytes).toBeGreaterThan(0)
			const validations = scratch.read('validations.log')
			const sidecar = `recorded/execution/${history.file.path}`
			const retained = scratch.read(sidecar)
			if (retained === undefined) throw new Error('Missing retained sidecar')
			scratch.remove(sidecar)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						'missing-sidecar',
						'--replay',
						original,
						'--prefix',
						JSON.stringify({ [trial.id]: history.exchanges.length }),
						'--offline',
						'true',
					],
					new AbortController().signal,
				),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			expect(scratch.read('validations.log')).toBe(validations)
			scratch.write(
				sidecar,
				Buffer.from(
					mutateStudyExchangeRows(readStudyExchangeRows(Buffer.from(retained)), 'reversed'),
				).toString(),
			)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						'reordered',
						'--replay',
						original,
						'--prefix',
						JSON.stringify({ [trial.id]: history.exchanges.length }),
						'--offline',
						'true',
					],
					new AbortController().signal,
				),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			expect(scratch.read('validations.log')).toBe(validations)
			scratch.write(sidecar, retained)
			const declaration = scratch.read('studies/assessment/study.json')
			if (declaration === undefined) throw new Error('Missing study declaration')
			const definition = parseJSON(declaration)
			if (!isRecord(definition)) throw new Error('Invalid study declaration')
			scratch.write(
				'studies/assessment/study.json',
				JSON.stringify({ ...definition, purpose: 'mechanism' }),
			)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						'changed-declaration',
						'--replay',
						original,
						'--prefix',
						JSON.stringify({ [trial.id]: history.exchanges.length }),
						'--offline',
						'true',
					],
					new AbortController().signal,
				),
			).rejects.toMatchObject({ code: 'CONFIG' })
			expect(scratch.read('validations.log')).toBe(validations)
			scratch.write('studies/assessment/study.json', declaration)
			const checked = await command.execute(
				['check', 'assessment', '--profile', 'offline'],
				new AbortController().signal,
			)
			if (!isRecord(checked) || typeof checked.fingerprint !== 'string')
				throw new Error('Missing checked fingerprint')
			const checkedValidations = scratch.read('validations.log')
			scratch.write(
				'studies/files/profiles/offline.json',
				JSON.stringify({
					...offline,
					bounds: { ...offline.bounds, request: { ...offline.bounds.request, duration: 4001 } },
				}),
			)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--profile',
						'offline',
						'--out',
						'changed-bounds',
						'--expected',
						checked.fingerprint,
						'--replay',
						original,
						'--prefix',
						JSON.stringify({ [trial.id]: history.exchanges.length }),
						'--offline',
						'true',
					],
					new AbortController().signal,
				),
			).rejects.toThrow(/bounds or declaration changed after check/)
			expect(scratch.read('validations.log')).toBe(checkedValidations)
			scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({ ...profile, settings: {} }),
			)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						'refused',
						'--replay',
						original,
						'--prefix',
						JSON.stringify({ [trial.id]: history.exchanges.length }),
						'--offline',
						'true',
					],
					new AbortController().signal,
				),
			).rejects.toThrow(/Recording requires/)
			expect(scratch.read('validations.log')).toBe(checkedValidations)
			expect(server.requests.length).toBe(before)
			expect(scratch.has('missing-sidecar')).toBe(false)
			expect(scratch.has('reordered')).toBe(false)
			expect(scratch.has('changed-declaration')).toBe(false)
			expect(scratch.has('changed-bounds')).toBe(false)
			expect(scratch.has('refused')).toBe(false)
		} finally {
			await server.destroy()
			library.destroy()
			scratch.destroy()
		}
	}, 120000)
})

describe('selection', () => {
	it('`selection` selects one trial of two', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const output = join(scratch.path, 'selected')
			const rubric = join(scratch.path, 'studies', 'selection', 'rubric.json')
			const tracked = hashStudyBytes(
				Buffer.from(requireValue(scratch.read(STUDY_SELECTION_RUBRIC))),
			)
			await expect(
				command.execute(['execute', 'selection', '--trial', 'r1-s1-a2', '--out', output], signal),
			).resolves.toMatchObject({ status: 'completed' })
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('One-trial selection did not seal')
			expect(result.manifest.schedule.map((trial) => trial.id)).toEqual(['r1-s1-a2'])
			expect(result.manifest.selection).toEqual({ trial: 'r1-s1-a2' })
			expect(result.attempts.map((attempt) => attempt.trial.id)).toEqual(['r1-s1-a2'])
			expect(readStudySelectionOpens(scratch)).toEqual([{ trial: 'r1-s1-a2', seed: null }])
			const graded = await command.execute(['grade', output, '--rubric', rubric], signal)
			if (!isRecord(graded) || typeof graded.assessment !== 'string')
				throw new Error('Missing one-trial grading')
			const record = parseJSON(
				requireValue(scratch.read(`selected/grades/${graded.assessment}/grading.json`)),
			)
			expect(record).toMatchObject({ rubric: tracked })
			expect(record).not.toHaveProperty('unselected')
			const reported = await command.execute(
				['report', output, '--assessment', graded.assessment],
				signal,
			)
			if (
				!isRecord(reported) ||
				!isRecord(reported.report) ||
				!isArray(reported.report.scores) ||
				!isArray(reported.report.repetitions)
			)
				throw new Error('Missing one-trial report')
			expect(reported.report).toMatchObject({
				selection: { trial: 'r1-s1-a2' },
				population: 'Selected segment of the declared trial and criterion horizon',
				scores: [{ arm: 'large', total: 8, achieved: 8, unknown: 0, lower: 1, upper: 1 }],
				repetitions: [{ repetition: 0, arms: [{ arm: 'large', total: 8, achieved: 8 }] }],
			})
			expect(reported.report.scores).toHaveLength(1)
			const rows = [
				...reported.report.scores,
				...reported.report.repetitions.flatMap((repetition) =>
					isRecord(repetition) && isArray(repetition.arms) ? repetition.arms : [],
				),
			]
			const records = rows.flatMap((row) => (isRecord(row) ? [row] : []))
			expect(records).toHaveLength(2)
			const readings = records.flatMap((row) => STUDY_SELECTION_NUMBERS.map((key) => row[key]))
			expect(readings).toHaveLength(16)
			expect(readings.every(Number.isFinite)).toBe(true)
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`selection` selects a goal range', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const output = join(scratch.path, 'ranged')
			const rubric = join(scratch.path, 'studies', 'selection', 'rubric.json')
			const tracked = hashStudyBytes(
				Buffer.from(requireValue(scratch.read(STUDY_SELECTION_RUBRIC))),
			)
			const checked = await command.execute(['check', 'selection'], signal)
			if (!isRecord(checked) || !isRecord(checked.identity))
				throw new Error('Missing selection-free check')
			await expect(
				command.execute(['execute', 'selection', '--goals', 'g3..g5', '--out', output], signal),
			).resolves.toMatchObject({ status: 'completed' })
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('Goal range did not seal')
			expect(result.manifest.selection).toEqual({ goals: { first: 'g3', last: 'g5' } })
			expect(result.manifest.identity.fixtures).toBe(checked.identity.fixtures)
			expect(
				result.manifest.scenarios.map((scenario) => scenario.goals.map((goal) => goal.id)),
			).toEqual([['g3', 'g4', 'g5']])
			expect(
				result.attempts.flatMap((attempt) =>
					attempt.observations.map((observation) => [attempt.trial.id, observation.goal]),
				),
			).toEqual([
				['r1-s1-a1', 'g3'],
				['r1-s1-a1', 'g4'],
				['r1-s1-a1', 'g5'],
				['r1-s1-a2', 'g3'],
				['r1-s1-a2', 'g4'],
				['r1-s1-a2', 'g5'],
			])
			const graded = await command.execute(['grade', output, '--rubric', rubric], signal)
			if (!isRecord(graded) || typeof graded.assessment !== 'string')
				throw new Error('Missing goal-range grading')
			const directory = `ranged/grades/${graded.assessment}`
			const record = parseJSON(requireValue(scratch.read(`${directory}/grading.json`)))
			if (!isRecord(record) || typeof record.rubric !== 'string')
				throw new Error('Missing goal-range grading record')
			expect(record.rubric).not.toBe(tracked)
			const unselected = ['first-g1', 'first-g2', 'first-g6', 'first-g7', 'first-g8']
			expect(record.unselected).toEqual(unselected)
			const projected = parseJSON(
				requireValue(scratch.read(`${directory}/${record.rubric}.rubric.json`)),
			)
			expect(projected).toMatchObject({
				criteria: [{ id: 'first-g3' }, { id: 'first-g4' }, { id: 'first-g5' }],
			})
			const reported = await command.execute(
				['report', output, '--assessment', graded.assessment],
				signal,
			)
			expect(reported).toMatchObject({
				report: {
					selection: { goals: { first: 'g3', last: 'g5' } },
					unselected,
					scores: [
						{ arm: 'small', total: 3, achieved: 3 },
						{ arm: 'large', total: 3, achieved: 3 },
					],
					operations: { goals: { scheduled: 6, executed: 6, unexecuted: 0 } },
				},
			})
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`selection` applies a seed from a sealed result', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const source = join(scratch.path, 'source')
			const output = join(scratch.path, 'seeded')
			const rubric = join(scratch.path, 'studies', 'selection', 'rubric.json')
			await command.execute(['execute', 'selection', '--out', source], signal)
			const sealed = await readStudyResult(source)
			if (sealed.status !== 'sealed') throw new Error('Seed source did not seal')
			const selectors = ['--trial', 'r1-s1-a1', '--goals', 'g3..g5']
			const seed = ['--seed', `${source}:r1-s1-a1:g2`]
			await expect(
				command.execute(['execute', 'selection', ...selectors, ...seed, '--out', output], signal),
			).resolves.toMatchObject({ status: 'completed' })
			expect(readStudySelectionOpens(scratch)).toEqual([
				{ trial: 'r1-s1-a1', seed: null },
				{ trial: 'r1-s1-a2', seed: null },
				{ trial: 'r1-s1-a1', seed: { trial: 'r1-s1-a1', goal: 'g2' } },
			])
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('Seeded selection did not seal')
			expect(result.manifest.selection).toEqual({
				trial: 'r1-s1-a1',
				goals: { first: 'g3', last: 'g5' },
				seed: {
					result: sealed.manifest.id,
					seal: sealed.seal.id,
					trial: 'r1-s1-a1',
					goal: 'g2',
					digest: createHash('sha256').update(STUDY_SELECTION_ROW).digest('hex'),
				},
			})
			const graded = await command.execute(['grade', output, '--rubric', rubric], signal)
			if (!isRecord(graded) || typeof graded.assessment !== 'string')
				throw new Error('Missing seeded grading')
			const reported = await command.execute(
				['report', output, '--assessment', graded.assessment],
				signal,
			)
			expect(reported).toMatchObject({
				report: {
					selection: { trial: 'r1-s1-a1', seed: { result: sealed.manifest.id, goal: 'g2' } },
					scores: [{ arm: 'small', total: 3, achieved: 3 }],
				},
			})
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`selection` applies a seed on a one-trial schedule', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const source = join(scratch.path, 'source')
			const output = join(scratch.path, 'seeded')
			const seed = ['--seed', `${source}:r1-s1-a1:g2`]
			await command.execute(['execute', 'selection', '--out', source], signal)
			await expect(
				command.execute(['execute', 'selection', ...seed, '--out', output], signal),
			).resolves.toMatchObject({ status: 'completed' })
			expect(readStudySelectionOpens(scratch)).toEqual([
				{ trial: 'r1-s1-a1', seed: null },
				{ trial: 'r1-s1-a1', seed: { trial: 'r1-s1-a1', goal: 'g2' } },
			])
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('One-trial seed did not seal')
			expect(result.manifest.schedule.map((trial) => trial.id)).toEqual(['r1-s1-a1'])
			expect(result.manifest.selection).toMatchObject({ seed: { trial: 'r1-s1-a1', goal: 'g2' } })
			expect(result.manifest.selection).not.toHaveProperty('trial')
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`selection` reports refusals before any request', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const sealed = join(scratch.path, 'source')
			const other = join(scratch.path, 'other')
			const tampered = join(scratch.path, 'tampered')
			const unsealed = join(scratch.path, 'unsealed')
			await command.execute(['execute', 'selection', '--out', sealed], signal)
			await command.execute(['execute', 'selection', '--trial', 'r1-s1-a1', '--out', other], signal)
			cpSync(sealed, tampered, { recursive: true })
			cpSync(sealed, unsealed, { recursive: true })
			appendFileSync(join(tampered, 'execution', 'trials', 'r1-s1-a1', 'evidence.jsonl'), '\n')
			rmSync(join(unsealed, 'seal.json'))
			const seed = ['--seed', `${sealed}:r1-s1-a1:g2`]
			const checked = await command.execute(
				['check', 'selection', '--trial', 'r1-s1-a1', ...seed],
				signal,
			)
			if (!isRecord(checked) || typeof checked.fingerprint !== 'string')
				throw new Error('Missing seeded check')
			const opened = readStudySelectionOpens(scratch)
			expect(opened).toHaveLength(3)
			const refusals = buildStudySelectionRefusals(
				{ sealed, tampered, unsealed, other },
				checked.fingerprint,
			)
			for (const [index, refusal] of refusals.entries()) {
				const output = join(scratch.path, `refused-${index}`)
				await expect(
					command.execute(['execute', 'selection', ...refusal.tokens, '--out', output], signal),
				).rejects.toMatchObject({ code: refusal.code })
				expect(scratch.has(`refused-${index}`)).toBe(false)
			}
			expect(readStudySelectionOpens(scratch)).toEqual(opened)
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`selection` binds the selection in check', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const source = join(scratch.path, 'source')
			const destination = join(scratch.path, 'frozen')
			const seed = ['--seed', `${source}:r1-s1-a1:g2`]
			await command.execute(['execute', 'selection', '--out', source], signal)
			const plain = await command.execute(['check', 'selection'], signal)
			const trial = await command.execute(['check', 'selection', '--trial', 'r1-s1-a2'], signal)
			const goals = await command.execute(['check', 'selection', '--goals', 'g2..g4'], signal)
			const seeded = await command.execute(
				['check', 'selection', '--trial', 'r1-s1-a2', ...seed],
				signal,
			)
			if (
				!isRecord(plain) ||
				!isRecord(trial) ||
				!isRecord(goals) ||
				!isRecord(seeded) ||
				!isArray(trial.next) ||
				!isArray(goals.next) ||
				!isArray(seeded.next)
			)
				throw new Error('Missing selection checks')
			expect(
				new Set([plain.fingerprint, trial.fingerprint, goals.fingerprint, seeded.fingerprint]).size,
			).toBe(4)
			expect(plain).not.toHaveProperty('selection')
			expect(trial).toMatchObject({
				selection: { trial: 'r1-s1-a2' },
				schedule: [{ id: 'r1-s1-a2' }],
			})
			expect(goals).toMatchObject({ selection: { goals: { first: 'g2', last: 'g4' } } })
			expect(parseStudyArguments(trial.next.map(String))).toMatchObject({
				command: 'execute',
				trial: 'r1-s1-a2',
				expected: trial.fingerprint,
			})
			expect(parseStudyArguments(goals.next.map(String))).toMatchObject({
				goals: { first: 'g2', last: 'g4' },
				expected: goals.fingerprint,
			})
			expect(parseStudyArguments(seeded.next.map(String))).toMatchObject({
				trial: 'r1-s1-a2',
				seed: { result: resolve(source), trial: 'r1-s1-a1', goal: 'g2' },
				expected: seeded.fingerprint,
			})
			const frozen = await command.execute(
				['freeze', 'selection', '--profile', 'local', '--to', destination],
				signal,
			)
			const closed = await command.execute(['check', 'selection', '--closure', destination], signal)
			const selected = await command.execute(
				['check', 'selection', '--closure', destination, '--trial', 'r1-s1-a2'],
				signal,
			)
			if (!isRecord(frozen) || !isRecord(closed) || !isRecord(selected))
				throw new Error('Missing closure checks')
			expect(closed.fingerprint).toBe(frozen.fingerprint)
			expect(selected.fingerprint).not.toBe(frozen.fingerprint)
			expect(selected).toMatchObject({ selection: { trial: 'r1-s1-a2' } })
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`closure` reads through its own entry and refuses the live one', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const destination = join(scratch.path, 'frozen')
			const output = join(scratch.path, 'closed')
			await command.execute(
				['freeze', 'selection', '--profile', 'local', '--to', destination],
				signal,
			)
			await expect(
				command.execute(
					['execute', 'selection', '--closure', destination, '--out', output],
					signal,
				),
			).resolves.toMatchObject({ status: 'completed' })
			const closure = readStudyClosure(destination)
			const rubric = join(closure.root, 'studies', 'selection', 'rubric.json')
			// The live runtime gains a dependency the closure's relocated roots cannot hold.
			scratch.write(
				'runtime/node_modules/fixture-dependency/package.json',
				'{"name":"fixture-dependency","version":"1.0.0","type":"module"}',
			)
			scratch.write(
				'runtime/package.json',
				JSON.stringify({
					name: '@orkestrel/study',
					version: '0.0.0-runtime',
					type: 'module',
					dependencies: { 'fixture-dependency': '1.0.0' },
				}),
			)
			for (const operation of [
				['grade', output, '--rubric', rubric],
				['progress', output],
			]) {
				await expect(command.execute(operation, signal)).rejects.toMatchObject({
					code: 'CONFIG',
					message: expect.stringContaining('resolve against this working root'),
				})
			}
			const own = new StudyCommand({ root: closure.root, entry: closure.entry })
			await expect(own.execute(['progress', output], signal)).resolves.toMatchObject({
				command: 'progress',
			})
			await expect(
				own.execute(['grade', output, '--rubric', rubric], signal),
			).resolves.toMatchObject({ command: 'grade' })
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`closure` lands a freeze inside a consumer root outside what it copies, and refuses a missing parent', async () => {
		const scratch = createStudyConsumer((consumer) => {
			writeStudySelectionConsumer(consumer, ['small', 'large'])
			consumer.write(
				'package.json',
				JSON.stringify({ name: 'root-consumer', version: '1.0.0', type: 'module' }),
			)
			consumer.write('dist/index.js', 'export const consumer = true\n')
			const profile = parseJSON(requireValue(consumer.read(STUDY_SELECTION_PROFILE)))
			if (!isRecord(profile) || !isArray(profile.roots)) throw new Error('Missing profile roots')
			consumer.write(
				STUDY_SELECTION_PROFILE,
				JSON.stringify({ ...profile, roots: [consumer.path, ...profile.roots] }),
			)
		})
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const freeze = ['freeze', 'selection', '--profile', 'local', '--to']
			const destination = join(scratch.path, 'closures', 'absent')
			await expect(command.execute([...freeze, destination], signal)).rejects.toMatchObject({
				code: 'PARENT',
				message: `Artifact destination parent is missing: ${join(scratch.path, 'closures')}`,
			})
			await expect(
				command.execute([...freeze, join(scratch.path, 'dist', 'frozen')], signal),
			).rejects.toMatchObject({ code: 'OVERLAP' })
			scratch.ensure('closures')
			const frozen = await command.execute([...freeze, destination], signal)
			const checked = await command.execute(
				['check', 'selection', '--closure', destination],
				signal,
			)
			if (!isRecord(frozen) || !isRecord(checked)) throw new Error('Missing closure check')
			expect(checked.fingerprint).toBe(frozen.fingerprint)
			expect(
				readStudyClosure(destination).closure.members.some(({ key }) =>
					key.startsWith('closures/'),
				),
			).toBe(false)
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`closure` freezes, selects, writes, and reads forward-slash absolute paths as canonical, and still refuses a traversal', async () => {
		const scratch = createStudyConsumer((consumer) =>
			writeStudySelectionConsumer(consumer, ['small', 'large']),
		)
		const signal = new AbortController().signal
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const destination = join(scratch.path, 'frozen')
			const output = join(scratch.path, 'closed')
			// On a host whose separator is a backslash these are the forward-slash spellings; elsewhere they equal the canonical paths.
			const frozen = destination.split(sep).join('/')
			const written = output.split(sep).join('/')
			const freeze = ['freeze', 'selection', '--profile', 'local', '--to']
			await expect(
				command.execute(
					[...freeze, `${scratch.path.split(sep).join('/')}/closed/../frozen`],
					signal,
				),
			).rejects.toMatchObject({ code: 'TRAVERSAL' })
			const closed = await command.execute([...freeze, frozen], signal)
			if (!isRecord(closed)) throw new Error('Missing freeze')
			expect(closed).toMatchObject({ command: 'freeze', path: destination })
			const checked = await command.execute(['check', 'selection', '--closure', frozen], signal)
			if (!isRecord(checked)) throw new Error('Missing closure check')
			expect(checked.fingerprint).toBe(closed.fingerprint)
			await expect(
				command.execute(['execute', 'selection', '--closure', frozen, '--out', written], signal),
			).resolves.toMatchObject({ status: 'completed', path: output })
			const closure = readStudyClosure(destination)
			await expect(
				new StudyCommand({ root: closure.root, entry: closure.entry }).execute(
					['progress', written],
					signal,
				),
			).resolves.toMatchObject({ command: 'progress' })
		} finally {
			scratch.destroy()
		}
	}, 240000)

	it('`selection` replays a selected study', async () => {
		const scratch = createStudyConsumer()
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const server = await createOllamaFixture({
			...STUDY_OLLAMA_FIXTURE,
			reply: createOllamaReply(),
		})
		const signal = new AbortController().signal
		try {
			const subject = await buildStudyLibrary(
				library,
				resolve('src/server/ollama/StudyOllamaTransport.ts'),
			)
			writeStudyRecordingConsumer(scratch, server.url, subject, true)
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const recorded = join(scratch.path, 'recorded')
			const goals = ['--goals', 'write..write']
			await expect(
				command.execute(['execute', 'assessment', ...goals, '--out', recorded], signal),
			).resolves.toMatchObject({ status: 'completed' })
			const source = await readStudyResult(recorded)
			if (source.status !== 'sealed') throw new Error('Goal-range recording did not seal')
			expect(source.manifest.selection).toEqual({ goals: { first: 'write', last: 'write' } })
			const trial = requireValue(source.manifest.schedule[0])
			const history = await readStudyExchanges(source, trial.id)
			const replay = [
				'--replay',
				recorded,
				'--prefix',
				JSON.stringify({ [trial.id]: history.completion.count }),
				'--offline',
				'true',
			]
			const offline = join(scratch.path, 'offline')
			const before = server.requests.length
			const started = performance.now()
			await expect(
				command.execute(['execute', 'assessment', ...goals, '--out', offline, ...replay], signal),
			).resolves.toMatchObject({ status: 'completed' })
			process.stdout.write(
				`Selection replay measurement: ${Math.round(performance.now() - started)} ms\n`,
			)
			const replayed = await readStudyResult(offline)
			if (replayed.status !== 'sealed') throw new Error('Goal-range replay did not seal')
			expect(replayed.manifest.selection).toEqual(source.manifest.selection)
			expect(
				replayed.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			).toEqual(
				source.attempts.flatMap((attempt) => attempt.observations.map((goal) => goal.product)),
			)
			const checked = await command.execute(['check', 'assessment', ...goals], signal)
			if (!isRecord(checked) || typeof checked.fingerprint !== 'string')
				throw new Error('Missing goal-range check')
			const pinned = ['--expected', checked.fingerprint, '--out', join(scratch.path, 'pinned')]
			await expect(
				command.execute(['execute', 'assessment', ...goals, ...pinned, ...replay], signal),
			).resolves.toMatchObject({ status: 'completed' })
			expect(server.requests.length).toBe(before)
			const workers = scratch.read('workers.log')
			const variant = ['--goals', 'write..recall', '--out', join(scratch.path, 'differing')]
			await expect(
				command.execute(['execute', 'assessment', ...variant, ...replay], signal),
			).rejects.toMatchObject({ code: 'CONFIG' })
			expect(scratch.read('workers.log')).toBe(workers)
			expect(scratch.has('differing')).toBe(false)
		} finally {
			await server.destroy()
			library.destroy()
			scratch.destroy()
		}
	}, 240000)
})

describe('grading', () => {
	it('`grade` keeps two identities over an unchanged seal for one sealed result under two rubrics, and keeps one for one rubric twice', async () => {
		const scratch = createStudyConsumer()
		const signal = new AbortController().signal
		try {
			scratch.write(STUDY_STRICT_RUBRIC_PATH, JSON.stringify(STUDY_STRICT_RUBRIC))
			const rubric = 'studies/assessment/rubric.json'
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			const output = join(scratch.path, 'graded')
			await expect(
				command.execute(['execute', 'assessment', '--out', output], signal),
			).resolves.toMatchObject({ status: 'completed' })
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('Graded execution did not seal')
			const before = readStudySealDigests(result)
			const first = await command.execute(['grade', output, '--rubric', rubric], signal)
			const second = await command.execute(
				['grade', output, '--rubric', STUDY_STRICT_RUBRIC_PATH],
				signal,
			)
			if (!isRecord(first) || typeof first.assessment !== 'string')
				throw new Error('Missing first grading')
			if (!isRecord(second) || typeof second.assessment !== 'string')
				throw new Error('Missing second grading')
			expect(second.assessment).not.toBe(first.assessment)
			for (const [assessment, path] of [
				[first.assessment, rubric],
				[second.assessment, STUDY_STRICT_RUBRIC_PATH],
			] as const)
				expect(
					parseJSON(requireValue(scratch.read(`graded/grades/${assessment}/grading.json`))),
				).toMatchObject({
					result: result.seal.id,
					rubric: hashStudyBytes(requireValue(scratch.read(path))),
				})
			await expect(
				command.execute(['report', output, '--assessment', first.assessment], signal),
			).resolves.toMatchObject({
				command: 'report',
				assessment: first.assessment,
				report: { scores: [{ total: 2, achieved: 1, unsuccessful: 0, unknown: 1, critical: 0 }] },
			})
			await expect(
				command.execute(['report', output, '--assessment', second.assessment], signal),
			).resolves.toMatchObject({
				command: 'report',
				assessment: second.assessment,
				report: { scores: [{ total: 3, achieved: 2, unsuccessful: 1, unknown: 0, critical: 1 }] },
			})
			const reread = await readStudyResult(output)
			if (reread.status !== 'sealed') throw new Error('Graded execution lost its seal')
			expect(reread.seal.id).toBe(result.seal.id)
			expect(before.length).toBeGreaterThan(0)
			expect(readStudySealDigests(reread)).toEqual(before)
			const again = await command.execute(['grade', output, '--rubric', rubric], signal)
			expect(again).toMatchObject({ assessment: first.assessment })
		} finally {
			scratch.destroy()
		}
	}, 240000)
})

describe('report readings', () => {
	it('`report` states the keyed replay source by id under tmp/studies, or absent when none sits there', async () => {
		const scratch = createScratch()
		const signal = new AbortController().signal
		try {
			const command = new StudyCommand({ root: scratch.path, entry: join(scratch.path, 'main.js') })
			const rubric = buildStudyRubric()
			const original = buildCompactCustodyManifest()
			mkdirSync(join(scratch.path, 'tmp', 'studies'), { recursive: true })
			const source = await retainStudyFixture(
				join(scratch.path, 'tmp', 'studies', original.id),
				original,
				STUDY_SOURCE_ROWS,
			)
			const keyed = {
				result: source.manifest.id,
				seal: source.seal.id,
				identity: source.manifest.identity,
				roles: ['agent', 'judge', 'triage'],
				offline: true,
			} as const
			const host = { platform: 'linux', architecture: 'x64' }
			const replays = [
				{ directory: 'replay', keyed },
				{ directory: 'orphan', keyed: { ...keyed, result: 'c'.repeat(64) } },
			]
			const reports = []
			for (const replay of replays) {
				const result = await retainStudyFixture(
					join(scratch.path, replay.directory),
					{ ...buildCompactCustodyManifest(), id: 'b'.repeat(64), host, keyed: replay.keyed },
					[buildStudyWireRow('agent', 0.5)],
				)
				const assessment = await new StudyAssessmentStore({
					result,
					rubric: encodeStudyJSON(rubric),
				}).write(buildCustodyAssessment(result, rubric))
				reports.push(
					await command.execute(['report', result.directory, '--assessment', assessment], signal),
				)
			}
			const [found, absent] = reports
			expect(found).toMatchObject({
				report: {
					setup: { ...host, models: [], roles: [{ role: 'agent', calls: 2, duration: 1 }] },
					source: {
						result: original.id,
						seal: source.seal.id,
						duration: 0,
						roles: [
							{ role: 'agent', calls: 4, duration: 6001.5 },
							{ role: 'judge', calls: 2, duration: 600 },
							{ role: 'triage', calls: 2, duration: 80 },
						],
					},
				},
				labels: { status: 'absent' },
			})
			expect(isRecord(found) && isRecord(found.report) ? found.report.setup : undefined).toEqual({
				...host,
				models: [],
				roles: [{ role: 'agent', calls: 2, duration: 1 }],
			})
			expect(
				isRecord(absent) && isRecord(absent.report) ? absent.report.source : undefined,
			).toEqual({ result: 'c'.repeat(64), seal: source.seal.id, status: 'absent' })
		} finally {
			scratch.destroy()
		}
	}, 60000)
})

describe('history', () => {
	it('`history` lists the results of one identity in creation order with each difference from the preceding result, their spread, and the last wall time as the estimate', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const directory = join(scratch.path, 'tmp', 'studies', 'runs')
			await writeStudyHistoryFixture(directory)
			const [early, , later, last] = STUDY_HISTORY_RUNS
			const command = new StudyCommand({
				root: scratch.path,
				entry: join(scratch.path, 'absent.js'),
			})
			const history = await command.execute(['history', 'runs'], new AbortController().signal)
			expect(history).toMatchObject({
				command: 'history',
				directory,
				identities: [
					{
						identity: { agent: '1'.repeat(64) },
						results: [
							{
								result: early?.result,
								path: join(directory, 'early'),
								created: early?.created,
								cost: buildStudyCostFixture(2000, [{ role: 'agent', calls: 4, duration: 1200 }]),
							},
							{
								result: later?.result,
								path: join(directory, 'later'),
								created: later?.created,
								cost: buildStudyCostFixture(3000, [
									{ role: 'agent', calls: 6, duration: 1800 },
									{ role: 'judge', calls: 2, duration: 200 },
								]),
								difference: buildStudyCostFixture(1000, [
									{ role: 'agent', calls: 2, duration: 600 },
									{ role: 'judge', calls: 2, duration: 200 },
								]),
							},
							{
								result: last?.result,
								path: join(directory, 'last'),
								created: last?.created,
								cost: buildStudyCostFixture(2400, [{ role: 'agent', calls: 4, duration: 1400 }]),
								difference: buildStudyCostFixture(-600, [
									{ role: 'agent', calls: -2, duration: -400 },
									{ role: 'judge', calls: -2, duration: -200 },
								]),
							},
						],
						spread: buildStudySpreadFixture({ minimum: 2000, median: 2400, maximum: 3000 }, [
							{
								role: 'agent',
								calls: { minimum: 4, median: 4, maximum: 6 },
								duration: { minimum: 1200, median: 1400, maximum: 1800 },
							},
							{
								role: 'judge',
								calls: { minimum: 0, median: 0, maximum: 2 },
								duration: { minimum: 0, median: 0, maximum: 200 },
							},
						]),
						estimate: 2400,
					},
					{ identity: { agent: '2'.repeat(64) } },
				],
			})
			expect(history).not.toHaveProperty(['identities', 0, 'results', 0, 'difference'])
		} finally {
			scratch.destroy()
		}
	})

	it('`history` groups the results of two identities apart, each under its own fingerprint', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const directory = join(scratch.path, 'tmp', 'studies', 'runs')
			await writeStudyHistoryFixture(directory)
			const other = STUDY_HISTORY_RUNS[1]
			const command = new StudyCommand({
				root: scratch.path,
				entry: join(scratch.path, 'absent.js'),
			})
			const history = await command.execute(
				['history', 'tmp/studies/runs'],
				new AbortController().signal,
			)
			const identities = isRecord(history) && isArray(history.identities) ? history.identities : []
			const fingerprints = identities.map((entry) =>
				isRecord(entry) ? entry.fingerprint : undefined,
			)
			expect(fingerprints).toEqual([
				expect.stringMatching(/^[a-f0-9]{64}$/),
				expect.stringMatching(/^[a-f0-9]{64}$/),
			])
			expect(new Set(fingerprints).size).toBe(2)
			expect(identities[1]).toMatchObject({
				identity: { agent: '2'.repeat(64) },
				results: [
					{
						result: other?.result,
						path: join(directory, 'other'),
						cost: buildStudyCostFixture(800, [{ role: 'agent', calls: 2, duration: 600 }]),
					},
				],
				estimate: 800,
			})
			expect(identities[1]).not.toHaveProperty('spread')
			expect(identities[1]).not.toHaveProperty(['results', 0, 'difference'])
		} finally {
			scratch.destroy()
		}
	})

	it('`history` skips and counts an unsealed result, refuses a directory that holds no result by path, passes over a file, and writes nothing', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const directory = join(scratch.path, 'runs')
			await writeStudyHistoryFixture(directory)
			const before = readInventory(directory, readdirSync(directory))
			const command = new StudyCommand({
				root: scratch.path,
				entry: join(scratch.path, 'absent.js'),
			})
			const history = await command.execute(['history', directory], new AbortController().signal)
			expect(history).toMatchObject({
				directory,
				unsealed: [join(directory, STUDY_HISTORY_EXTRAS.unsealed)],
				refused: [
					{
						path: join(directory, STUDY_HISTORY_EXTRAS.refused),
						message: 'Result contains an unknown path',
					},
				],
			})
			const identities = isRecord(history) && isArray(history.identities) ? history.identities : []
			expect(
				identities.flatMap((entry) =>
					isRecord(entry) && isArray(entry.results) ? entry.results : [],
				),
			).toHaveLength(STUDY_HISTORY_RUNS.length)
			expect(JSON.stringify(history)).not.toContain(STUDY_HISTORY_EXTRAS.file)
			expect(readInventory(directory, readdirSync(directory))).toEqual(before)
		} finally {
			scratch.destroy()
		}
	})

	it('`history` refuses a missing directory with CUSTODY and names the selector', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const command = new StudyCommand({
				root: scratch.path,
				entry: join(scratch.path, 'absent.js'),
			})
			await expect(
				command.execute(['history', 'absent'], new AbortController().signal),
			).rejects.toMatchObject({ code: 'CUSTODY', message: 'Selected directory is missing: absent' })
		} finally {
			scratch.destroy()
		}
	})
})

describe('pillar D observability and live progress', () => {
	it('refuses --trace inside the result directory with CONFIG before creating custody and writes external trace outside', async () => {
		const scratch = createStudyConsumer()
		const signal = new AbortController().signal
		const stdoutLines: string[] = []
		const stderrLines: string[] = []
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({
				root: scratch.path,
				entry,
				stdout: { write: (text) => (stdoutLines.push(text), true) },
				stderr: { write: (text) => (stderrLines.push(text), true) },
			})
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--out',
						'tmp/studies/inside',
						'--trace',
						'tmp/studies/inside/trace.ndjson',
					],
					signal,
				),
			).rejects.toMatchObject({ code: 'CONFIG' })
			expect(scratch.has('tmp/studies/inside')).toBe(false)

			const cli = new StudyCLI({ root: scratch.path, entry })
			expect(
				await cli.execute([
					'execute',
					'assessment',
					'--out',
					'tmp/studies/Inside',
					'--trace',
					'tmp/studies/Inside/trace.ndjson',
				]),
			).toBe(64)
			expect(scratch.has('tmp/studies/Inside')).toBe(false)

			const traceFile = join(scratch.path, 'external.ndjson')
			const outDir = join(scratch.path, 'sealed-run')
			const executed = await command.execute(
				['execute', 'assessment', '--out', outDir, '--trace', traceFile],
				signal,
			)
			expect(executed).toMatchObject({ status: 'completed', path: outDir })
			const view = await readStudyResult(outDir)
			expect(view.status).toBe('sealed')
			expect(stdoutLines).toEqual([])
			expect(stderrLines.join('')).toContain('[study] start assessment')
			expect(stderrLines.join('')).toContain('[study] done completed=')
			const traceRows = requireValue(scratch.read('external.ndjson'))
				.trim()
				.split('\n')
				.map((line) => JSON.parse(line))
			expect(traceRows.some((row) => isRecord(row) && row.event === 'start')).toBe(true)
			expect(traceRows.some((row) => isRecord(row) && row.event === 'done')).toBe(true)
			expect(JSON.stringify(traceRows)).not.toContain('remember')
		} finally {
			scratch.destroy()
		}
	}, 120000)

	it('refuses Windows case-differing --trace paths inside --out through StudyCLI with exit 64 before creating custody or trace files', async ({
		skip,
	}) => {
		skip(process.platform !== 'win32', 'Case-insensitive path containment applies on Windows hosts')
		const scratch = createStudyConsumer()
		try {
			const entry = await buildStudyCLI(scratch)
			const cli = new StudyCLI({ root: scratch.path, entry })
			expect(
				await cli.execute([
					'execute',
					'assessment',
					'--out',
					'tmp/studies/Run1',
					'--trace',
					'tmp/studies/run1',
				]),
			).toBe(64)
			expect(scratch.has('tmp/studies/Run1')).toBe(false)
			expect(scratch.has('tmp/studies/run1')).toBe(false)
			expect(
				await cli.execute([
					'execute',
					'assessment',
					'--out',
					'tmp/studies/Run2',
					'--trace',
					'tmp/studies/run2/trace.ndjson',
				]),
			).toBe(64)
			expect(scratch.has('tmp/studies/Run2')).toBe(false)
			expect(scratch.has('tmp/studies/run2')).toBe(false)
		} finally {
			scratch.destroy()
		}
	}, 60000)

	it('routes live StudyAgentTrace milestones over StudyWorker IPC to parent stderr while keeping stdout pure JSON and worker stderr clean', async () => {
		const scratch = createStudyConsumer()
		try {
			const entry = await buildStudyCLI(scratch)
			const profile = parseJSON(scratch.read('studies/files/profiles/local.json') ?? '')
			if (!isRecord(profile)) throw new Error('Expected local profile')
			scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({
					...profile,
					agent: resolveStudyEntry('@orkestrel/agent'),
					subject: join(scratch.path, 'runtime', 'dist', 'src', 'server', 'index.js'),
					roots: [
						join(scratch.path, 'runtime'),
						...collectStudyRoots([
							'@orkestrel/agent',
							'@orkestrel/budget',
							'@orkestrel/console',
							'@orkestrel/contract',
							'@orkestrel/emitter',
							'@orkestrel/ndjson',
							'@orkestrel/ollama',
							'@orkestrel/process',
							'@orkestrel/abort',
							'@orkestrel/timeout',
							'@orkestrel/tool',
						]),
					],
				}),
			)
			scratch.write(
				'studies/files/index.ts',
				`export function createStudyAdapter() {
	return {
		validate() {},
		driver({ agent, subject, observer }) {
			return {
				async open() {
					const trace = new subject.StudyAgentTrace({
						runtime: agent,
						observe: true,
						origins: (messages) => messages.map((message) => message.id),
						observer,
					})
					return {
						async execute(goal, context) {
							trace.start(goal.id)
							const ticket = await context.meter.admit({ role: 'agent', tokens: 64, bytes: 256 })
							trace.record(
								{ estimate: 12, projected: 24 },
								{ messages: [{ id: 'm1', role: 'user', content: 'SECRET_PROMPT_TEXT:' + goal.input }] },
							)
							trace.append('saved', { secret: 'SECRET_PROMPT_TEXT', goal: goal.id })
							ticket.finish({ role: 'agent', calls: 1, tokens: 12, bytes: 64, duration: 1 })
							await trace.flush(context.evidence)
							return { value: 'saved:' + goal.input, partial: false }
						},
						async close() {},
					}
				},
			}
		},
		grade() {
			return []
		},
	}
}
`,
			)
			const run = await new StudyInstall({ root: scratch.path, entry }).execute([
				'execute',
				'assessment',
				'--out',
				'tmp/studies/traced',
				'--trace',
				'ipc-trace.ndjson',
			])
			expect(run.code).toBe(0)
			const parsedStdout = JSON.parse(run.stdout)
			expect(run.stdout).toBe(`${JSON.stringify(parsedStdout)}\n`)
			expect(parsedStdout).toMatchObject({ status: 'completed' })
			expect(run.stderr).toContain('[study] r1-s1-a1 write dispatch=1 estimate=12 cost=24')
			expect(run.stderr).toContain('[study] r1-s1-a1 write trace=saved')
			expect(run.stderr).not.toContain('SECRET_PROMPT_TEXT')
			expect(run.stdout).not.toContain('SECRET_PROMPT_TEXT')
			const traceContent = requireValue(scratch.read('ipc-trace.ndjson'))
			expect(traceContent).not.toContain('SECRET_PROMPT_TEXT')
			const traceRows = traceContent
				.trim()
				.split('\n')
				.map((line) => JSON.parse(line))
			expect(
				traceRows.some(
					(row) => isRecord(row) && row.event === 'record' && row.trial === 'r1-s1-a1',
				),
			).toBe(true)
			expect(
				traceRows.some(
					(row) =>
						isRecord(row) &&
						row.event === 'append' &&
						row.trial === 'r1-s1-a1' &&
						row.name === 'saved',
				),
			).toBe(true)
			expect(run.stderr.match(/\[study\] r1-s1-a1 write trace=saved/g)?.length).toBe(1)
		} finally {
			scratch.destroy()
		}
	}, 120000)

	it('follows a live result across partial lines and exits 0 when seal.json arrives', async () => {
		const scratch = createScratch()
		try {
			const manifest = buildCompactCustodyManifest()
			const directory = join(scratch.path, 'live')
			const store = new StudyResultStore({ directory, manifest })
			await store.create()
			const trial = requireValue(manifest.schedule[0])
			const second = requireValue(manifest.schedule[1])
			const sink = await store.start(trial)
			await sink.append({ event: 'note', goal: 'write', value: 'first' })
			const evidencePath = join(directory, 'execution', 'trials', trial.id, 'evidence.jsonl')

			const streamed: string[] = []
			const command = new StudyCommand({
				root: scratch.path,
				entry: join(scratch.path, 'absent.js'),
				stdout: { write: (text) => (streamed.push(text), true) },
			})
			const follow = command.execute(
				['progress', directory, '--follow', '--format', 'ndjson'],
				new AbortController().signal,
			)
			await waitForCondition(
				'initial evidence advance emitted',
				() => streamed.some((line) => line.includes('"event":"evidence"')),
				{ budget: 3000 },
			)
			await appendFile(evidencePath, '{"event":"half","goal":"read",')
			await appendFile(evidencePath, '"value":"second"}\n')
			await store.finish(buildCustodyAttempt(manifest, trial))
			const secondSink = await store.start(second)
			await secondSink.append({ event: 'done', goal: 'read', value: 'third' })
			await store.finish(buildCustodyAttempt(manifest, second))
			await store.seal()

			await expect(follow).resolves.toBeUndefined()
			const parsed = streamed
				.join('')
				.trim()
				.split('\n')
				.map((line) => JSON.parse(line))
			expect(
				parsed.some((row) => isRecord(row) && row.event === 'evidence' && row.name === 'half'),
			).toBe(true)
			expect(
				parsed.some((row) => isRecord(row) && row.event === 'trial' && row.ended === true),
			).toBe(true)
			expect(parsed.at(-1)).toEqual({ event: 'seal', id: manifest.id, sealed: true })
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('pauses execution cleanly on --budget, persists completed trials, resumes without re-execution, and seals', async () => {
		const scratch = createStudyConsumer()
		try {
			const entry = await buildStudyCLI(scratch)
			const definition = parseJSON(scratch.read('studies/assessment/study.json') ?? '')
			if (!isRecord(definition)) throw new Error('Expected study definition')
			scratch.write(
				'studies/assessment/study.json',
				JSON.stringify({ ...definition, order: [['small'], ['small']] }),
			)
			scratch.write(
				'studies/files/index.ts',
				`import { appendFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
export function createStudyAdapter() {
	return {
		validate() {},
		driver(options) {
			return {
				async open(trial) {
					return {
						async execute(goal, context) {
							appendFileSync(${JSON.stringify(join(scratch.path, 'executed.log'))}, trial.id + '\\n')
							await delay(60)
							const ticket = await context.meter.admit({ role: 'tool', tokens: 1, bytes: 64 })
							await context.evidence.append({ event: 'saved', goal: goal.id, value: 'saved:' + goal.input })
							ticket.finish({ role: 'tool', calls: 1, tokens: 1, bytes: 64, duration: 0 })
							return { value: 'saved:' + goal.input, partial: false }
						},
						async close() {},
					}
				},
			}
		},
		grade() {
			return []
		},
	}
}
`,
			)
			const install = new StudyInstall({ root: scratch.path, entry })
			const paused = await install.execute([
				'execute',
				'assessment',
				'--out',
				'tmp/studies/chunked',
				'--budget',
				'20',
			])
			expect({
				code: paused.code,
				output: paused.code === 0 ? '' : paused.stdout + paused.stderr,
			}).toEqual({ code: 0, output: '' })
			const pausedOut = JSON.parse(paused.stdout)
			expect(pausedOut).toMatchObject({
				command: 'execute',
				status: 'budget-exhausted',
				completed: 1,
				pending: 1,
				remaining: ['r2-s1-a1'],
			})
			expect(pausedOut.next).toContain('--resume')
			expect(pausedOut.next).toContain('--budget')
			expect(scratch.has('tmp/studies/chunked/seal.json')).toBe(false)
			expect(scratch.read('executed.log')).toBe('r1-s1-a1\nr1-s1-a1\n')

			const resumed = await install.execute([
				'execute',
				'assessment',
				'--resume',
				'tmp/studies/chunked',
				'--expected',
				pausedOut.fingerprint,
			])
			expect(resumed.code).toBe(0)
			const resumedOut = JSON.parse(resumed.stdout)
			expect(resumedOut).toMatchObject({
				command: 'execute',
				status: 'completed',
				result: pausedOut.result,
			})
			expect(scratch.has('tmp/studies/chunked/seal.json')).toBe(true)
			expect(scratch.read('executed.log')).toBe('r1-s1-a1\nr1-s1-a1\nr2-s1-a1\nr2-s1-a1\n')

			const alreadySealed = await install.execute([
				'execute',
				'assessment',
				'--resume',
				'tmp/studies/chunked',
			])
			expect(alreadySealed.code).toBe(1)

			rmSync(join(scratch.path, 'tmp/studies/chunked/seal.json'))
			const resealOnly = await install.execute([
				'execute',
				'assessment',
				'--resume',
				'tmp/studies/chunked',
			])
			expect(resealOnly.code).toBe(0)
			expect(JSON.parse(resealOnly.stdout)).toMatchObject({ status: 'completed' })
			expect(scratch.read('executed.log')).toBe('r1-s1-a1\nr1-s1-a1\nr2-s1-a1\nr2-s1-a1\n')

			rmSync(join(scratch.path, 'tmp/studies/chunked/seal.json'))
			scratch.write(
				'studies/assessment/study.json',
				JSON.stringify({ ...definition, order: [['small'], ['small'], ['small']] }),
			)
			const changedStudy = await install.execute([
				'execute',
				'assessment',
				'--resume',
				'tmp/studies/chunked',
			])
			expect(changedStudy.code).toBe(64)
		} finally {
			scratch.destroy()
		}
	}, 90000)

	it('emits --replay, --prefix, --offline, and --trace in next so printed argv resumes a paused replay run cleanly', async () => {
		const fixture = await createStudyReplayFixture(false, false)
		try {
			const definition = parseJSON(fixture.scratch.read('studies/assessment/study.json') ?? '')
			if (!isRecord(definition)) throw new Error('Expected replay study definition')
			const rawProfile = parseJSON(fixture.scratch.read('studies/files/profiles/local.json') ?? '')
			if (
				!isRecord(rawProfile) ||
				!isRecord(rawProfile.bounds) ||
				!isRecord(rawProfile.bounds.series) ||
				typeof rawProfile.bounds.series.bytes !== 'number'
			)
				throw new Error('Expected replay profile bounds')
			fixture.scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({
					...rawProfile,
					bounds: {
						...rawProfile.bounds,
						series: {
							...rawProfile.bounds.series,
							bytes: rawProfile.bounds.series.bytes * 4,
						},
					},
				}),
			)
			fixture.scratch.write(
				'studies/assessment/study.json',
				JSON.stringify({ ...definition, order: [['small'], ['small']] }),
			)
			const install = new StudyInstall({ root: fixture.scratch.path, entry: fixture.entry })
			const twoTrialSource = join(fixture.scratch.path, 'two-trial-source')
			const recordedTwo = await install.execute(['execute', 'assessment', '--out', twoTrialSource])
			expect({
				code: recordedTwo.code,
				output: recordedTwo.code === 0 ? '' : recordedTwo.stdout + recordedTwo.stderr,
			}).toEqual({ code: 0, output: '' })
			const sourceResult = await readStudyResult(twoTrialSource)
			if (sourceResult.status !== 'sealed') throw new Error('Two-trial replay source did not seal')
			const [trial0, trial1] = sourceResult.manifest.schedule
			if (trial0 === undefined || trial1 === undefined) throw new Error('Expected two trials')
			const history0 = await readStudyExchanges(sourceResult, trial0.id)
			const history1 = await readStudyExchanges(sourceResult, trial1.id)
			const prefix = JSON.stringify({
				[trial0.id]: history0.completion.count,
				[trial1.id]: history1.completion.count,
			})
			const beforeOffline = fixture.server.requests.length
			const paused = await install.execute([
				'execute',
				'assessment',
				'--out',
				'tmp/studies/replay-paused',
				'--replay',
				twoTrialSource,
				'--prefix',
				prefix,
				'--offline',
				'true',
				'--trace',
				'tmp/replay-trace.ndjson',
				'--budget',
				'1',
			])
			expect({
				code: paused.code,
				output: paused.code === 0 ? '' : paused.stdout + paused.stderr,
			}).toEqual({ code: 0, output: '' })
			const pausedOut = JSON.parse(paused.stdout)
			expect(pausedOut).toMatchObject({
				command: 'execute',
				status: 'budget-exhausted',
				completed: 1,
				pending: 1,
				remaining: [trial1.id],
			})
			expect(pausedOut.next).toEqual(
				expect.arrayContaining([
					'execute',
					'assessment',
					'--expected',
					pausedOut.fingerprint,
					'--replay',
					twoTrialSource,
					'--prefix',
					prefix,
					'--offline',
					'true',
					'--trace',
					join(fixture.scratch.path, 'tmp/replay-trace.ndjson'),
					'--resume',
					pausedOut.path,
					'--budget',
					'1',
				]),
			)
			expect(fixture.server.requests.length).toBe(beforeOffline)

			const resumed = await install.execute(pausedOut.next)
			expect({
				code: resumed.code,
				output: resumed.code === 0 ? '' : resumed.stdout + resumed.stderr,
			}).toEqual({ code: 0, output: '' })
			const resumedOut = JSON.parse(resumed.stdout)
			expect(resumedOut).toMatchObject({
				command: 'execute',
				status: 'completed',
				result: pausedOut.result,
				path: pausedOut.path,
			})
			expect(fixture.scratch.has('tmp/studies/replay-paused/seal.json')).toBe(true)
			expect(fixture.scratch.has('tmp/replay-trace.ndjson')).toBe(true)
			expect(fixture.server.requests.length).toBe(beforeOffline)

			const keyedRoles = ['agent', 'judge', 'triage', 'metadata'].filter((role) =>
				history0.exchanges.some(({ attempt }) => attempt.role === role),
			)
			const beforeKeyed = fixture.server.requests.length
			const keyedPaused = await install.execute([
				'execute',
				'assessment',
				'--out',
				'tmp/studies/keyed-paused',
				'--replay',
				twoTrialSource,
				'--roles',
				JSON.stringify(keyedRoles),
				'--offline',
				'true',
				'--trace',
				'tmp/keyed-trace.ndjson',
				'--budget',
				'1',
			])
			expect({
				code: keyedPaused.code,
				output: keyedPaused.code === 0 ? '' : keyedPaused.stdout + keyedPaused.stderr,
			}).toEqual({ code: 0, output: '' })
			const keyedPausedOut = JSON.parse(keyedPaused.stdout)
			expect(keyedPausedOut).toMatchObject({
				command: 'execute',
				status: 'budget-exhausted',
				completed: 1,
				pending: 1,
				remaining: [trial1.id],
			})
			expect(keyedPausedOut.next).toEqual(
				expect.arrayContaining([
					'execute',
					'assessment',
					'--expected',
					keyedPausedOut.fingerprint,
					'--replay',
					twoTrialSource,
					'--roles',
					JSON.stringify(keyedRoles),
					'--offline',
					'true',
					'--trace',
					join(fixture.scratch.path, 'tmp/keyed-trace.ndjson'),
					'--resume',
					keyedPausedOut.path,
					'--budget',
					'1',
				]),
			)
			const keyedResumed = await install.execute(keyedPausedOut.next)
			expect({
				code: keyedResumed.code,
				output: keyedResumed.code === 0 ? '' : keyedResumed.stdout + keyedResumed.stderr,
			}).toEqual({ code: 0, output: '' })
			expect(JSON.parse(keyedResumed.stdout)).toMatchObject({
				command: 'execute',
				status: 'completed',
				result: keyedPausedOut.result,
				path: keyedPausedOut.path,
			})
			expect(fixture.scratch.has('tmp/studies/keyed-paused/seal.json')).toBe(true)
			expect(fixture.scratch.has('tmp/keyed-trace.ndjson')).toBe(true)
			expect(fixture.server.requests.length).toBe(beforeKeyed)
		} finally {
			await fixture.close()
		}
	}, 120000)

	it('emits --extend and --resume in next so printed argv resumes a paused continuation cleanly', async () => {
		const fixture = await createStudyReplayFixture(false, false)
		try {
			const definition = parseJSON(fixture.scratch.read('studies/assessment/study.json') ?? '')
			const rawProfile = parseJSON(fixture.scratch.read('studies/files/profiles/local.json') ?? '')
			const scenario = parseJSON(fixture.scratch.read('studies/files/scenarios/first.json') ?? '')
			const rubric = parseJSON(fixture.scratch.read('studies/assessment/rubric.json') ?? '')
			if (
				!isRecord(definition) ||
				!isRecord(rawProfile) ||
				!isRecord(rawProfile.bounds) ||
				!isRecord(rawProfile.bounds.series) ||
				typeof rawProfile.bounds.series.bytes !== 'number' ||
				!isRecord(scenario) ||
				!isArray(scenario.goals) ||
				!isRecord(scenario.goals[0]) ||
				!isRecord(rubric) ||
				!isArray(rubric.criteria)
			)
				throw new Error('Expected continuation test fixture definitions')
			const firstGoal = scenario.goals[0]
			const fullScenarioText = JSON.stringify(scenario)
			const fullRubricText = JSON.stringify(rubric)
			fixture.scratch.write(
				'studies/files/profiles/local.json',
				JSON.stringify({
					...rawProfile,
					record: { bytes: 131072, calls: 6, duration: 30000 },
					bounds: {
						...rawProfile.bounds,
						series: {
							...rawProfile.bounds.series,
							bytes: rawProfile.bounds.series.bytes * 4,
						},
					},
				}),
			)
			fixture.scratch.write(
				'studies/assessment/study.json',
				JSON.stringify({ ...definition, order: [['small'], ['small']] }),
			)
			fixture.scratch.write(
				'studies/files/scenarios/first.json',
				JSON.stringify({ ...scenario, goals: [firstGoal] }),
			)
			fixture.scratch.write(
				'studies/assessment/rubric.json',
				JSON.stringify({
					...rubric,
					criteria: rubric.criteria.filter(
						(criterion) => isRecord(criterion) && criterion.goal === firstGoal.id,
					),
				}),
			)
			const install = new StudyInstall({ root: fixture.scratch.path, entry: fixture.entry })
			const ancestorDir = join(fixture.scratch.path, 'extend-ancestor')
			const ancestorRun = await install.execute(['execute', 'assessment', '--out', ancestorDir])
			expect({
				code: ancestorRun.code,
				output: ancestorRun.code === 0 ? '' : ancestorRun.stdout + ancestorRun.stderr,
			}).toEqual({ code: 0, output: '' })

			fixture.scratch.write('studies/files/scenarios/first.json', fullScenarioText)
			fixture.scratch.write('studies/assessment/rubric.json', fullRubricText)
			const paused = await install.execute([
				'execute',
				'assessment',
				'--extend',
				ancestorDir,
				'--out',
				'tmp/studies/extend-paused',
				'--budget',
				'1',
			])
			expect({
				code: paused.code,
				output: paused.code === 0 ? '' : paused.stdout + paused.stderr,
			}).toEqual({ code: 0, output: '' })
			const pausedOut = JSON.parse(paused.stdout)
			expect(pausedOut).toMatchObject({
				command: 'execute',
				status: 'budget-exhausted',
				completed: 1,
				pending: 1,
			})
			expect(pausedOut.next).toEqual(
				expect.arrayContaining([
					'execute',
					'assessment',
					'--expected',
					pausedOut.fingerprint,
					'--extend',
					ancestorDir,
					'--resume',
					pausedOut.path,
					'--budget',
					'1',
				]),
			)

			const resumed = await install.execute(pausedOut.next)
			expect({
				code: resumed.code,
				output: resumed.code === 0 ? '' : resumed.stdout + resumed.stderr,
			}).toEqual({ code: 0, output: '' })
			expect(JSON.parse(resumed.stdout)).toMatchObject({
				command: 'execute',
				status: 'completed',
				result: pausedOut.result,
				path: pausedOut.path,
			})
			expect((await readStudyResult(pausedOut.path)).status).toBe('sealed')
		} finally {
			await fixture.close()
		}
	}, 120000)
})
