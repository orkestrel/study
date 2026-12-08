import { describe, expect, it } from 'vitest'
import {
	isStudyOllamaMetadata,
	isStudyOllamaModel,
	isStudyOllamaPolicy,
	isStudyOllamaStep,
	isStudySystemOnePolicy,
	isStudySystemOneResponse,
} from '../../../../src/server/ollama/validators.js'
import {
	buildOllamaDeclaration,
	buildOllamaStep,
	buildOllamaTransportOptions,
} from '../../../setupServer.js'
import { isStudyExchangeDeclaration } from '../../../../src/server/stores/validators.js'
import { STUDY_OLLAMA_CAPTURE_LENGTHS } from '../../../setupStudy.js'
import { hashStudyBytes } from '../../../../src/server/helpers.js'

describe('Ollama declaration guards', () => {
	it('validates the System One total ceiling without generation options', () => {
		expect(isStudySystemOnePolicy({ model: 'decision', tokens: 128 })).toBe(true)
		for (const tokens of STUDY_OLLAMA_CAPTURE_LENGTHS)
			expect(isStudySystemOnePolicy({ model: 'decision', tokens })).toBe(false)
		expect(isStudySystemOnePolicy({ model: '', tokens: 128 })).toBe(false)
		expect(isStudySystemOnePolicy({ model: 'decision', tokens: '128' })).toBe(false)
		expect(isStudySystemOnePolicy(buildOllamaStep().policy)).toBe(false)
	})

	it('validates System One response envelopes structurally with safe integer or null optional usage', () => {
		expect(isStudySystemOneResponse({ answers: {} })).toBe(true)
		expect(
			isStudySystemOneResponse({
				model: 'decision',
				answers: { accept: { type: 'noul', noul: 0.9 } },
				usage: { input_tokens: 12, output_tokens: null },
				extra: true,
			}),
		).toBe(true)
		expect(isStudySystemOneResponse({ answers: {}, usage: {} })).toBe(true)
		expect(
			isStudySystemOneResponse({ answers: {}, usage: { input_tokens: 0, output_tokens: 0 } }),
		).toBe(true)
		for (const invalid of [
			undefined,
			null,
			[],
			'text',
			{},
			{ answers: [] },
			{ answers: null },
			{ model: 1, answers: {} },
			{ answers: {}, usage: null },
			{ answers: {}, usage: [] },
			{ answers: {}, usage: { input_tokens: '12' } },
			{ answers: {}, usage: { input_tokens: -1 } },
			{ answers: {}, usage: { input_tokens: 1.5 } },
			{ answers: {}, usage: { output_tokens: -0.5 } },
			{ answers: {}, usage: { output_tokens: 2.25 } },
			{ answers: {}, usage: { input_tokens: Number.MAX_SAFE_INTEGER + 1 } },
			{ answers: {}, usage: { input_tokens: Number.NaN } },
			{ answers: {}, usage: { output_tokens: Number.POSITIVE_INFINITY } },
		])
			expect(isStudySystemOneResponse(invalid)).toBe(false)
		const proxy = Proxy.revocable({}, {})
		proxy.revoke()
		expect(isStudySystemOneResponse(proxy.proxy)).toBe(false)
		expect(
			isStudySystemOneResponse(
				Object.defineProperty({ answers: {} }, 'usage', {
					get: () => {
						throw new Error('unreadable')
					},
				}),
			),
		).toBe(false)
	})
	it('admits triage exact and capture steps only with their System One policy and route', () => {
		const body = JSON.stringify({ model: 'decision', state: 'remember', questions: {} })
		const step = {
			ordinal: 1,
			goal: 'write',
			role: 'triage',
			path: '/v1/systemone',
			policy: { model: 'decision', tokens: 128 },
			admission: 'exact',
			body,
			input: hashStudyBytes(body),
		}
		expect(isStudyOllamaStep(step)).toBe(true)
		const declaration = buildOllamaDeclaration()
		expect(
			isStudyExchangeDeclaration({
				...declaration,
				goals: ['write'],
				models: { ...declaration.models, triage: { name: 'decision', digest: 'c'.repeat(64) } },
				procedure: [step],
			}),
		).toBe(true)
		const { body: _body, input: _input, ...identity } = step
		expect(
			isStudyOllamaStep({ ...identity, admission: 'capture', bytes: Buffer.byteLength(body) }),
		).toBe(true)
		expect(isStudyOllamaStep({ ...step, path: '/api/generate' })).toBe(false)
		expect(isStudyOllamaStep({ ...step, policy: buildOllamaStep().policy })).toBe(false)
		expect(isStudyOllamaStep({ ...step, role: 'judge', path: '/api/generate' })).toBe(false)
		for (const tokens of STUDY_OLLAMA_CAPTURE_LENGTHS)
			expect(isStudyOllamaStep({ ...step, policy: { model: 'decision', tokens } })).toBe(false)
	})
	it('refuses a summary step', () => {
		const step = buildOllamaStep()
		expect(isStudyOllamaStep(step)).toBe(true)
		expect(isStudyOllamaStep({ ...step, role: 'summary' })).toBe(false)
	})
	it('accepts declared metadata, pinned models, policies and both admission contracts', () => {
		const options = buildOllamaTransportOptions('http://127.0.0.1:1')
		expect(isStudyOllamaMetadata(options.metadata)).toBe(true)
		expect(isStudyOllamaModel(options.models.model)).toBe(true)
		expect(isStudyOllamaPolicy(options.roles.agent)).toBe(true)
		expect(isStudyOllamaStep(buildOllamaStep('capture'))).toBe(true)
		expect(isStudyOllamaStep(buildOllamaStep('exact'))).toBe(true)
	})

	it.each(STUDY_OLLAMA_CAPTURE_LENGTHS)('refuses invalid positive allowances %s', (value) => {
		expect(isStudyOllamaStep({ ...buildOllamaStep(), bytes: value })).toBe(false)
		expect(isStudyOllamaMetadata({ calls: value, bytes: 32, duration: 1000 })).toBe(false)
		expect(isStudyOllamaMetadata({ calls: 8, bytes: value, duration: 1000 })).toBe(false)
	})

	it('refuses changed receipts, forbidden own fields, extra or non-enumerable keys, identities and nonfinite options', () => {
		const exact = buildOllamaStep('exact')
		const capture = buildOllamaStep('capture')
		expect(isStudyOllamaStep({ ...exact, input: 'f'.repeat(64) })).toBe(false)
		expect(isStudyOllamaStep({ ...exact, bytes: undefined })).toBe(false)
		expect(isStudyOllamaStep({ ...exact, extra: true })).toBe(false)
		expect(isStudyOllamaStep(Object.defineProperty({ ...exact }, 'hidden', { value: true }))).toBe(
			false,
		)
		expect(isStudyOllamaStep({ ...capture, extra: true })).toBe(false)
		expect(
			isStudyOllamaStep(Object.defineProperty({ ...capture }, 'hidden', { value: true })),
		).toBe(false)
		expect(isStudyOllamaStep({ ...buildOllamaStep(), input: undefined })).toBe(false)
		expect(isStudyOllamaStep({ ...buildOllamaStep(), ordinal: 0 })).toBe(false)
		expect(isStudyOllamaStep({ ...buildOllamaStep(), role: 'maintenance' })).toBe(false)
		expect(isStudyOllamaStep({ ...buildOllamaStep(), path: '/api/generate' })).toBe(false)
		expect(
			isStudyOllamaPolicy({ ...exact.policy, options: { num_predict: 1, temperature: Infinity } }),
		).toBe(false)
		expect(isStudyOllamaPolicy({ ...exact.policy, extra: true })).toBe(false)
		expect(
			isStudyOllamaPolicy({
				...exact.policy,
				options: Object.defineProperty({ num_predict: 1 }, 'hidden', { value: 0.5 }),
			}),
		).toBe(false)
		expect(isStudyOllamaModel({ name: 'model', digest: 'a'.repeat(64), extra: true })).toBe(false)
		expect(isStudyOllamaModel({ name: 'model', digest: 'x'.repeat(64) })).toBe(false)
		expect(isStudyOllamaMetadata({ calls: 1, bytes: 1, duration: 1, extra: true })).toBe(false)
		expect(isStudyOllamaMetadata({ calls: 1, bytes: 1, duration: NaN })).toBe(false)
		expect(isStudySystemOnePolicy({ model: 'decision', tokens: 128, extra: true })).toBe(false)
	})

	it('contains revoked proxies and throwing accessors without throwing', () => {
		const proxy = Proxy.revocable({}, {})
		proxy.revoke()
		const getter = Object.defineProperty({}, 'ordinal', {
			enumerable: true,
			get: () => {
				throw new Error('unreadable')
			},
		})
		expect(isStudyOllamaStep(proxy.proxy)).toBe(false)
		expect(isStudyOllamaStep(getter)).toBe(false)
		expect(isStudyOllamaMetadata(proxy.proxy)).toBe(false)
		expect(isStudyOllamaModel(proxy.proxy)).toBe(false)
		expect(isStudyOllamaPolicy(proxy.proxy)).toBe(false)
		expect(isStudySystemOnePolicy(proxy.proxy)).toBe(false)
		expect(
			isStudySystemOnePolicy(
				Object.defineProperty({}, 'model', {
					get: () => {
						throw new Error('unreadable')
					},
				}),
			),
		).toBe(false)
	})
})
