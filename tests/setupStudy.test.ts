import { describe, expect, it } from 'vitest'
import { createRecorder } from '@orkestrel/test'
import {
	buildCompactCustodyManifest,
	buildCustodyAttempt,
	buildCustodyManifest,
	buildOllamaCall,
	buildOllamaRow,
	buildOllamaStream,
	buildStudyAssessment,
	buildStudyAttempt,
	buildStudyCapacityManifest,
	buildStudyContractCases,
	buildStudyDaemonProvider,
	buildStudyDaemonRefusals,
	buildStudyDefinition,
	buildStudyFailure,
	buildStudyHole,
	buildStudyJudgment,
	buildStudyLockstepLabels,
	buildStudyManifest,
	buildStudyObservation,
	buildStudyOperationAttempts,
	buildStudyProfile,
	buildStudyRepetitionManifest,
	buildStudyRubric,
	buildStudyScenario,
	buildStudyScriptResponse,
	buildStudySettingsProfile,
	buildStudySparse,
	buildStudyStop,
	buildStudyAgentOrigins,
	createAgentObserver,
	createAgentRuntime,
	createObservedStudyCall,
	createOllamaFetch,
	createOllamaJudgeFixture,
	createOllamaReply,
	createRejectedStudyJudge,
	createStudyAgentTrace,
	createStudyDriverFixture,
	createStudyHistoryDriver,
	createStudyLatch,
	createStudyLeaseFixture,
	createStudyMeterFixture,
	createStudyScriptFixture,
	createStudyScriptMeter,
	createStudySinkFixture,
	createStudyStoreFixture,
	DerivedStudyError,
	executeStudyAgentSeries,
	importStudyErrorCopy,
	OllamaReplyQueue,
	readOllamaMessages,
	readOllamaToolResults,
	readProviderStream,
	readSettled,
	requireStudyRecord,
	STUDY_AGENT_MESSAGES,
	STUDY_AGENT_OPTIONS,
	STUDY_AGENT_TOOLS,
	STUDY_EXECUTION_CASES,
	STUDY_FINITE_MEASUREMENTS,
	STUDY_HISTORY_MESSAGES,
	STUDY_OLLAMA_BYTE_FAILURES,
	STUDY_OLLAMA_CAPTURE_LENGTHS,
	STUDY_OLLAMA_METADATA_FAILURES,
	STUDY_OLLAMA_ORIGIN,
	STUDY_OLLAMA_PROVIDER,
	STUDY_OLLAMA_RECORDING_FAILURES,
	STUDY_OLLAMA_UNVERSIONED_BODIES,
	STUDY_PROFILE_SETTINGS,
	STUDY_SCRIPT_CALL,
	STUDY_SCRIPT_INVALID_RESPONSES,
	STUDY_SCRIPT_MANY_CALLS,
	STUDY_SCRIPT_MESSAGES,
	STUDY_SCRIPT_MODEL,
	STUDY_SCRIPT_VALID_RESPONSES,
	StudyAccessorCeiling,
	StudyFieldCeiling,
	StudyHistorySession,
	StudyLog,
} from './setupStudy.js'
import { StudyError } from '../src/core/errors.js'
import { StudyAgentScript } from '../src/server/agents/StudyAgentScript.js'

describe('study stop measurements', () => {
	it('builds independently selected finite stop readings without narrowing them', () => {
		expect(STUDY_FINITE_MEASUREMENTS).toEqual([0, -0, -1, 0.5, 8])
		expect(Object.isFrozen(STUDY_FINITE_MEASUREMENTS)).toBe(true)
		expect(buildStudyStop({ layer: 'budget', id: 'foreign', max: -1, consumed: -0.5 })).toEqual({
			layer: 'budget',
			id: 'foreign',
			max: -1,
			consumed: -0.5,
		})
		expect(buildStudyStop()).toEqual({ layer: 'model', id: 'num_predict', max: 8, consumed: 9 })
	})
})

describe('study error module copies', () => {
	it('evaluates one distinct real error module per tag', async () => {
		const first = await importStudyErrorCopy('setup-first')
		const repeated = await importStudyErrorCopy('setup-first')
		const second = await importStudyErrorCopy('setup-second')
		expect(first.error).not.toBe(StudyError)
		expect(second.error).not.toBe(first.error)
		expect(repeated.error).toBe(first.error)
		const created = first.create('CONFIG', 'Copy refusal')
		expect(created).toBeInstanceOf(Error)
		expect(created).not.toBeInstanceOf(StudyError)
		expect(created).toMatchObject({ name: 'StudyError', code: 'CONFIG', message: 'Copy refusal' })
		expect(first.recognize(created)).toBe(true)
		expect(first.recognize(new Error('ordinary'))).toBe(false)
	})
})

describe('study boundary fixtures', () => {
	it('opens a fresh session per call and records every driver boundary call', async () => {
		const fixture = createStudyDriverFixture()
		const manifest = buildCompactCustodyManifest()
		const trial = manifest.schedule[0]
		const goal = manifest.scenarios[0]?.goals[0]
		if (trial === undefined || goal === undefined) throw new Error('Missing fixture declaration')
		const signal = new AbortController().signal
		const first = await fixture.driver.open(trial, signal)
		const second = await fixture.driver.open(trial, signal)
		expect(first).not.toBe(second)
		expect(fixture.opened.calls).toEqual([[trial], [trial]])
		const meter = createStudyMeterFixture()
		try {
			const evidence = await createStudyStoreFixture().store.start(trial)
			const context = { signal, meter: meter.meter, evidence }
			expect(await first.execute(goal, context)).toEqual({ value: goal.id, partial: false })
		} finally {
			meter.close()
		}
		await first.close()
		expect(fixture.executed.calls).toEqual([[goal.id]])
		expect(fixture.closed.calls).toEqual([[trial.id]])
	})
	it('awaits the supplied opening promise and runs the supplied execution', async () => {
		const resolvers = Promise.withResolvers<void>()
		const fixture = createStudyDriverFixture({
			delay: resolvers.promise,
			execute: async () => ({ value: 'custom', partial: true }),
		})
		const manifest = buildCompactCustodyManifest()
		const trial = manifest.schedule[0]
		const goal = manifest.scenarios[0]?.goals[0]
		if (trial === undefined || goal === undefined) throw new Error('Missing fixture declaration')
		const signal = new AbortController().signal
		const launch = fixture.driver.open(trial, signal)
		await Promise.resolve()
		expect(fixture.opened.count).toBe(1)
		expect(await readSettled(launch)).toBe(false)
		resolvers.resolve()
		const session = await launch
		const meter = createStudyMeterFixture()
		try {
			const evidence = await createStudyStoreFixture().store.start(trial)
			expect(await session.execute(goal, { signal, meter: meter.meter, evidence })).toEqual({
				value: 'custom',
				partial: true,
			})
		} finally {
			meter.close()
		}
		expect(fixture.executed.calls).toEqual([[goal.id]])
	})
	it('rejects each session close with the supplied error after recording the call', async () => {
		const refusal = new Error('Close refused')
		const fixture = createStudyDriverFixture({ failure: refusal })
		const trial = buildCompactCustodyManifest().schedule[0]
		if (trial === undefined) throw new Error('Missing fixture trial')
		const session = await fixture.driver.open(trial, new AbortController().signal)
		await expect(session.close()).rejects.toBe(refusal)
		expect(fixture.closed.calls).toEqual([[trial.id]])
	})
	it('leases the first scheduled trial over recording fixtures and releases its owner', async () => {
		const fixture = createStudyLeaseFixture({ delay: Promise.resolve() })
		expect(fixture.trial).toEqual(buildCompactCustodyManifest().schedule[0])
		await fixture.lease.open()
		expect(fixture.custody.started.calls).toEqual([[fixture.trial]])
		expect(fixture.driver.opened.calls).toEqual([[fixture.trial]])
		expect(await fixture.lease.close()).toBeUndefined()
		expect(fixture.driver.closed.count).toBe(1)
		fixture.close()
		await expect(fixture.control.wait(Promise.resolve('settled'))).resolves.toBe('settled')
	})
	it('records started trials and finished attempts without replicating custody', async () => {
		const fixture = createStudyStoreFixture()
		const manifest = buildCompactCustodyManifest()
		const trial = manifest.schedule[0]
		if (trial === undefined) throw new Error('Missing fixture trial')
		const sink = await fixture.store.start(trial)
		await expect(sink.append({ event: 'saved', goal: 'write', value: 1 })).resolves.toBeUndefined()
		const attempt = buildCustodyAttempt(manifest, trial)
		await fixture.store.finish(attempt)
		expect(fixture.started.calls).toEqual([[trial]])
		expect(fixture.attempts.calls).toEqual([[attempt]])
	})
})

describe('study meter fixture lifecycle', () => {
	it('owns its primitive lifetimes and closes admission without cancelling completed work', () => {
		const fixture = createStudyMeterFixture()
		fixture.meter
			.admit({ role: 'tool', tokens: 0, bytes: 1 })
			.finish({ role: 'tool', calls: 1, tokens: 0, bytes: 1, duration: 0 })
		fixture.close()
		fixture.close()
		expect(fixture.control.failure).toBeUndefined()
		expect(fixture.meter.usage).toHaveLength(1)
		expect(() => fixture.meter.admit({ role: 'tool', tokens: 0, bytes: 1 })).toThrow(/closed/)
	})
})

describe('study sparse fixture', () => {
	it('builds absent positions, not undefined elements, and keeps the length they count', () => {
		const sparse = buildStudySparse(4, [
			[0, 'a'],
			[2, 'c'],
		])
		expect(sparse).toHaveLength(4)
		expect(Object.keys(sparse)).toEqual(['0', '2'])
		expect(1 in sparse).toBe(false)
		expect(3 in sparse).toBe(false)
		expect(buildStudySparse(2, [])).toHaveLength(2)
		expect(Object.keys(buildStudySparse(2, []))).toEqual([])
	})

	it('copies an array with one absent position and leaves the source untouched', () => {
		const source = ['a', 'b', 'c']
		const hole = buildStudyHole(source, 1)
		expect(hole).toHaveLength(3)
		expect(Object.keys(hole)).toEqual(['0', '2'])
		expect(1 in hole).toBe(false)
		expect(source).toEqual(['a', 'b', 'c'])
		expect(buildStudyHole(source, 0)).not.toBe(buildStudyHole(source, 0))
	})
})

describe('study declaration fixtures', () => {
	it('varies byte allowances without changing the compact horizon or sharing caller data', () => {
		const bytes = { request: 16, goal: 64, trial: 4096, series: 65536 }
		const manifest = buildStudyCapacityManifest(bytes)
		bytes.goal = 128
		expect(manifest.bounds).toEqual({
			request: { duration: 1000, calls: 1, tokens: 1000, bytes: 16 },
			goal: { duration: 2000, calls: 2, tokens: 2000, bytes: 64 },
			trial: { duration: 4000, calls: 4, tokens: 4000, bytes: 4096 },
			series: { duration: 32000, calls: 32, tokens: 32000, bytes: 65536 },
		})
		expect(manifest.schedule.map(({ scenario, arm }) => ({ scenario, arm }))).toEqual([
			{ scenario: 'first', arm: 'small' },
			{ scenario: 'second', arm: 'small' },
		])
	})
	it('keeps both scenarios in the compact custody population', () => {
		const manifest = buildCompactCustodyManifest()
		expect(
			manifest.schedule.map(({ scenario, arm, repetition }) => ({ scenario, arm, repetition })),
		).toEqual([
			{ scenario: 'first', arm: 'small', repetition: 0 },
			{ scenario: 'second', arm: 'small', repetition: 0 },
		])
	})
	it('builds independent declarations and terminal horizons from their actual schedule', () => {
		const first = buildCustodyManifest()
		const second = buildCustodyManifest()
		expect(first).not.toBe(second)
		expect(first.bounds).not.toBe(second.bounds)
		const trial = first.schedule[0]
		if (trial === undefined) throw new Error('Missing fixture trial')
		const attempt = buildCustodyAttempt(first, trial)
		expect(attempt.trial).toEqual(trial)
		expect(attempt.observations.map((observation) => observation.goal)).toEqual(['write', 'read'])
		expect(() => buildCustodyAttempt(first, { ...trial, scenario: 'foreign' })).toThrow(
			'no scenario',
		)
	})
	it('builds terminal horizons that carry explicit execution facts', () => {
		const current = buildCustodyManifest()
		const trial = current.schedule[0]
		if (trial === undefined) throw new Error('Missing fixture trial')
		expect(Object.hasOwn(current, 'version')).toBe(false)
		expect(buildCustodyAttempt(current, trial)).toMatchObject({
			executed: true,
			observations: [{ executed: true }, { executed: true }],
		})
		expect(buildStudyObservation('write', false)).toEqual({
			goal: 'write',
			product: undefined,
			failure: { cause: 'interrupted', message: 'Goal unexecuted: Stopped', role: undefined },
			usage: [],
			duration: 0,
			executed: false,
		})
	})
	it('covers accepted and refused execution shapes', () => {
		expect(new Set(STUDY_EXECUTION_CASES.map(({ valid }) => valid))).toEqual(new Set([true, false]))
		expect(new Set(STUDY_EXECUTION_CASES.map(({ name }) => name)).size).toBe(
			STUDY_EXECUTION_CASES.length,
		)
	})
	it('builds one attempt per scheduled trial with each operational partition represented', () => {
		const manifest = buildCustodyManifest()
		const attempts = buildStudyOperationAttempts(manifest)
		expect(attempts.map((attempt) => attempt.trial.id)).toEqual(
			manifest.schedule.map((trial) => trial.id),
		)
		expect(attempts.map((attempt) => attempt.executed)).toEqual([
			true,
			true,
			true,
			true,
			false,
			true,
			true,
			true,
		])
		expect(attempts.map((attempt) => attempt.failure?.cause)).toEqual([
			undefined,
			'capacity',
			undefined,
			'infrastructure',
			'interrupted',
			'deadline',
			undefined,
			undefined,
		])
	})
	it('rejects each driver open with the supplied error after recording the call', async () => {
		const refusal = new Error('Open refused')
		const fixture = createStudyDriverFixture({ refuse: refusal })
		const trial = buildCompactCustodyManifest().schedule[0]
		if (trial === undefined) throw new Error('Missing fixture trial')
		await expect(fixture.driver.open(trial, new AbortController().signal)).rejects.toBe(refusal)
		expect(fixture.opened.calls).toEqual([[trial]])
	})
	it('builds settings profiles that differ from the base only by their settings', () => {
		const base = buildStudyProfile()
		expect(base.settings).toBeUndefined()
		const distinct = new Set(STUDY_PROFILE_SETTINGS.map((settings) => JSON.stringify(settings)))
		expect(distinct.size).toBe(STUDY_PROFILE_SETTINGS.length)
		for (const settings of STUDY_PROFILE_SETTINGS) {
			const profile = buildStudySettingsProfile(settings)
			expect(profile.settings).toBe(settings)
			expect({ ...profile, settings: undefined }).toEqual(base)
		}
	})
})

describe('study agent trace fixtures', () => {
	const row = { event: 'lookup', goal: 'write', value: { id: 'order-1' } }

	it('records accepted rows in order and runs its hook before each append', async () => {
		const seen: string[] = []
		const fixture = createStudySinkFixture({
			hook: () => {
				seen.push('hook')
			},
		})
		await fixture.sink.append(row)
		await fixture.sink.append({ ...row, event: 'summary' })
		expect(fixture.rows.map(({ event }) => event)).toEqual(['lookup', 'summary'])
		expect(seen).toEqual(['hook', 'hook'])
	})

	it('refuses exactly the named row with the supplied error and keeps the others', async () => {
		const refusal = new Error('Custody refused')
		const fixture = createStudySinkFixture({ refuse: { error: refusal, row: 1 } })
		await fixture.sink.append(row)
		await expect(fixture.sink.append({ ...row, event: 'summary' })).rejects.toBe(refusal)
		await fixture.sink.append({ ...row, event: 'arrival' })
		expect(fixture.rows.map(({ event }) => event)).toEqual(['lookup', 'arrival'])
	})

	it('records every offered row, the refused one included', async () => {
		const fixture = createStudySinkFixture({ refuse: { error: new Error('Full'), row: 0 } })
		await expect(fixture.sink.append(row)).rejects.toThrow('Full')
		await fixture.sink.append({ ...row, event: 'summary' })
		expect(fixture.offered.map(({ event }) => event)).toEqual(['lookup', 'summary'])
		expect(fixture.rows.map(({ event }) => event)).toEqual(['summary'])
	})

	it('joins every message to its own id and reads wire messages back in order', async () => {
		expect(buildStudyAgentOrigins(STUDY_HISTORY_MESSAGES)).toEqual([
			{ origin: 'history', source: 'h1' },
			{ origin: 'history', source: 'h2' },
		])
		expect(buildStudyAgentOrigins([])).toEqual([])
		// The trace built by the fixture reads the same origins through the consumer handler it was given.
		const { trace } = createStudyAgentTrace(true)
		const sink = createStudySinkFixture()
		trace.start('write')
		trace.record({ estimate: 1, projected: 2 }, { messages: STUDY_HISTORY_MESSAGES })
		await trace.flush(sink.sink)
		expect(requireStudyRecord(sink.rows[0]?.value).origins).toEqual([
			{ origin: 'history', source: 'h1' },
			{ origin: 'history', source: 'h2' },
		])
		const body = JSON.stringify({
			messages: [
				{ role: 'user', content: 'One' },
				{ role: 'assistant', content: 'Two' },
			],
		})
		expect(readOllamaMessages(body)).toEqual([
			{ role: 'user', content: 'One' },
			{ role: 'assistant', content: 'Two' },
		])
		expect(() => readOllamaMessages('{"messages":[{"role":"user"}]}')).toThrow(
			'Invalid chat message',
		)
		expect(() => readOllamaMessages('{}')).toThrow('Invalid chat request')
	})
})

describe('study script fixtures', () => {
	it('builds a complete empty response and applies only the supplied changes', () => {
		expect(buildStudyScriptResponse()).toEqual({
			content: '',
			calls: [],
			consume: undefined,
			abort: undefined,
			tokens: undefined,
			bytes: undefined,
		})
		expect(buildStudyScriptResponse({ content: 'done', abort: true })).toMatchObject({
			content: 'done',
			abort: true,
			calls: [],
		})
	})

	it('supplies disjoint valid and invalid response populations and a call population beyond any consumer bound', () => {
		expect(STUDY_SCRIPT_VALID_RESPONSES.length).toBeGreaterThan(0)
		expect(STUDY_SCRIPT_INVALID_RESPONSES.length).toBeGreaterThan(0)
		for (const response of STUDY_SCRIPT_VALID_RESPONSES)
			expect(STUDY_SCRIPT_INVALID_RESPONSES).not.toContain(response)
		expect(STUDY_SCRIPT_MANY_CALLS.every((call) => call === STUDY_SCRIPT_CALL)).toBe(true)
		expect(STUDY_SCRIPT_MANY_CALLS.length).toBeGreaterThan(8)
	})

	it('builds a plan over the real meter whose sink records rows and whose workload is separate from the meter', async () => {
		const meter = createStudyScriptMeter(500, 50)
		try {
			const fixture = createStudyScriptFixture(meter, [buildStudyScriptResponse()])
			expect(fixture.plan.goal).toBe('script')
			expect(fixture.plan.responses).toHaveLength(1)
			expect(fixture.plan.workload).toBe(fixture.workload)
			expect(fixture.workload.signal).not.toBe(meter.control.signal)
			await fixture.plan.context.evidence.append({ event: 'probe', goal: 'script', value: 1 })
			expect(fixture.rows.calls).toEqual([[{ event: 'probe', goal: 'script', value: 1 }]])
			const ticket = await fixture.plan.context.meter.admit({
				role: 'agent',
				tokens: 50,
				bytes: 500,
			})
			expect(ticket.settled).toBe(false)
			ticket.finish({ role: 'agent', calls: 1, tokens: 50, bytes: 500, duration: 0 })
			expect(ticket.settled).toBe(true)
		} finally {
			meter.close()
		}
	})

	it('sizes every enclosing scope for the requested number of full-size requests', async () => {
		const meter = createStudyScriptMeter(500, 50, 2)
		try {
			const first = await meter.meter.admit({ role: 'agent', tokens: 1, bytes: 500 })
			const second = await meter.meter.admit({ role: 'agent', tokens: 1, bytes: 500 })
			first.finish({ role: 'agent', calls: 1, tokens: 1, bytes: 500, duration: 0 })
			second.finish({ role: 'agent', calls: 1, tokens: 1, bytes: 500, duration: 0 })
			// The two settled requests fill the scope allowance, so a third reservation is refused.
			expect(() => meter.meter.admit({ role: 'agent', tokens: 1, bytes: 500 })).toThrow(
				'cannot admit',
			)
		} finally {
			meter.close()
		}
	})

	it('pins the declared serving identities of the Ollama provider fixture', () => {
		expect(STUDY_OLLAMA_PROVIDER).toMatchObject({
			model: 'model',
			judge: 'judge',
			digest: { model: 'a'.repeat(64), judge: 'b'.repeat(64) },
		})
	})
})

describe('study protocol fixtures', () => {
	it('serves queued replies only at the head of the queue and reports the unserved rest', async () => {
		const queued = [
			{ path: '/api/tags', body: 'tags' },
			{ path: '/api/chat', body: 'chat' },
		] as const
		const wire = createOllamaFetch(queued)
		expect(wire.replies).toEqual(queued)
		// A path that is not at the head of the queue is answered by default and leaves the queue whole.
		const early = await wire.fetch('http://127.0.0.1/api/chat', { method: 'POST', body: '{}' })
		expect(await early.text()).not.toBe('chat')
		expect(wire.replies).toEqual(queued)
		expect(await (await wire.fetch('http://127.0.0.1/api/tags')).text()).toBe('tags')
		expect(wire.replies).toEqual([queued[1]])
		expect(await (await wire.fetch('http://127.0.0.1/api/chat')).text()).toBe('chat')
		expect(wire.replies).toEqual([])
		expect(wire.requests.map(({ path }) => path)).toEqual(['/api/chat', '/api/tags', '/api/chat'])
	})

	it('claims the head reply only for its own path and then serves the next one', () => {
		const tags = { path: '/api/tags', body: 'tags' }
		const chat = { path: '/api/chat', body: 'chat' }
		const queue = new OllamaReplyQueue([tags, chat])
		expect(queue.backlog).toEqual([tags, chat])
		expect(queue.claim('/api/chat')).toBeUndefined()
		expect(queue.backlog).toEqual([tags, chat])
		expect(queue.claim('/api/tags')).toBe(tags)
		expect(queue.backlog).toEqual([chat])
		expect(queue.claim('/api/tags')).toBeUndefined()
		expect(queue.claim('/api/chat')).toBe(chat)
		expect(queue.backlog).toEqual([])
		expect(queue.claim('/api/chat')).toBeUndefined()
	})

	it('owns its replies after the caller changes the array it was built from', () => {
		const tags = { path: '/api/tags', body: 'tags' }
		const replies = [tags]
		const queue = new OllamaReplyQueue(replies)
		replies.splice(0, replies.length, { path: '/api/chat', body: 'chat' })
		expect(queue.claim('/api/chat')).toBeUndefined()
		expect(queue.claim('/api/tags')).toBe(tags)
	})

	it('receives a request an aborted signal refuses without claiming its queued reply', async () => {
		const queued = [{ path: '/api/chat', body: 'chat' }]
		const wire = createOllamaFetch(queued)
		const controller = new AbortController()
		controller.abort()
		await expect(
			wire.fetch('http://127.0.0.1/api/chat', { signal: controller.signal }),
		).rejects.toMatchObject({ name: 'AbortError' })
		expect(wire.requests.map(({ path }) => path)).toEqual(['/api/chat'])
		expect(wire.replies).toEqual(queued)
		expect(await (await wire.fetch('http://127.0.0.1/api/chat')).text()).toBe('chat')
		expect(wire.replies).toEqual([])
	})

	it('reads the tool receipts of a chat request in message order and refuses a malformed message', () => {
		const body = JSON.stringify({
			messages: [
				{ role: 'user', content: 'ask' },
				{ role: 'tool', content: 'first' },
				{ role: 'assistant', content: 'between' },
				{ role: 'tool', content: 'second' },
			],
		})
		expect(readOllamaToolResults(body)).toEqual(['first', 'second'])
		expect(readOllamaToolResults(JSON.stringify({ messages: [] }))).toEqual([])
		expect(() => readOllamaToolResults('{}')).toThrow('Invalid chat request')
		expect(() => readOllamaToolResults(JSON.stringify({ messages: [7] }))).toThrow(
			'Invalid chat message',
		)
		expect(() =>
			readOllamaToolResults(JSON.stringify({ messages: [{ role: 'tool', content: 7 }] })),
		).toThrow('Invalid tool receipt')
	})

	it('drains a provider stream into its yielded deltas and its returned result', async () => {
		const meter = createStudyScriptMeter(1000, 100)
		try {
			const fixture = createStudyScriptFixture(meter, [
				buildStudyScriptResponse({ content: 'looking', calls: [STUDY_SCRIPT_CALL] }),
			])
			const script = new StudyAgentScript({ bytes: 1000, model: STUDY_SCRIPT_MODEL })
			script.prepare(fixture.plan)
			const drained = await readProviderStream(
				script.stream(STUDY_SCRIPT_MESSAGES, meter.control.signal),
			)
			expect(drained.deltas).toEqual([{ channel: 'content', text: 'looking' }])
			expect(drained.result).toEqual({ content: 'looking', tools: [STUDY_SCRIPT_CALL] })
		} finally {
			meter.close()
		}
	})
})

describe('study fixture observation views', () => {
	const row = { event: 'lookup', goal: 'write', value: { id: 'order-1' } }

	it('lends one live view of the records a log owns, in the order they were appended', () => {
		const log = new StudyLog<string>()
		const first = log.entries
		expect(first).toEqual([])
		log.append('a')
		log.append('b')
		expect(first).toEqual(['a', 'b'])
		expect(log.entries).toBe(first)
		expect(new StudyLog<string>().entries).not.toBe(first)
	})

	it('shows a sink fixture reference its later accepted and offered rows', async () => {
		const fixture = createStudySinkFixture({ refuse: { error: new Error('Full'), row: 1 } })
		const rows = fixture.rows
		const offered = fixture.offered
		expect([rows.length, offered.length]).toEqual([0, 0])
		await fixture.sink.append(row)
		await expect(fixture.sink.append({ ...row, event: 'summary' })).rejects.toThrow('Full')
		expect(rows.map(({ event }) => event)).toEqual(['lookup'])
		expect(offered.map(({ event }) => event)).toEqual(['lookup', 'summary'])
		expect(fixture.rows).toBe(rows)
		expect(fixture.offered).toBe(offered)
	})

	it('shows an observer fixture reference its later readings and requests', async () => {
		const fixture = createAgentObserver(createOllamaFetch(), undefined, false)
		const measurements = fixture.measurements
		const requests = fixture.requests
		expect([measurements.length, requests.length]).toEqual([0, 0])
		await fixture.observer.generate(
			STUDY_AGENT_MESSAGES,
			new AbortController().signal,
			STUDY_AGENT_TOOLS,
			STUDY_AGENT_OPTIONS,
		)
		expect([measurements.length, requests.length]).toEqual([1, 1])
		expect(requests[0]?.messages).toEqual(STUDY_AGENT_MESSAGES)
		expect(fixture.measurements).toBe(measurements)
		expect(fixture.requests).toBe(requests)
	})

	it('shows a fetch fixture reference the requests it receives later, an aborted one included', async () => {
		const wire = createOllamaFetch([{ path: '/api/chat', body: 'chat' }])
		const requests = wire.requests
		expect(requests).toEqual([])
		await wire.fetch('http://127.0.0.1/api/chat', { method: 'POST', body: '{"a":1}' })
		const controller = new AbortController()
		controller.abort()
		await expect(
			wire.fetch('http://127.0.0.1/api/tags', { signal: controller.signal }),
		).rejects.toMatchObject({ name: 'AbortError' })
		expect(requests).toEqual([
			{ path: '/api/chat', body: '{"a":1}' },
			{ path: '/api/tags', body: '' },
		])
		expect(wire.requests).toBe(requests)
	})
})

describe('study settlement reader', () => {
	it('reads a pending promise as unsettled and a fulfilled or rejected promise as settled', async () => {
		const deferred = Promise.withResolvers<void>()
		expect(await readSettled(deferred.promise)).toBe(false)
		deferred.resolve()
		expect(await readSettled(deferred.promise)).toBe(true)
		const refused = Promise.reject(new Error('refused'))
		expect(await readSettled(refused)).toBe(true)
		await expect(refused).rejects.toThrow('refused')
	})
})

describe('Ollama admission witness tables', () => {
	it('retains invalid capture lengths, malformed terminals and raw invalid bytes', () => {
		expect(STUDY_OLLAMA_CAPTURE_LENGTHS).toContain(1.5)
		expect(STUDY_OLLAMA_CAPTURE_LENGTHS).toContain('2')
		expect(STUDY_OLLAMA_CAPTURE_LENGTHS.some((value) => Object.is(value, -0))).toBe(true)
		expect(
			STUDY_OLLAMA_RECORDING_FAILURES.find((row) => row.name === 'nonfinite usage')?.body,
		).toContain('1e999')
		expect(STUDY_OLLAMA_UNVERSIONED_BODIES).toContain('not json')
		expect(STUDY_OLLAMA_METADATA_FAILURES.map((row) => row.name)).toEqual([
			'wrong digest',
			'redirect',
			'oversized reply',
			'slow reply',
		])
		expect(STUDY_OLLAMA_BYTE_FAILURES[0]?.chunks?.[0]).toEqual(new Uint8Array([0xff, 10]))
	})
})

describe('study daemon declaration fixtures', () => {
	it('builds an inert daemon declaration with matching provider and inventory identities', () => {
		const provider = buildStudyDaemonProvider()
		expect(provider.daemon?.models).toEqual([
			{ name: provider.model, digest: provider.digest.model },
		])
		expect(provider.daemon).not.toHaveProperty('version')
		expect(provider.daemon).not.toHaveProperty('digest')
		expect(buildStudyDaemonRefusals(provider)).toContainEqual({
			...provider,
			daemon: { ...provider.daemon, digest: 'b'.repeat(64) },
		})
		expect(buildStudyDaemonRefusals(provider)).toContainEqual({
			...provider,
			url: 'http://127.0.0.1:11434',
		})
		expect(buildStudyDaemonRefusals(provider)).toContainEqual({
			...provider,
			daemon: { ...provider.daemon, executable: 'ollama' },
		})
		expect(buildStudyDaemonRefusals(provider)).toContainEqual({
			...provider,
			daemon: {
				...provider.daemon,
				models: [
					...(provider.daemon?.models ?? []),
					{ name: 'maintenance-only', digest: 'd'.repeat(64) },
				],
			},
		})
	})
})

describe('study core declaration and history builders', () => {
	it('builds independent definitions, scenarios, rubrics, manifests, assessments, and judgments', () => {
		const definition = buildStudyDefinition({ retries: 0 })
		expect(definition).toMatchObject({ name: 'study', arms: ['small', 'large'], retries: 0 })
		const scenario = buildStudyScenario('custom')
		expect(scenario.id).toBe('custom')
		expect(scenario.goals.map((goal) => goal.id)).toEqual(['write', 'read'])
		const rubric = buildStudyRubric()
		expect(rubric.criteria).toHaveLength(4)
		const manifest = buildStudyManifest()
		expect(manifest.schedule).toHaveLength(8)
		const repetition = buildStudyRepetitionManifest()
		expect(repetition.schedule).toHaveLength(2)
		expect(repetition.scenarios.map((entry) => entry.id)).toEqual(['first'])
		const judgment = buildStudyJudgment('r1-s1-a1', 'first-read', 'unsuccessful', 'trace')
		expect(judgment).toMatchObject({
			trial: 'r1-s1-a1',
			criterion: 'first-read',
			verdict: 'unsuccessful',
			method: 'trace',
		})
		const assessment = buildStudyAssessment(manifest.schedule, [judgment])
		expect(assessment.attempts).toHaveLength(8)
		expect(assessment.judgments).toEqual([judgment])
		const trial = manifest.schedule[0]
		if (trial === undefined) throw new Error('Missing fixture trial')
		const failure = buildStudyFailure('deadline', 'Timed out')
		const attempt = buildStudyAttempt(trial, true, [buildStudyObservation('write', true)], failure)
		expect(attempt).toMatchObject({ trial, executed: true, failure })
	})

	it('accumulates executed goals per session and runs an agent series to completion', async () => {
		const session = new StudyHistorySession()
		expect(await session.execute({ id: 'first', input: {} })).toEqual({
			value: 'first',
			partial: false,
		})
		expect(await session.execute({ id: 'second', input: {} })).toEqual({
			value: 'first,second',
			partial: false,
		})
		await expect(session.close()).resolves.toBeUndefined()
		const driver = createStudyHistoryDriver()
		const trial = buildCompactCustodyManifest().schedule[0]
		if (trial === undefined) throw new Error('Missing fixture trial')
		const meterFixture = createStudyMeterFixture()
		try {
			const opened = await driver.open(trial, new AbortController().signal)
			const evidence = await createStudyStoreFixture().store.start(trial)
			expect(
				await opened.execute(
					{ id: 'one', input: {} },
					{ signal: new AbortController().signal, meter: meterFixture.meter, evidence },
				),
			).toEqual({ value: 'one', partial: false })
			await opened.close()
		} finally {
			meterFixture.close()
		}
		const series = await executeStudyAgentSeries()
		expect(series.attempts).toHaveLength(2)
		expect(series.results.length).toBeGreaterThan(0)
	})
})

describe('study agent and Ollama helper fixtures', () => {
	it('builds Ollama wire rows, streams, tool calls, and queued fixture replies', async () => {
		const row = JSON.parse(buildOllamaRow({ content: 'ok', prompt: 4, completion: 1 }))
		expect(row).toMatchObject({
			model: 'model',
			done: true,
			done_reason: 'stop',
			message: { role: 'assistant', content: 'ok' },
			prompt_eval_count: 4,
			eval_count: 1,
		})
		const streamLines = buildOllamaStream(['a', 'b'], { prompt: 3 }).trim().split('\n')
		expect(streamLines).toHaveLength(3)
		expect(JSON.parse(streamLines[0] ?? '')).toMatchObject({
			done: false,
			message: { content: 'a' },
		})
		const callRow = JSON.parse(buildOllamaCall({ prompt: 5 }))
		expect(callRow.message.tool_calls).toEqual([
			{ function: { name: 'lookup', arguments: { id: 'order-1' } } },
		])
		const queue = new OllamaReplyQueue([{ path: '/api/tags', body: 'queued-tags' }])
		const replyHandler = createOllamaReply(queue)
		const response = await replyHandler(
			{ path: '/api/tags', method: 'GET', headers: {}, body: '' },
			new AbortController().signal,
		)
		expect(await response?.text()).toBe('queued-tags')
	})

	it('provides the agent runtime, judge fixtures, latch, observed call, error, and ceilings', async () => {
		const runtime = createAgentRuntime()
		expect(runtime.estimateRequest({ messages: STUDY_AGENT_MESSAGES })).toBeGreaterThan(0)
		expect(runtime.measureRequest({ messages: STUDY_AGENT_MESSAGES }).tools).toBe(0)
		const wire = createOllamaFetch()
		const judge = createOllamaJudgeFixture(STUDY_OLLAMA_ORIGIN, wire.fetch)
		expect(judge.name).toBe('ollama')
		expect(judge.model).toContain('"judge"')
		const calls = createRecorder<readonly []>()
		const rejected = createRejectedStudyJudge(new Error('judge down'), () => calls.handler())
		await expect(
			rejected.ask({ state: 'check', questions: {} }, new AbortController().signal),
		).rejects.toThrow('judge down')
		expect(calls.count).toBe(1)
		const latch = createStudyLatch({ error: new Error('latched') })
		expect(() => latch.check()).toThrow('latched')
		latch.fail('recorded-failure')
		expect(latch.checks.count).toBe(1)
		expect(latch.failures.calls).toEqual([['recorded-failure']])
		const ids = createRecorder<readonly []>()
		const names = createRecorder<readonly []>()
		const reads = createRecorder<readonly []>()
		const observed = createObservedStudyCall(
			() => ids.handler(),
			() => names.handler(),
			() => reads.handler(),
			{ ok: true },
		)
		expect([observed.id, observed.name, observed.arguments]).toEqual(['c1', 'write', { ok: true }])
		expect([ids.count, names.count, reads.count]).toEqual([1, 1, 1])
		const derived = new DerivedStudyError()
		expect(derived.name).toBe('DerivedStudyError')
		expect(derived.code).toBe('CONFIG')
		expect(new StudyFieldCeiling()).toMatchObject({ layer: 'model', max: 100, consumed: 101 })
		expect(new StudyAccessorCeiling()).toMatchObject({ layer: 'model', max: 100, consumed: 101 })
	})

	it('builds lockstep labels and contract cases with positive and negative samples', () => {
		const labels = buildStudyLockstepLabels()
		expect(labels.packet).toMatch(/^[a-f0-9]{64}$/)
		expect(labels.judgments).toHaveLength(1)
		const cases = buildStudyContractCases()
		expect(cases.length).toBeGreaterThan(0)
		for (const entry of cases) {
			expect(entry.wire.is(entry.positive)).toBe(true)
			expect(entry.guard(entry.positive)).toBe(true)
			expect(entry.wire.is(entry.negative)).toBe(false)
		}
	})
})
