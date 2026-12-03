import type { StudyOllamaRequest } from '../../../../src/server/ollama/types.js'
import { describe, expect, it } from 'vitest'
import { captureError, requireValue } from '@orkestrel/test'
import { extractMetrics } from '@orkestrel/ollama'
import { StudyError } from '../../../../src/core/errors.js'
import { readStudyFailure } from '../../../../src/core/engines/helpers.js'
import {
	buildStudyOllamaKey,
	matchesStudyKeyedRoles,
	splitStudyOllamaChunks,
	buildStudyOllamaModels,
	collectStudyOllamaModels,
	buildStudyOllamaRaw,
	buildStudyOllamaOptions,
	buildStudyOllamaTelemetry,
	readStudyOllamaDigest,
	readStudyOllamaFailure,
	readStudyOllamaRequest,
	readStudyOllamaSupport,
	readStudyOllamaTerminal,
	readStudyOllamaTelemetry,
	validateStudyOllamaCompletion,
	validateStudyOllamaInventory,
	validateStudyOllamaRoles,
	buildStudyOllamaBytes,
	validateStudyOllamaCapture,
	validateStudyOllamaStep,
	describeStudyReplayDifference,
} from '../../../../src/server/ollama/helpers.js'
import {
	STUDY_OLLAMA_OPTIONS,
	STUDY_OLLAMA_ORIGIN,
	STUDY_OLLAMA_PROVIDER,
} from '../../../setupStudy.js'
import {
	STUDY_OLLAMA_FAILURE_CASES,
	STUDY_OLLAMA_NO_FAILURES,
	buildOllamaTransportOptions,
	STUDY_OLLAMA_NATIVE_ERROR,
	buildOllamaStep,
	buildOllamaDeclaration,
	OllamaExchangeRecorder,
	buildStudyExchangeHistory,
} from '../../../setupServer.js'

describe('study Ollama triage and replay difference helpers', () => {
	it('projects the triage pin and admits only its System One request policy', () => {
		const provider = {
			...STUDY_OLLAMA_PROVIDER,
			triage: 'decision',
			digest: { ...STUDY_OLLAMA_PROVIDER.digest, triage: 'c'.repeat(64) },
		}
		expect(buildStudyOllamaModels(provider).triage).toEqual({
			name: 'decision',
			digest: 'c'.repeat(64),
		})
		const options = buildOllamaTransportOptions(STUDY_OLLAMA_ORIGIN, {
			roles: { triage: { model: 'judge', tokens: 128 } },
		})
		const request = readStudyOllamaRequest(
			options,
			'triage',
			new URL('/v1/systemone', options.url),
			{
				method: 'POST',
				body: '{"model":"judge","state":"decide","questions":{}}',
			},
		)
		expect(request).toMatchObject({
			role: 'triage',
			model: 'judge',
			path: '/v1/systemone',
			tokens: 128,
			options: {},
		})
		expect(() =>
			readStudyOllamaRequest(options, 'triage', new URL('/v1/systemone', options.url), {
				method: 'POST',
				body: '{"model":"other","state":"decide","questions":{}}',
			}),
		).toThrow('declared model')
		expect(() =>
			readStudyOllamaRequest(options, 'triage', new URL('/v1/systemone', options.url), {
				method: 'POST',
				body: '{"model":"judge","state":"decide","questions":{},"stream":false}',
			}),
		).toThrow('declared model')
		expect(() =>
			validateStudyOllamaRoles({ triage: { model: 'judge', tokens: 0 } }, options.models),
		).toThrow('positive safe token ceiling')
	})

	it('describes the first replay member and retains byte details with a maximum-length goal', () => {
		const expected = {
			...requireValue(buildStudyExchangeHistory().exchanges[3]?.attempt),
			goal: 'g'.repeat(128),
		}
		const body = Buffer.from(expected.body, 'base64')
		const request = {
			ordinal: expected.ordinal,
			path: expected.path,
			method: expected.method,
			role: expected.role,
			body,
		}
		expect(describeStudyReplayDifference(expected, request)).toBeUndefined()
		const changed = Buffer.from(body.toString().replace('remember', 'Remember'))
		const reason = requireValue(
			describeStudyReplayDifference(expected, { ...request, body: changed }),
		)
		expect(reason.length).toBeLessThanOrEqual(256)
		expect(reason).toContain(`goal=${expected.goal}`)
		expect(reason).toContain(
			`member=body offset=${body.indexOf('remember')} sizes=${body.length}/${changed.length}`,
		)
		expect(
			describeStudyReplayDifference(expected, {
				...request,
				path: '/api/version',
				method: 'GET',
				role: 'metadata',
				body: changed,
			}),
		).toContain('member=path')
		expect(
			describeStudyReplayDifference(expected, {
				...request,
				method: 'GET',
				role: 'metadata',
				body: changed,
			}),
		).toContain('member=method')
		expect(
			describeStudyReplayDifference(expected, { ...request, role: 'judge', body: changed }),
		).toContain('member=role')
		expect(describeStudyReplayDifference(undefined, request)).toContain(
			`ordinal=${expected.ordinal}`,
		)
		expect(describeStudyReplayDifference(undefined, request)).toContain('member=none')
	})
})

const options = buildOllamaTransportOptions(STUDY_OLLAMA_ORIGIN)
const agentPolicy = requireValue(options.roles.agent)
const judgePolicy = requireValue(options.roles.judge)
const room = options.room
const chat = `${STUDY_OLLAMA_ORIGIN}/api/chat`
const agentBody = { model: 'model', stream: true, think: false, options: STUDY_OLLAMA_OPTIONS }
const finished = { model: 'model', done: true, done_reason: 'stop', message: { content: 'ok' } }
const agentRequest: StudyOllamaRequest = {
	role: 'agent',
	path: '/api/chat',
	model: 'model',
	output: 512,
	bytes: 1,
	options: STUDY_OLLAMA_OPTIONS,
	strict: false,
	length: false,
}
const judgeRequest: StudyOllamaRequest = {
	...agentRequest,
	role: 'judge',
	path: '/api/generate',
	model: 'judge',
	output: 1,
	length: true,
}

describe('recording declaration and byte helpers', () => {
	it('encodes byte receipts without text normalization', () => {
		expect(buildStudyOllamaBytes(new Uint8Array([97, 98, 99]))).toEqual({
			body: 'YWJj',
			size: 3,
			digest: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		})
		expect(buildStudyOllamaBytes(new Uint8Array())).toEqual({
			body: '',
			size: 0,
			digest: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
		})
	})

	it('requires a complete recording group and contiguous policies', () => {
		expect(() => validateStudyOllamaCapture(options)).not.toThrow()
		expect(() =>
			validateStudyOllamaCapture({
				...options,
				exchanges: new OllamaExchangeRecorder({ ...buildOllamaDeclaration(), trial: '' }),
			}),
		).toThrow(expect.objectContaining({ code: 'CONFIG' }))
		const recorded = {
			...options,
			exchanges: new OllamaExchangeRecorder(),
		}
		expect(() => validateStudyOllamaCapture(recorded)).not.toThrow()
		expect(() =>
			validateStudyOllamaCapture({
				...recorded,
				exchanges: new OllamaExchangeRecorder(
					buildOllamaDeclaration([buildOllamaStep('capture', undefined, 'agent', 2)]),
				),
			}),
		).toThrow(expect.objectContaining({ code: 'CONFIG' }))
	})

	it('requires the declared goal and byte content independently of the supplied receipt', () => {
		const exact = buildOllamaStep('exact', JSON.stringify(agentBody))
		const request = { ...agentRequest, bytes: Buffer.byteLength(JSON.stringify(agentBody)) }
		expect(() =>
			validateStudyOllamaStep(exact, 'first', request, JSON.stringify(agentBody)),
		).not.toThrow()
		expect(() =>
			validateStudyOllamaStep(exact, 'second', request, JSON.stringify(agentBody)),
		).toThrow(expect.objectContaining({ code: 'FAULT' }))
		expect(() =>
			validateStudyOllamaStep(exact, 'first', request, `${JSON.stringify(agentBody)} `),
		).toThrow(expect.objectContaining({ code: 'FAULT' }))
	})
})

describe('buildStudyOllamaModels', () => {
	it('pins the model and the judge when both are declared', () => {
		expect(buildStudyOllamaModels(STUDY_OLLAMA_PROVIDER)).toEqual({
			model: { name: 'model', digest: 'a'.repeat(64) },
			judge: { name: 'judge', digest: 'b'.repeat(64) },
		})
	})

	it('pins the model alone when the provider declares no judge', () => {
		const models = buildStudyOllamaModels({
			...STUDY_OLLAMA_PROVIDER,
			judge: undefined,
			digest: { model: STUDY_OLLAMA_PROVIDER.digest.model, judge: undefined },
		})
		expect(models).toEqual({ model: { name: 'model', digest: 'a'.repeat(64) } })
		expect(Object.keys(models)).toEqual(['model'])
	})

	it('pins no judge when its digest is missing', () => {
		const models = buildStudyOllamaModels({
			...STUDY_OLLAMA_PROVIDER,
			digest: { model: STUDY_OLLAMA_PROVIDER.digest.model, judge: undefined },
		})
		expect(Object.keys(models)).toEqual(['model'])
	})

	it('pins no judge when its name is missing', () => {
		expect(
			Object.keys(buildStudyOllamaModels({ ...STUDY_OLLAMA_PROVIDER, judge: undefined })),
		).toEqual(['model'])
	})
})

describe('buildStudyOllamaOptions', () => {
	it('adds both native fields as false for a strict policy', () => {
		const settings = buildStudyOllamaOptions({ ...agentPolicy, strict: true })
		expect(settings.truncate).toBe(false)
		expect(settings.shift).toBe(false)
		expect(Object.keys(settings)).toEqual(['model', 'options', 'think', 'truncate', 'shift'])
	})

	it('omits both native keys for a policy that is not strict', () => {
		const settings = buildStudyOllamaOptions({ ...agentPolicy, strict: false })
		expect('truncate' in settings).toBe(false)
		expect('shift' in settings).toBe(false)
		expect(Object.keys(settings)).toEqual(['model', 'options', 'think'])
	})

	it('keeps a false think flag and the policy model', () => {
		const settings = buildStudyOllamaOptions({ ...agentPolicy, think: false })
		expect(settings.think).toBe(false)
		expect(settings.model).toBe(agentPolicy.model)
		expect(buildStudyOllamaOptions({ ...agentPolicy, think: true }).think).toBe(true)
	})

	it('carries the options object by identity with its key order', () => {
		const settings = buildStudyOllamaOptions(agentPolicy)
		expect(settings.options).toBe(agentPolicy.options)
		expect(Object.keys(requireValue(settings.options))).toEqual(Object.keys(STUDY_OLLAMA_OPTIONS))
	})

	it('projects no length allowance', () => {
		expect('length' in buildStudyOllamaOptions({ ...agentPolicy, length: true })).toBe(false)
		expect('length' in buildStudyOllamaOptions(judgePolicy)).toBe(false)
	})
})

describe('readStudyOllamaFailure', () => {
	it('retains the native model context limit and prompt reading', () => {
		expect(
			readStudyOllamaFailure({ error: STUDY_OLLAMA_NATIVE_ERROR }, 'judge')?.context?.stop,
		).toEqual({ layer: 'model', id: 'num_ctx', max: 2048, consumed: 8204 })
	})
	it.each(STUDY_OLLAMA_FAILURE_CASES)('reads $name as $code', ({ value, status, code, reason }) => {
		const failure = readStudyOllamaFailure(value, 'judge', status)
		expect(failure).toBeInstanceOf(StudyError)
		expect(failure?.code).toBe(code)
		expect(failure?.context).toMatchObject({
			cause: code === 'CAPACITY' ? 'capacity' : 'infrastructure',
			role: 'judge',
			stop:
				code === 'CAPACITY'
					? { layer: 'model', id: 'num_ctx', max: 2048, consumed: 8204 }
					: undefined,
		})
		for (const fragment of reason) expect(failure?.message).toContain(fragment)
	})

	it('reads no failure from a value without an error member', () => {
		for (const value of STUDY_OLLAMA_NO_FAILURES)
			expect(readStudyOllamaFailure(value, 'agent')).toBeUndefined()
	})
})

describe('readStudyOllamaTerminal', () => {
	it('retains the judge role and unknown usage when terminal counts are malformed', () => {
		const error = captureError(() =>
			readStudyOllamaTerminal(
				{ ...finished, prompt_eval_count: -1 },
				{ ...agentRequest, role: 'judge' },
			),
		)
		expect(error).toMatchObject({
			code: 'FAULT',
			context: {
				cause: 'infrastructure',
				message: 'Malformed Ollama usage',
				role: 'judge',
			},
		})
		expect(readStudyFailure(error)).toEqual({
			cause: 'infrastructure',
			message: 'Malformed Ollama usage',
			role: 'judge',
		})
		expect(error).not.toHaveProperty('prompt')
		expect(error).not.toHaveProperty('completion')
	})
	it('keeps absent and partial usage unknown and reads complete usage exactly', () => {
		expect(readStudyOllamaTerminal(finished, agentRequest)).toEqual({
			prompt: undefined,
			completion: undefined,
			reason: 'stop',
		})
		expect(readStudyOllamaTerminal({ ...finished, prompt_eval_count: 7 }, agentRequest)).toEqual({
			prompt: 7,
			completion: undefined,
			reason: 'stop',
		})
		expect(
			readStudyOllamaTerminal({ ...finished, prompt_eval_count: 7, eval_count: 2 }, agentRequest),
		).toEqual({ prompt: 7, completion: 2, reason: 'stop' })
	})

	it('returns no terminal for a valid nonterminal row', () => {
		const row = { model: 'model', done: false, message: { content: 'par' } }
		expect(readStudyOllamaTerminal(row, agentRequest)).toBeUndefined()
	})

	it.each([
		['a negative count', { prompt_eval_count: -1 }],
		['a fractional count', { eval_count: 1.5 }],
		['a text count', { prompt_eval_count: '7' }],
	] as const)('refuses %s as malformed usage attributed to its role', (_name, usage) => {
		const row = { ...finished, ...usage }
		const outcome = captureError(() => readStudyOllamaTerminal(row, agentRequest))
		expect(readStudyFailure(outcome)).toEqual({
			cause: 'infrastructure',
			message: 'Malformed Ollama usage',
			role: 'agent',
		})
	})

	it.each([
		['a non-record row', 'done', 'Malformed Ollama response row'],
		['another model', { model: 'other', done: false, message: { content: '' } }, 'differs'],
		['a missing message', { model: 'model', done: false }, 'Malformed Ollama message'],
		[
			'malformed tool calls',
			{ model: 'model', done: false, message: { content: '', tool_calls: {} } },
			'Malformed Ollama tool calls',
		],
		[
			'a missing finish reason',
			{ model: 'model', done: true, message: { content: '' } },
			'Missing Ollama finish reason',
		],
	] as const)('refuses %s', (_name, row, message) => {
		expect(() => readStudyOllamaTerminal(row, agentRequest)).toThrow(message)
	})

	it('throws a native error row before any other check', () => {
		expect(() =>
			readStudyOllamaTerminal({ error: 'model failed', done: 'invalid' }, agentRequest),
		).toThrow('Ollama error: model failed')
	})

	it('reads triage envelopes without runtime agent imports and refuses invalid model or non-integer usage', () => {
		const triageRequest = { ...agentRequest, role: 'triage' as const, path: '/v1/systemone' }
		expect(
			readStudyOllamaTerminal(
				{ model: 'model', answers: {}, usage: { input_tokens: 12, output_tokens: null } },
				triageRequest,
			),
		).toEqual({ prompt: 12, completion: undefined, reason: undefined })
		expect(
			readStudyOllamaTerminal(
				{ answers: {}, usage: { input_tokens: 0, output_tokens: 3 } },
				triageRequest,
			),
		).toEqual({ prompt: 0, completion: 3, reason: undefined })
		for (const bad of [
			{ model: 'other', answers: {} },
			{ model: 'model' },
			{ answers: {}, usage: { input_tokens: -1, output_tokens: 3 } },
			{ answers: {}, usage: { input_tokens: 1.5, output_tokens: 3 } },
			{ answers: {}, usage: { output_tokens: 2.5 } },
			{ answers: {}, usage: { output_tokens: -0.5 } },
			{ answers: {}, usage: { input_tokens: Number.NaN } },
			{ answers: {}, usage: { output_tokens: Number.POSITIVE_INFINITY } },
		])
			expect(() => readStudyOllamaTerminal(bad, triageRequest)).toThrow(
				'Malformed System One response envelope or model',
			)
	})
})

describe('validateStudyOllamaCompletion', () => {
	it('retains each completion ceiling and leaves an unreported completion unknown', () => {
		const window = captureError(() =>
			validateStudyOllamaCompletion(
				{ prompt: 32129, completion: 2, reason: 'stop' },
				room,
				agentRequest,
			),
		)
		expect(readStudyFailure(window).stop).toEqual({
			layer: 'window',
			id: 'Context room',
			max: 32128,
			consumed: 32129,
		})
		const over = captureError(() =>
			validateStudyOllamaCompletion(
				{ prompt: 7, completion: 513, reason: 'stop' },
				room,
				agentRequest,
			),
		)
		expect(readStudyFailure(over).stop).toEqual({
			layer: 'model',
			id: 'num_predict',
			max: 512,
			consumed: 513,
		})
		const exact = captureError(() =>
			validateStudyOllamaCompletion(
				{ prompt: 7, completion: 512, reason: 'stop' },
				room,
				agentRequest,
			),
		)
		expect(readStudyFailure(exact).stop).toEqual({
			layer: 'model',
			id: 'num_predict',
			max: 512,
			consumed: 512,
		})
		const unknown = captureError(() =>
			validateStudyOllamaCompletion(
				{ prompt: 7, completion: undefined, reason: 'length' },
				room,
				agentRequest,
			),
		)
		expect(readStudyFailure(unknown).stop).toEqual({
			layer: 'model',
			id: 'num_predict',
			max: 512,
			consumed: undefined,
		})
		const unsupported = captureError(() =>
			validateStudyOllamaCompletion(
				{ prompt: 7, completion: 1, reason: 'unsupported' },
				room,
				agentRequest,
			),
		)
		expect(readStudyFailure(unsupported).stop).toBeUndefined()
	})
	it('admits a stop finish within the reserved room', () => {
		const terminal = { prompt: 32128, completion: 511, reason: 'stop' }
		expect(() => validateStudyOllamaCompletion(terminal, room, agentRequest)).not.toThrow()
	})

	it.each([
		['a prompt above the reserved room', 32129, 2, 'stop', 'CAPACITY'],
		['generation above the allowance', 7, 513, 'stop', 'CAPACITY'],
		['generation at the allowance', 7, 512, 'stop', 'CAPACITY'],
		['an undeclared length finish', 7, 2, 'length', 'CAPACITY'],
		['an unsupported finish', 7, 2, 'unload', 'FAULT'],
	] as const)('refuses %s for a substantive role', (_name, prompt, completion, reason, code) => {
		const outcome = captureError(() =>
			validateStudyOllamaCompletion({ prompt, completion, reason }, room, agentRequest),
		)
		expect(outcome).toBeInstanceOf(StudyError)
		expect(outcome).toMatchObject({ code, context: { role: 'agent' } })
	})

	it('retains the judge role in the failure of a prompt one over the room', () => {
		const attributed: StudyOllamaRequest = { ...agentRequest, role: 'judge' }
		const outcome = captureError(() =>
			validateStudyOllamaCompletion(
				{ prompt: 32129, completion: 2, reason: 'stop' },
				room,
				attributed,
			),
		)
		expect(outcome).toBeInstanceOf(StudyError)
		expect(outcome).toMatchObject({
			code: 'CAPACITY',
			message: 'Actual prompt exceeded reserved context capacity',
			context: { role: 'judge' },
		})
		expect(readStudyFailure(outcome)).toMatchObject({ cause: 'capacity', role: 'judge' })
	})

	it('admits the one-token length finish only where the policy declares it', () => {
		const terminal = { prompt: 10, completion: 1, reason: 'length' }
		expect(() => validateStudyOllamaCompletion(terminal, room, judgeRequest)).not.toThrow()
		expect(() =>
			validateStudyOllamaCompletion(terminal, room, { ...judgeRequest, length: false }),
		).toThrow('Substantive generation reached its output cap')
		expect(() =>
			validateStudyOllamaCompletion({ ...terminal, completion: 2 }, room, judgeRequest),
		).toThrow('Actual generation exceeded the output allowance')
	})
})

describe('readStudyOllamaRequest', () => {
	it('reads the declared agent policy from the exact encoded body', () => {
		const body = JSON.stringify(agentBody)
		expect(readStudyOllamaRequest(options, 'agent', chat, { method: 'POST', body })).toEqual({
			role: 'agent',
			path: '/api/chat',
			model: 'model',
			output: 512,
			bytes: new TextEncoder().encode(body).byteLength,
			options: STUDY_OLLAMA_OPTIONS,
			strict: false,
			length: false,
		})
	})

	it('verifies the strict fields only when the role policy declares them', () => {
		const strict = buildOllamaTransportOptions(STUDY_OLLAMA_ORIGIN, {
			roles: { agent: { ...agentPolicy, strict: true } },
		})
		const allowed = JSON.stringify({ ...agentBody, truncate: false, shift: false })
		const verified = readStudyOllamaRequest(strict, 'agent', chat, {
			method: 'POST',
			body: allowed,
		})
		expect(verified.strict).toBe(true)
		for (const fields of [
			{},
			{ truncate: false },
			{ shift: false },
			{ truncate: true, shift: false },
			{ truncate: false, shift: true },
			{ truncate: null, shift: false },
		]) {
			const init = { method: 'POST', body: JSON.stringify({ ...agentBody, ...fields }) }
			expect(() => readStudyOllamaRequest(strict, 'agent', chat, init)).toThrow(
				'must disable native truncation and shifting',
			)
			expect(readStudyOllamaRequest(options, 'agent', chat, init).strict).toBe(false)
		}
	})

	it.each([
		['another origin', 'http://127.0.0.2:11434/api/chat', agentBody, 'admitted origin'],
		['another path', `${STUDY_OLLAMA_ORIGIN}/api/generate`, agentBody, 'admitted origin'],
		['another model', chat, { ...agentBody, model: 'judge' }, 'differ from the declared policy'],
		[
			'changed options',
			chat,
			{ ...agentBody, options: { ...STUDY_OLLAMA_OPTIONS, temperature: 1 } },
			'differ from the declared policy',
		],
		['a disabled stream', chat, { ...agentBody, stream: false }, 'differ from the declared policy'],
		['an undeclared think', chat, { ...agentBody, think: true }, 'flags differ'],
		['an omitted think', chat, { ...agentBody, think: undefined }, 'flags differ'],
	] as const)('refuses %s with CONFIG before admission', (_name, url, body, message) => {
		const init = { method: 'POST', body: JSON.stringify(body) }
		const outcome = captureError(() => readStudyOllamaRequest(options, 'agent', url, init))
		expect(outcome).toMatchObject({ code: 'CONFIG' })
		expect(outcome).toHaveProperty('message', expect.stringContaining(message))
	})

	it('refuses a role without a declared policy', () => {
		const init = { method: 'POST', body: JSON.stringify(agentBody) }
		const agentOnly = buildOllamaTransportOptions(STUDY_OLLAMA_ORIGIN, {
			roles: { agent: agentPolicy },
		})
		expect(() =>
			readStudyOllamaRequest(agentOnly, 'judge', `${STUDY_OLLAMA_ORIGIN}/api/generate`, init),
		).toThrow('no declared wire policy')
		expect(() => readStudyOllamaRequest(options, 'tool', chat, init)).toThrow(
			'no declared wire policy',
		)
	})

	it('reads inventory and pinned metadata requests and refuses an unpinned model', () => {
		const tags = `${STUDY_OLLAMA_ORIGIN}/api/tags`
		const show = `${STUDY_OLLAMA_ORIGIN}/api/show`
		expect(readStudyOllamaRequest(options, 'metadata', tags, { method: 'GET' })).toMatchObject({
			path: '/api/tags',
			model: undefined,
			bytes: 0,
		})
		const pinned = { method: 'POST', body: JSON.stringify({ model: 'judge' }) }
		expect(readStudyOllamaRequest(options, 'metadata', show, pinned)).toMatchObject({
			path: '/api/show',
			model: 'judge',
		})
		const unpinned = { method: 'POST', body: JSON.stringify({ model: 'other' }) }
		expect(() => readStudyOllamaRequest(options, 'metadata', show, unpinned)).toThrow(
			'Invalid model metadata identity',
		)
	})
})

describe('validateStudyOllamaRoles', () => {
	it('refuses a policy the inventory cannot serve or the wire cannot bound', () => {
		const { models } = options
		expect(() => validateStudyOllamaRoles(options.roles, models)).not.toThrow()
		const unpinned = { ...agentPolicy, model: 'other' }
		expect(() => validateStudyOllamaRoles({ agent: unpinned }, models)).toThrow('does not pin')
		const unbounded = { ...agentPolicy, options: { num_ctx: 32768 } }
		expect(() => validateStudyOllamaRoles({ agent: unbounded }, models)).toThrow('num_predict')
		const strict = { ...judgePolicy, strict: true }
		expect(() => validateStudyOllamaRoles({ judge: strict }, models)).toThrow('chat roles')
	})
})

describe('validateStudyOllamaInventory', () => {
	const model = { name: 'model', digest: 'a'.repeat(64) }
	const judge = { name: 'judge', digest: 'b'.repeat(64) }

	it('admits each pinned name once with its digest, with or without the sha256 prefix', () => {
		const prefixed = { ...model, digest: `sha256:${model.digest}` }
		expect(() =>
			validateStudyOllamaInventory({ models: [prefixed, judge] }, options.models),
		).not.toThrow()
	})

	it.each([
		['a missing models list', {}],
		['a changed digest', { models: [{ ...model, digest: 'c'.repeat(64) }, judge] }],
		['a duplicate name', { models: [model, model, judge] }],
		['a missing pinned model', { models: [model] }],
	] as const)('refuses %s', (_name, value) => {
		expect(() => validateStudyOllamaInventory(value, options.models)).toThrow(StudyError)
	})
})

describe('collectStudyOllamaModels', () => {
	const model = { name: 'model', digest: 'a'.repeat(64) }
	const triage = { name: 'decision', digest: 'c'.repeat(64) }

	it('keeps each pinned name once, first pin first, so an inventory built from it passes the check', () => {
		const models = buildStudyOllamaModels({
			entry: 'provider.js',
			url: 'http://127.0.0.1:1',
			model: 'model',
			judge: 'model',
			digest: { model: model.digest, judge: model.digest },
		})
		expect(Object.values(models)).toEqual([model, model])
		expect(collectStudyOllamaModels(models)).toEqual([model])
		expect(() => validateStudyOllamaInventory({ models: Object.values(models) }, models)).toThrow(
			'Serving inventory does not match the required model digest',
		)
		expect(() =>
			validateStudyOllamaInventory({ models: collectStudyOllamaModels(models) }, models),
		).not.toThrow()
		expect(collectStudyOllamaModels({ model, triage, judge: model })).toEqual([model, triage])
		expect(collectStudyOllamaModels({})).toEqual([])
		expect(Object.isFrozen(collectStudyOllamaModels(models))).toBe(true)
	})
})

describe('readStudyOllamaSupport', () => {
	it('reports model metadata readings without choosing among ambiguous ceilings', () => {
		const low = captureError(() =>
			readStudyOllamaSupport(
				{ model_info: { 'general.architecture': 'fixture', 'fixture.context_length': 1024 } },
				2048,
			),
		)
		expect(readStudyFailure(low).stop).toEqual({
			layer: 'model',
			id: 'context_length',
			max: 1024,
			consumed: 2048,
		})
		const ambiguous = captureError(() =>
			readStudyOllamaSupport(
				{
					model_info: {
						'general.architecture': 'fixture',
						'fixture.context_length': 1024,
						'other.context_length': 2048,
					},
				},
				4096,
			),
		)
		expect(readStudyFailure(ambiguous).stop).toEqual({
			layer: 'model',
			id: 'context_length',
			max: undefined,
			consumed: 4096,
		})
		const invalid = captureError(() =>
			readStudyOllamaSupport(
				{ model_info: { 'general.architecture': 'fixture', 'fixture.context_length': 1.5 } },
				4096,
			),
		)
		expect(readStudyFailure(invalid).stop?.max).toBeUndefined()
	})
	it('reads the unambiguous ceiling and refuses one below the requested context', () => {
		const info = { 'general.architecture': 'fixture', 'fixture.context_length': 32768 }
		expect(readStudyOllamaSupport({ model_info: info }, 32768)).toBe(32768)
		expect(captureError(() => readStudyOllamaSupport({ model_info: info }, 32769))).toMatchObject({
			code: 'CAPACITY',
		})
		const ambiguous = { ...info, 'other.context_length': 65536 }
		expect(captureError(() => readStudyOllamaSupport({ model_info: ambiguous }, 1))).toMatchObject({
			code: 'CAPACITY',
		})
		expect(captureError(() => readStudyOllamaSupport({}, 1))).toMatchObject({ code: 'FAULT' })
	})
})

describe('readStudyOllamaDigest', () => {
	it('reads the digest pinned for the request model and none for inventory', () => {
		const inventory: StudyOllamaRequest = { ...agentRequest, role: 'metadata', model: undefined }
		expect(readStudyOllamaDigest(options.models, judgeRequest)).toBe('b'.repeat(64))
		expect(readStudyOllamaDigest(options.models, agentRequest)).toBe('a'.repeat(64))
		expect(readStudyOllamaDigest(options.models, inventory)).toBeUndefined()
	})
})

describe('timing and raw observations', () => {
	it('keeps unreported timing members null and lets a throwing extractor observe nothing', () => {
		const telemetry = extractMetrics({
			done: true,
			total_duration: 5,
			load_duration: -1,
			prompt_eval_cached_count: 3,
		})
		expect(buildStudyOllamaTelemetry(undefined)).toBeNull()
		expect(buildStudyOllamaTelemetry(telemetry)).toEqual({
			durations: { total: 5, load: null, prompt: null, decode: null },
			counts: { prompt: null, decode: null, cached: 3 },
			invalid: ['load_duration'],
		})
		// An unreported total stays null beside a reported member, never zero.
		expect(buildStudyOllamaTelemetry(extractMetrics({ done: true, load_duration: 7 }))).toEqual({
			durations: { total: null, load: 7, prompt: null, decode: null },
			counts: { prompt: null, decode: null, cached: null },
			invalid: [],
		})
		const refused = readStudyOllamaTelemetry(() => {
			throw new Error('Refused timing')
		}, {})
		expect(refused).toBeUndefined()
	})

	it('retains every reported timing member of a complete terminal as its literal value', () => {
		const telemetry = extractMetrics({
			done: true,
			total_duration: 1234567,
			load_duration: 234567,
			prompt_eval_duration: 345678,
			eval_duration: 456789,
			prompt_eval_count: 11,
			eval_count: 13,
			prompt_eval_cached_count: 3,
		})
		expect(buildStudyOllamaTelemetry(telemetry)).toEqual({
			durations: { total: 1234567, load: 234567, prompt: 345678, decode: 456789 },
			counts: { prompt: 11, decode: 13, cached: 3 },
			invalid: [],
		})
	})

	it('reads a raw prompt in UTF-16 units and UTF-8 bytes and nothing from another body', () => {
		expect(buildStudyOllamaRaw(JSON.stringify({ prompt: 'café' }))).toEqual({
			encoding: 'utf-8',
			units: 4,
			bytes: 5,
		})
		expect(buildStudyOllamaRaw(JSON.stringify({ messages: [] }))).toBeUndefined()
		expect(buildStudyOllamaRaw('{')).toBeUndefined()
		expect(buildStudyOllamaRaw(undefined)).toBeUndefined()
	})
})

describe('keyed replay helpers', () => {
	it('splits a recorded body back into its chunks', () => {
		expect(splitStudyOllamaChunks(Buffer.from('abc'), [1, 2]).map(String)).toEqual(['a', 'bc'])
		expect(splitStudyOllamaChunks(Buffer.from(''), [])).toEqual([])
	})

	it('keys a request by path, method, and body bytes', () => {
		const key = buildStudyOllamaKey('agent', '/api/chat', 'POST', Buffer.from('body'))
		expect(buildStudyOllamaKey('agent', '/api/chat', 'POST', Buffer.from('body'))).toBe(key)
		expect(buildStudyOllamaKey('agent', '/api/generate', 'POST', Buffer.from('body'))).not.toBe(key)
		expect(buildStudyOllamaKey('agent', '/api/chat', 'GET', Buffer.from('body'))).not.toBe(key)
		expect(buildStudyOllamaKey('agent', '/api/chat', 'POST', Buffer.from('bodz'))).not.toBe(key)
		expect(buildStudyOllamaKey('judge', '/api/chat', 'POST', Buffer.from('body'))).not.toBe(key)
	})
})

describe('matchesStudyKeyedRoles', () => {
	it('admits triage for live and offline keyed replay', () => {
		expect(matchesStudyKeyedRoles(['triage'], false)).toBe(true)
		expect(matchesStudyKeyedRoles(['triage', 'metadata'], true)).toBe(true)
		expect(matchesStudyKeyedRoles(['triage', 'metadata'], false)).toBe(false)
		expect(matchesStudyKeyedRoles(['triage', 'triage'], true)).toBe(false)
	})
	it('admits metadata only offline and refuses a role with no recorded request', () => {
		expect(matchesStudyKeyedRoles(['judge', 'agent'], false)).toBe(true)
		expect(matchesStudyKeyedRoles(['metadata', 'judge'], true)).toBe(true)
		for (const roles of [['metadata'], ['metadata', 'judge']])
			expect(matchesStudyKeyedRoles(roles, false)).toBe(false)
		for (const roles of [[], ['tool'], ['maintenance'], ['judge', 'judge'], 'judge', undefined])
			expect(matchesStudyKeyedRoles(roles, true)).toBe(false)
	})
	it('refuses a summary role', () => {
		for (const offline of [false, true]) {
			expect(matchesStudyKeyedRoles(['agent'], offline)).toBe(true)
			expect(matchesStudyKeyedRoles(['summary'], offline)).toBe(false)
			expect(matchesStudyKeyedRoles(['agent', 'summary'], offline)).toBe(false)
		}
	})
})
