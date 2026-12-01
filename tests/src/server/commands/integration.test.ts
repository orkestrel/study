import type { StudyClosureFixture } from '../../../setupServer.js'
import { createStudyScratch } from '../../../setupServer.js'
import { isArray, isRecord, parseJSON } from '@orkestrel/contract'
import { destroyScratch, isRunning } from '@orkestrel/test/server'
import { readFileSync, appendFileSync, cpSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseStudyRubric } from '../../../../src/core/parsers.js'
import { StudyCommand } from '../../../../src/server/commands/StudyCommand.js'
import { StudyArtifactLoader } from '../../../../src/server/processes/StudyArtifactLoader.js'
import { isStudyClosure } from '../../../../src/server/commands/validators.js'
import { hashStudyBytes } from '../../../../src/server/helpers.js'
import { requireValue } from '@orkestrel/test'
import { STUDY_STOP_SWITCHES } from '../../../setupStudy.js'
import {
	readStudyResult,
	readStudyExchanges,
	readStudyExchangeRows,
} from '../../../../src/server/stores/helpers.js'
import {
	STUDY_CLOSURE_LABEL,
	STUDY_CLOSURE_RUBRIC,
	buildCustodyPacketLabels,
	buildStudyCLI,
	createStudyClosureFixture,
	createStudyConsumer,
	createStudyReplayFixture,
	createStudyContinuationFixture,
	createStudyDaemonExecutable,
	buildStudyLibrary,
	readStudyPid,
	STUDY_DAEMON_NEXT_VERSION,
	STUDY_DAEMON_VERSION,
	STUDY_DAEMON_VERSION_FILE,
} from '../../../setupServer.js'

describe('study command integration', () => {
	// CT1
	it('extends a grown frozen closure with an ancestor-bound check and an ancestor-free freeze fingerprint', async () => {
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const subject = await buildStudyLibrary(
			library,
			resolve('src/server/ollama/StudyOllamaTransport.ts'),
		)
		const fixture = await createStudyContinuationFixture(subject)
		try {
			const { scratch, command, recorded } = fixture
			const destination = join(scratch.path, 'frozen')
			const frozen = await command.execute(
				['freeze', 'assessment', '--profile', 'local', '--to', destination],
				new AbortController().signal,
			)
			const checked = await command.execute(
				['check', 'assessment', '--closure', destination],
				new AbortController().signal,
			)
			const continued = await command.execute(
				['check', 'assessment', '--closure', destination, '--extend', recorded],
				new AbortController().signal,
			)
			if (
				!isRecord(frozen) ||
				!isRecord(checked) ||
				!isRecord(continued) ||
				typeof continued.fingerprint !== 'string'
			)
				throw new Error('Missing frozen continuation fingerprints')
			expect(frozen.fingerprint).toBe(checked.fingerprint)
			expect(continued.fingerprint).not.toBe(frozen.fingerprint)
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--closure',
						destination,
						'--extend',
						recorded,
						'--expected',
						continued.fingerprint,
						'--out',
						join(scratch.path, 'live'),
					],
					new AbortController().signal,
				),
			).resolves.toMatchObject({ status: 'completed' })
			const result = await readStudyResult(join(scratch.path, 'live'))
			if (result.status !== 'sealed') throw new Error('Frozen continuation did not seal')
			expect(result.manifest.identity.content).toBe(fixture.result.manifest.identity.content)
			expect(result.manifest.ancestor?.seal).toBe(fixture.result.seal.id)
		} finally {
			await fixture.close()
			library.destroy()
		}
	}, 240000)

	// CT1, CT3
	it.each(STUDY_STOP_SWITCHES)(
		'extends one goal to two across a served version update and an executable update with only suffix daemon traffic, triage=%s',
		async (triage) => {
			const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
			const subject = await buildStudyLibrary(
				library,
				resolve('src/server/ollama/StudyOllamaTransport.ts'),
			)
			const fixture = await createStudyContinuationFixture(subject, triage)
			try {
				const { scratch, command, recorded, result: ancestor, history, profile } = fixture
				// The ancestor was recorded under the fixture daemon's first version; every later reply reports the next one.
				scratch.write(STUDY_DAEMON_VERSION_FILE, STUDY_DAEMON_NEXT_VERSION)
				// The update also installs another executable, which the profile names by its path alone.
				const executable = createStudyDaemonExecutable(scratch, 'next')
				const provider = requireValue(profile.provider)
				scratch.write(
					'studies/files/profiles/local.json',
					JSON.stringify({
						...profile,
						provider: { ...provider, daemon: { ...requireValue(provider.daemon), executable } },
					}),
				)
				const before = requireValue(scratch.read('daemon-requests.jsonl'))
					.split(/\r\n|\n/)
					.filter(Boolean).length
				const checked = await command.execute(
					['check', 'assessment', '--extend', recorded],
					new AbortController().signal,
				)
				if (!isRecord(checked) || typeof checked.fingerprint !== 'string')
					throw new Error('Missing continuation check')
				expect(checked.next).toEqual([
					'execute',
					'assessment',
					'--profile',
					'local',
					'--expected',
					checked.fingerprint,
					'--extend',
					recorded,
				])
				expect(
					scratch
						.read('daemon-requests.jsonl')
						?.split(/\r\n|\n/)
						.filter(Boolean).length,
				).toBe(before)
				const output = join(scratch.path, 'live')
				await expect(
					command.execute(
						[
							'execute',
							'assessment',
							'--extend',
							recorded,
							'--expected',
							checked.fingerprint,
							'--out',
							output,
						],
						new AbortController().signal,
					),
				).resolves.toMatchObject({ status: 'completed', fingerprint: checked.fingerprint })
				const result = await readStudyResult(output)
				if (result.status !== 'sealed') throw new Error('Continuation did not seal')
				const trial = requireValue(result.manifest.schedule[0])
				const extended = await readStudyExchanges(result, trial.id)
				expect(extended.declaration.goals).toEqual(['write', 'recall'])
				expect(extended.declaration.ancestor).toEqual({
					result: ancestor.manifest.id,
					seal: ancestor.seal.id,
					identity: ancestor.manifest.identity,
					file: history.file,
					prefix: 7,
				})
				expect(result.manifest.ancestor).toEqual({
					result: ancestor.manifest.id,
					seal: ancestor.seal.id,
					identity: ancestor.manifest.identity,
				})
				expect(result.manifest.record).toEqual({ bytes: 131072, calls: 4, duration: 30000 })
				expect(result.manifest.identity.content).toBe(ancestor.manifest.identity.content)
				expect(result.manifest.identity.fixtures).not.toBe(ancestor.manifest.identity.fixtures)
				expect(extended.declaration.configuration).toBe(history.declaration.configuration)
				expect(extended.exchanges.slice(2, 7)).toEqual(history.exchanges.slice(2, 7))
				expect(
					history.exchanges
						.filter(({ attempt }) => attempt.stage === 'execution')
						.map(({ attempt }) => attempt.role),
				).toEqual([triage ? 'triage' : 'agent'])
				expect(result.attempts[0]?.observations.map((observation) => observation.goal)).toEqual([
					'write',
					'recall',
				])
				expect(result.attempts[0]?.observations[0]?.product).toEqual(
					ancestor.attempts[0]?.observations[0]?.product,
				)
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
					'/api/chat',
					...(triage ? ['/v1/systemone'] : []),
					'/api/version',
					'/api/tags',
					'/api/show',
					'/api/show',
				])
				expect(traffic.slice(2).map((row) => row.positions)).toEqual([
					[{ trial: trial.id, ordinal: 1, goal: 'write', stage: 'maintenance' }],
					[{ trial: trial.id, ordinal: 2, goal: 'write', stage: 'maintenance' }],
					[{ trial: trial.id, ordinal: 8, goal: 'recall', stage: 'execution' }],
					...(triage
						? [[{ trial: trial.id, ordinal: 9, goal: 'recall', stage: 'execution' }]]
						: []),
					...(triage ? [10, 11, 12, 13] : [9, 10, 11, 12]).map((ordinal) => [
						{ trial: trial.id, ordinal, goal: 'recall', stage: 'postflight' },
					]),
				])
				const host = parseJSON(requireValue(result.manifest.host.daemon))
				expect(host).toMatchObject({
					url: fixture.url,
					version: STUDY_DAEMON_NEXT_VERSION,
					executable: { path: executable, digest: hashStudyBytes(readFileSync(executable)) },
				})
				expect(host).not.toHaveProperty('executable.version')
				expect(parseJSON(requireValue(ancestor.manifest.host.daemon))).toMatchObject({
					executable: { digest: hashStudyBytes(readFileSync(process.execPath)) },
				})
				expect(
					requireValue(scratch.read(`live/execution/trials/${trial.id}/evidence.jsonl`))
						.split(/\r\n|\n/)
						.filter(Boolean)
						.map((line) => parseJSON(line))
						.filter((row) => isRecord(row) && row.event === 'version'),
				).toEqual([
					{ event: 'version', goal: 'write', value: { version: STUDY_DAEMON_VERSION } },
					{ event: 'version', goal: 'recall', value: { version: STUDY_DAEMON_NEXT_VERSION } },
				])
				expect(isRunning(requireValue(readStudyPid(scratch, 'daemon.pid')))).toBe(false)
				expect(isRunning(requireValue(readStudyPid(scratch, 'runner.pid')))).toBe(false)
				expect(
					readStudyExchangeRows(
						Buffer.from(requireValue(scratch.read(`live/execution/${history.file.path}`))),
					),
				).toContainEqual({ phase: 'complete', count: triage ? 13 : 12 })
			} finally {
				await fixture.close()
				library.destroy()
			}
		},
		180000,
	)

	// CT1
	it('extends a recording whose profile declares no daemon against its external server with empty maintenance', async () => {
		const library = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		const subject = await buildStudyLibrary(
			library,
			resolve('src/server/ollama/StudyOllamaTransport.ts'),
		)
		const fixture = await createStudyContinuationFixture(subject, false, false)
		try {
			const { scratch, command, recorded, result: ancestor, history, profile } = fixture
			const server = requireValue(fixture.server)
			expect(profile.provider).not.toHaveProperty('daemon')
			const before = server.requests.length
			const checked = await command.execute(
				['check', 'assessment', '--extend', recorded],
				new AbortController().signal,
			)
			if (!isRecord(checked) || typeof checked.fingerprint !== 'string')
				throw new Error('Missing continuation check')
			expect(server.requests).toHaveLength(before)
			const output = join(scratch.path, 'live')
			await expect(
				command.execute(
					[
						'execute',
						'assessment',
						'--extend',
						recorded,
						'--expected',
						checked.fingerprint,
						'--out',
						output,
					],
					new AbortController().signal,
				),
			).resolves.toMatchObject({ status: 'completed', fingerprint: checked.fingerprint })
			const result = await readStudyResult(output)
			if (result.status !== 'sealed') throw new Error('Continuation without a daemon did not seal')
			const trial = requireValue(result.manifest.schedule[0])
			const extended = await readStudyExchanges(result, trial.id)
			expect(history.declaration.maintenance).toEqual([])
			expect(extended.declaration.maintenance).toEqual([])
			expect(extended.declaration.goals).toEqual(['write', 'recall'])
			expect(extended.declaration.ancestor).toMatchObject({ seal: ancestor.seal.id, prefix: 5 })
			expect(result.manifest.host).not.toHaveProperty('daemon')
			expect(server.requests.slice(before).map((request) => request.path)).toEqual([
				'/api/chat',
				'/api/version',
				'/api/tags',
				'/api/show',
				'/api/show',
			])
			expect(
				readStudyExchangeRows(
					Buffer.from(requireValue(scratch.read(`live/execution/${history.file.path}`))),
				),
			).toContainEqual({ phase: 'complete', count: 10 })
		} finally {
			await fixture.close()
			library.destroy()
		}
	}, 180000)

	// RP3
	it('keeps content equal across a renamed frozen consumer and JSON edits, binds runtime, and replays changed code with both identities', async () => {
		const fixture = await createStudyReplayFixture(true)
		const copies = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const { scratch, command, entry, profile, result, history, recorded, server } = fixture
			expect(profile.roots[0]).toBe(scratch.path)
			expect(
				profile.roots.slice(1).every((root) => root.startsWith(join(scratch.path, 'node_modules'))),
			).toBe(true)
			const options = {
				root: scratch.path,
				entry,
				profile,
				adapter: join(scratch.path, 'studies/files/index.ts'),
			}
			for (const path of [
				'studies/files/scenarios/first.json',
				'studies/files/profiles/local.json',
				'studies/assessment/rubric.json',
			]) {
				const original = requireValue(scratch.read(path))
				scratch.write(path, original + ' ')
				expect((await new StudyArtifactLoader(options).inspect()).content).toBe(
					result.manifest.identity.content,
				)
				scratch.write(path, original)
			}
			const destination = join(copies.path, 'renamed-frozen-consumer')
			await command.execute(
				['freeze', 'assessment', '--profile', 'local', '--to', destination],
				new AbortController().signal,
			)
			const publication = parseJSON(readFileSync(join(destination, 'closure.json'), 'utf8'))
			if (!isStudyClosure(publication)) throw new Error('Missing verified frozen publication')
			expect(basename(publication.root)).not.toBe(basename(scratch.path))
			expect(publication.source.content).toBe(result.manifest.identity.content)
			expect(publication.identity.content).toBe(result.manifest.identity.content)
			expect(publication.identity.runtime).toBe(result.manifest.identity.runtime)
			const before = server.requests.length
			await command.execute(
				[
					'execute',
					'assessment',
					'--closure',
					destination,
					'--out',
					join(scratch.path, 'frozen-replay'),
					'--replay',
					recorded,
					'--prefix',
					JSON.stringify({ [history.declaration.trial]: history.completion.count }),
					'--offline',
					'true',
				],
				new AbortController().signal,
			)
			const frozen = await readStudyResult(join(scratch.path, 'frozen-replay'))
			expect(frozen.status).toBe('sealed')
			const adapter = requireValue(scratch.read('studies/files/index.ts'))
			scratch.write('studies/files/index.ts', adapter + ' ')
			const changed = await new StudyArtifactLoader(options).inspect()
			expect(changed.content).not.toBe(result.manifest.identity.content)
			expect(changed.runtime).toBe(result.manifest.identity.runtime)
			await command.execute(
				[
					'execute',
					'assessment',
					'--out',
					join(scratch.path, 'changed-code'),
					'--replay',
					recorded,
					'--prefix',
					JSON.stringify({ [history.declaration.trial]: history.completion.count }),
					'--offline',
					'true',
				],
				new AbortController().signal,
			)
			const replayed = await readStudyResult(join(scratch.path, 'changed-code'))
			if (replayed.status !== 'sealed') throw new Error('Changed content replay did not seal')
			expect(replayed.manifest.identity.content).toBe(changed.content)
			expect(replayed.manifest.ancestor?.identity).toEqual(result.manifest.identity)
			expect(replayed.manifest.identity.content).not.toBe(
				replayed.manifest.ancestor?.identity.content,
			)
			process.execArgv.push('--no-warnings')
			try {
				const runtime = (await new StudyArtifactLoader(options).inspect()).runtime
				expect(runtime).not.toBe(changed.runtime)
				process.stdout.write(
					`RP3 identity reading: ${JSON.stringify({ workspace: result.manifest.identity.content, frozen: publication.identity.content, changed: changed.content, runtime: changed.runtime, arguments: runtime })}\n`,
				)
				await expect(
					command.execute(
						[
							'execute',
							'assessment',
							'--out',
							join(scratch.path, 'changed-runtime'),
							'--replay',
							recorded,
							'--prefix',
							JSON.stringify({ [history.declaration.trial]: history.completion.count }),
							'--offline',
							'true',
						],
						new AbortController().signal,
					),
				).rejects.toThrow('Replay runtime declaration changed')
				expect(scratch.has('changed-runtime')).toBe(false)
			} finally {
				process.execArgv.pop()
			}
			expect(server.requests.length).toBe(before)
		} finally {
			copies.destroy()
			await fixture.close()
		}
	}, 180000)

	it('freezes twice with equal closure digests and checks and executes relocated bytes in fresh children', async () => {
		const scratch = createStudyConsumer()
		try {
			const entry = await buildStudyCLI(scratch)
			const command = new StudyCommand({ root: scratch.path, entry })
			scratch.write('studies/files/helper.ts', 'export const helper = true\n')
			const first = join(scratch.path, 'first')
			const second = join(scratch.path, 'second')
			await command.execute(
				['freeze', 'assessment', '--profile', 'local', '--to', first],
				new AbortController().signal,
			)
			await command.execute(
				['freeze', 'assessment', '--profile', 'local', '--to', second],
				new AbortController().signal,
			)
			const publication = parseJSON(readFileSync(join(first, 'closure.json'), 'utf8'))
			const other = parseJSON(readFileSync(join(second, 'closure.json'), 'utf8'))
			if (
				!isRecord(publication) ||
				!isRecord(publication.closure) ||
				!isRecord(other) ||
				!isRecord(other.closure)
			)
				throw new Error('Missing closure publication')
			expect(publication.closure.digest).toBe(other.closure.digest)
			expect(publication.source).toEqual(publication.identity)
			for (const destination of [first, second]) {
				const checked = await command.execute(
					['check', 'assessment', '--profile', 'local', '--closure', destination],
					new AbortController().signal,
				)
				expect(checked).toMatchObject({ command: 'check' })
			}
			if (!isArray(publication.closure.members)) throw new Error('Missing copied members')
			const helper = publication.closure.members.find(
				(member: unknown) =>
					isRecord(member) &&
					typeof member.key === 'string' &&
					member.key.endsWith('studies/files/helper.ts'),
			)
			if (!isRecord(helper) || typeof helper.key !== 'string')
				throw new Error('Missing non-entry module')
			const path = join(first, ...helper.key.split('/'))
			const original = readFileSync(path)
			appendFileSync(path, '\n// changed non-entry module\n')
			await expect(
				command.execute(
					['execute', 'assessment', '--closure', first],
					new AbortController().signal,
				),
			).rejects.toThrow(/drift/)
			writeFileSync(path, original)
			const executed = await command.execute(
				[
					'execute',
					'assessment',
					'--profile',
					'local',
					'--closure',
					first,
					'--out',
					join(scratch.path, 'result'),
				],
				new AbortController().signal,
			)
			const retained = await readStudyResult(join(scratch.path, 'result'))
			if (retained.status !== 'sealed') throw new Error('Relocated execution did not seal')
			expect({
				execution: executed,
				failures: retained.attempts.flatMap((attempt) =>
					attempt.failure === undefined ? [] : [attempt.failure],
				),
			}).toMatchObject({ execution: { command: 'execute', status: 'completed' }, failures: [] })
		} finally {
			await destroyScratch(scratch)
		}
	}, 120000)

	it('refuses check-time writes before publishing closure.json', async () => {
		const scratch = createStudyConsumer()
		try {
			const entry = await buildStudyCLI(scratch)
			const original = scratch.read('studies/files/index.ts') ?? ''
			scratch.write(
				'studies/files/index.ts',
				original.replace(
					'validate(input) {',
					"validate(input) { if (import.meta.url.includes('/refused/')) appendFileSync(new URL('./helper.ts', import.meta.url), '\\n// validation write\\n');",
				),
			)
			scratch.write('studies/files/helper.ts', 'export const helper = true\n')
			const destination = join(scratch.path, 'refused')
			await expect(
				new StudyCommand({ root: scratch.path, entry }).execute(
					['freeze', 'assessment', '--profile', 'local', '--to', destination],
					new AbortController().signal,
				),
			).rejects.toThrow(/drift|changed/i)
			expect(scratch.has('refused/closure.json')).toBe(false)
			expect(scratch.has('refused')).toBe(true)
			expect(scratch.read('studies/files/helper.ts')).toBe('export const helper = true\n')
		} finally {
			await destroyScratch(scratch)
		}
	}, 120000)
})

describe('closure identities bind content, not location', () => {
	const fixture = Promise.withResolvers<StudyClosureFixture>()
	beforeAll(async () => {
		await createStudyClosureFixture().then(fixture.resolve, fixture.reject)
		await fixture.promise
	}, 240000)
	afterAll(async () => {
		await fixture.promise.then(
			(value) => value.close(),
			() => undefined,
		)
	})

	it('binds equal identities across two closures of one study, a quality closure, and the consumer checkout', async () => {
		const { command, first, second, quality } = await fixture.promise
		const checked = await command.execute(
			['check', 'assessment', '--profile', 'local'],
			new AbortController().signal,
		)
		expect(second.identity).toEqual(first.identity)
		expect(quality.identity).toEqual(first.identity)
		expect(first.source).toEqual(first.identity)
		expect(isRecord(checked) ? checked.identity : undefined).toEqual(first.identity)
	}, 120000)

	it('lists a repeat executed under another closure with the capacity result as one history identity under the check fingerprint', async () => {
		const { command, scratch, second, capacity } = await fixture.promise
		await expect(
			command.execute(
				[
					'execute',
					'assessment',
					'--profile',
					'local',
					'--closure',
					second.closure.destination,
					'--out',
					'tmp/studies/repeat',
				],
				new AbortController().signal,
			),
		).resolves.toMatchObject({ status: 'completed' })
		const repeat = await readStudyResult(join(scratch.path, 'tmp', 'studies', 'repeat'))
		if (repeat.status !== 'sealed') throw new Error('Repeat execution did not seal')
		const checked = await command.execute(
			['check', 'assessment', '--profile', 'local'],
			new AbortController().signal,
		)
		const history = await command.execute(['history', 'tmp/studies'], new AbortController().signal)
		expect(history).toMatchObject({
			command: 'history',
			directory: join(scratch.path, 'tmp', 'studies'),
			identities: [
				{
					fingerprint: isRecord(checked) ? checked.fingerprint : undefined,
					identity: isRecord(checked) ? checked.identity : undefined,
					results: [
						{ result: capacity.manifest.id, path: capacity.directory, seal: capacity.seal.id },
						{ result: repeat.manifest.id, path: repeat.directory, seal: repeat.seal.id },
					],
					spread: { duration: { minimum: expect.any(Number) } },
				},
			],
			unsealed: [],
			refused: [],
		})
		expect(history).toHaveProperty(['identities', 0, 'results', 1, 'difference', 'duration'])
	}, 120000)

	it('passes the qualification gate for a quality closure whose relative qualification selects a capacity result executed under another closure', async () => {
		const { command, scratch, quality, capacity } = await fixture.promise
		const output = join(scratch.path, 'qualified')
		await expect(
			command.execute(
				[
					'execute',
					'quality',
					'--profile',
					'local',
					'--closure',
					quality.closure.destination,
					'--out',
					output,
				],
				new AbortController().signal,
			),
		).resolves.toMatchObject({ status: 'completed' })
		const sealed = await readStudyResult(output)
		expect(sealed.status === 'sealed' ? sealed.manifest.qualification : undefined).toBe(
			capacity.seal.id,
		)
	}, 120000)

	it('grades a closure result from the consumer install and from another closure, loading the declared package from each grading install', async () => {
		const { command, second, capacity } = await fixture.promise
		const other = new StudyCommand({ root: second.root, entry: second.entry })
		for (const grader of [command, other]) {
			const graded = await grader.execute(
				['grade', capacity.directory, '--rubric', STUDY_CLOSURE_RUBRIC],
				new AbortController().signal,
			)
			if (!isRecord(graded) || typeof graded.assessment !== 'string')
				throw new Error('Missing grading identity')
			expect(
				parseJSON(
					readFileSync(
						join(capacity.directory, 'grades', graded.assessment, 'grading.json'),
						'utf8',
					),
				),
			).toMatchObject({
				judgments: expect.arrayContaining([
					expect.objectContaining({
						reason: `Retained file observation by ${STUDY_CLOSURE_LABEL}`,
					}),
				]),
			})
		}
	}, 120000)

	it('grades a changed adapter as a new grader that the assessment records', async () => {
		const { command, scratch, capacity } = await fixture.promise
		const grade = ['grade', capacity.directory, '--rubric', STUDY_CLOSURE_RUBRIC]
		const unchanged = await command.execute(grade, new AbortController().signal)
		const adapter = requireValue(scratch.read('studies/files/index.ts'))
		scratch.write('studies/files/index.ts', `${adapter}\n// changed grading adapter\n`)
		try {
			const changed = await command.execute(grade, new AbortController().signal)
			expect(isRecord(changed) ? changed.assessment : undefined).toMatch(/^[a-f0-9]{64}$/)
			expect(isRecord(changed) ? changed.assessment : undefined).not.toBe(
				isRecord(unchanged) ? unchanged.assessment : undefined,
			)
		} finally {
			scratch.write('studies/files/index.ts', adapter)
		}
	}, 120000)

	it('grades a result under a Study entry of different bytes when the bundle is unchanged', async () => {
		const { scratch, capacity } = await fixture.promise
		cpSync(join(scratch.path, 'runtime'), join(scratch.path, 'runtime-next'), { recursive: true })
		const entry = join(scratch.path, 'runtime-next', 'dist', 'bin', 'main.js')
		appendFileSync(entry, '\n// inert bytes\n')
		await expect(
			new StudyCommand({ root: scratch.path, entry }).execute(
				['grade', capacity.directory, '--rubric', STUDY_CLOSURE_RUBRIC],
				new AbortController().signal,
			),
		).resolves.toMatchObject({ command: 'grade', result: capacity.manifest.id })
	}, 120000)

	it('refuses with CONFIG a grade under a Study entry of different bytes when a role package changed', async () => {
		const { scratch, capacity } = await fixture.promise
		cpSync(join(scratch.path, 'runtime'), join(scratch.path, 'runtime-later'), { recursive: true })
		const entry = join(scratch.path, 'runtime-later', 'dist', 'bin', 'main.js')
		appendFileSync(entry, '\n// inert bytes\n')
		const subject = requireValue(scratch.read('subject/dist/index.js'))
		scratch.write('subject/dist/index.js', `${subject}\n// changed subject bytes\n`)
		try {
			await expect(
				new StudyCommand({ root: scratch.path, entry }).execute(
					['grade', capacity.directory, '--rubric', STUDY_CLOSURE_RUBRIC],
					new AbortController().signal,
				),
			).rejects.toMatchObject({
				code: 'CONFIG',
				message:
					"Grading bundle differs from the executed bundle; grade from an install whose agent, subject, and provider package bytes equal the execution's",
			})
		} finally {
			scratch.write('subject/dist/index.js', subject)
		}
	}, 120000)

	it('binds the label instrument by content, so a label from the consumer install equals one from a closure install', async () => {
		const { command, scratch, first, capacity } = await fixture.promise
		const own = new StudyCommand({ root: first.root, entry: first.entry })
		const graded = await own.execute(
			['grade', capacity.directory, '--rubric', STUDY_CLOSURE_RUBRIC],
			new AbortController().signal,
		)
		if (!isRecord(graded) || typeof graded.assessment !== 'string')
			throw new Error('Missing grading identity')
		const rubric = parseStudyRubric(parseJSON(requireValue(scratch.read(STUDY_CLOSURE_RUBRIC))))
		const labels = scratch.write(
			'labels.json',
			JSON.stringify(buildCustodyPacketLabels(capacity, rubric)),
		)
		const label = [
			'label',
			capacity.directory,
			'--assessment',
			graded.assessment,
			'--labels',
			labels,
		]
		const consumer = await command.execute(label, new AbortController().signal)
		const closure = await own.execute(label, new AbortController().signal)
		expect(isRecord(consumer) ? consumer.assessment : undefined).toMatch(/^[a-f0-9]{64}$/)
		expect(isRecord(closure) ? closure.assessment : undefined).toBe(
			isRecord(consumer) ? consumer.assessment : undefined,
		)
	}, 120000)

	it('refuses with CUSTODY a grade of evidence altered after sealing', async () => {
		const { command, scratch, first } = await fixture.promise
		const output = join(scratch.path, 'altered')
		await command.execute(
			[
				'execute',
				'assessment',
				'--profile',
				'local',
				'--closure',
				first.closure.destination,
				'--out',
				output,
			],
			new AbortController().signal,
		)
		const result = await readStudyResult(output)
		if (result.status !== 'sealed') throw new Error('Altered fixture did not seal')
		const trial = requireValue(result.manifest.schedule[0])
		appendFileSync(
			join(output, 'execution', 'trials', trial.id, 'evidence.jsonl'),
			'{"event":"saved","goal":"write","value":"saved:fabricated"}\n',
		)
		await expect(
			command.execute(
				['grade', output, '--rubric', STUDY_CLOSURE_RUBRIC],
				new AbortController().signal,
			),
		).rejects.toMatchObject({ code: 'CUSTODY' })
	}, 120000)
})
