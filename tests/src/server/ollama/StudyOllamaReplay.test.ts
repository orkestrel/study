import * as ollama from '../../../../src/server/ollama/index.js'
import {
	buildReversedStudyHistory,
	buildStudyExchangeHistory,
	createForeignBudgetError,
	buildStudyKeyedHistory,
} from '../../../setupServer.js'
import { buildStudyOllamaBytes } from '../../../../src/server/ollama/helpers.js'
import { collectStream, createRecorder, requireValue } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'

describe('StudyOllamaReplay', () => {
	it('`triage` preserves response bytes and chunk lengths offline across a prefix', async () => {
		const text = '{\n"answers":{},"note":"résumé 🦉"\n}'
		const chunks = [1, 2, Buffer.byteLength(text) - 3]
		const history = buildStudyKeyedHistory(['triage'], [text], chunks)
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: history.completion.count,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
		})
		try {
			for (const { attempt, response: recorded } of history.exchanges) {
				const response = await replay.fetch(attempt.role, `http://127.0.0.1:1${attempt.path}`, {
					method: attempt.method,
					...(attempt.size === 0 ? {} : { body: Buffer.from(attempt.body, 'base64') }),
				})
				const received = await collectStream(requireValue(response.body))
				expect(received.map((chunk) => chunk.length)).toEqual(recorded.chunks)
				expect(Buffer.concat(received).toString('base64')).toBe(recorded.body)
				expect(replay.served(response)).toBe(true)
			}
			replay.check()
		} finally {
			await replay.close()
		}
	})
	it('refuses a same-route same-length changed prefix body and latches it without forwarding', async () => {
		const history = buildStudyExchangeHistory()
		const sent = createRecorder<readonly []>()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: 4,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
			fetch: async () => {
				sent.handler()
				return new Response('live')
			},
		})
		try {
			for (const { attempt } of history.exchanges.filter(
				(pair) => pair.attempt.stage === 'preflight',
			)) {
				await (
					await replay.fetch(attempt.role, `http://127.0.0.1:1${attempt.path}`, {
						method: attempt.method,
						...(attempt.size === 0 ? {} : { body: Buffer.from(attempt.body, 'base64').toString() }),
					})
				).text()
			}
			const pair = history.exchanges.find((entry) => entry.attempt.stage === 'execution')
			if (pair === undefined) throw new Error('Missing execution exchange')
			const body = Buffer.from(pair.attempt.body, 'base64').toString()
			const changed = body.replace('remember', 'Remember')
			expect(changed).not.toBe(body)
			expect(Buffer.byteLength(changed)).toBe(pair.attempt.size)
			await expect(
				replay.fetch(pair.attempt.role, `http://127.0.0.1:1${pair.attempt.path}`, {
					method: pair.attempt.method,
					body: changed,
				}),
			).rejects.toThrow('member=body')
			await expect(
				replay.fetch(pair.attempt.role, `http://127.0.0.1:1${pair.attempt.path}`, {
					method: pair.attempt.method,
					body,
				}),
			).rejects.toThrow('member=body')
			expect(sent.calls).toEqual([])
			expect(() => replay.check()).toThrow('member=body')
		} finally {
			await replay.close()
		}
	})

	it('requires sealed completed history and consumes recorded capture bytes without projecting steps', async () => {
		const history = buildStudyExchangeHistory(true)
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: history.exchanges.length,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
		})
		try {
			for (const { attempt } of history.exchanges) {
				await (
					await replay.fetch(attempt.role, `http://127.0.0.1:1${attempt.path}`, {
						method: attempt.method,
						...(attempt.size === 0 ? {} : { body: Buffer.from(attempt.body, 'base64') }),
					})
				).text()
			}
			expect(() => replay.check()).not.toThrow()
			expect(history.declaration.procedure?.[0]?.admission).toBe('capture')
		} finally {
			await replay.close()
		}
		const calls = createRecorder<readonly []>()
		for (const invalid of [
			{ ...history, exchanges: [] },
			buildReversedStudyHistory(),
			{
				...history,
				exchanges: history.exchanges.map((pair) =>
					pair.attempt.stage === 'execution'
						? {
								...pair,
								response: {
									...pair.response,
									...buildStudyOllamaBytes(Buffer.from('changed')),
									chunks: [7],
								},
							}
						: pair,
				),
			},
		]) {
			expect(
				() =>
					new ollama.StudyOllamaReplay({
						history: invalid,
						url: 'http://127.0.0.1:1',
						prefix: history.exchanges.length,
						limit: { calls: 20, bytes: 65536, duration: 5000 },
						signal: new AbortController().signal,
						fetch: async () => {
							calls.handler()
							return new Response('live')
						},
					}),
			).toThrow(/\S/)
		}
		expect(calls.calls).toEqual([])
	})
	it('refuses completion until the response is read and the full prefix is consumed', async () => {
		const history = buildStudyExchangeHistory()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: 3,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
			fetch: async () => new Response('live'),
		})
		try {
			expect(() => replay.check()).toThrow(/incomplete/)
			const response = await replay.fetch('metadata', 'http://127.0.0.1:1/api/version', {})
			expect(() => replay.check()).toThrow(/still being read/)
			await response.text()
			for (const { attempt } of history.exchanges.slice(1, 3)) {
				await (
					await replay.fetch(attempt.role, `http://127.0.0.1:1${attempt.path}`, {
						method: attempt.method,
						...(attempt.size === 0 ? {} : { body: Buffer.from(attempt.body, 'base64') }),
					})
				).text()
			}
			expect(() => replay.check()).not.toThrow()
		} finally {
			await replay.close()
		}
	})
	it('replays the exact prefix offline and refuses a changed request without forwarding', async () => {
		const history = buildStudyExchangeHistory()
		const sent = createRecorder<readonly [string]>()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: 4,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
			fetch: async (_role, input) => {
				sent.handler(String(input))
				return new Response('live')
			},
		})
		try {
			const response = await replay.fetch('metadata', 'http://127.0.0.1:1/api/version', {
				method: 'GET',
			})
			expect(await response.text()).toBe('{"version":"0.40.3"}')
			await expect(
				replay.fetch('metadata', 'http://127.0.0.1:1/api/show', {
					method: 'POST',
					body: 'changed',
				}),
			).rejects.toMatchObject({ code: 'FAULT' })
			expect(sent.calls).toEqual([])
			expect(() => replay.check()).toThrow(/\S/)
		} finally {
			await replay.close()
		}
	})

	it('consumes every retained reply and refuses later requests without a live collaborator', async () => {
		const history = buildStudyExchangeHistory()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: history.exchanges.length,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
		})
		try {
			for (const exchange of history.exchanges) {
				const response = await replay.fetch(
					exchange.attempt.role,
					`http://127.0.0.1:1${exchange.attempt.path}`,
					{
						method: exchange.attempt.method,
						...(exchange.attempt.size === 0
							? {}
							: { body: Buffer.from(exchange.attempt.body, 'base64').toString('utf8') }),
					},
				)
				expect(Buffer.from(await response.arrayBuffer()).toString('base64')).toBe(
					exchange.response.body,
				)
			}
			expect(() => replay.check()).not.toThrow()
			await expect(replay.fetch('metadata', 'http://127.0.0.1:1/api/version', {})).rejects.toThrow(
				'member=none',
			)
		} finally {
			await replay.close()
		}
	})

	it('forwards only after consuming the recorded preflight prefix', async () => {
		const history = buildStudyExchangeHistory()
		const sent = createRecorder<readonly [string]>()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: 3,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
			fetch: async (_role, input) => {
				sent.handler(String(input))
				return new Response('live')
			},
		})
		try {
			for (const { attempt } of history.exchanges.slice(0, 3)) {
				await (
					await replay.fetch(attempt.role, `http://127.0.0.1:1${attempt.path}`, {
						method: attempt.method,
						...(attempt.size === 0 ? {} : { body: Buffer.from(attempt.body, 'base64') }),
					})
				).text()
			}
			expect(await (await replay.fetch('metadata', 'http://127.0.0.1:1/api/tags', {})).text()).toBe(
				'live',
			)
			expect(sent.calls).toEqual([['http://127.0.0.1:1/api/tags']])
			expect(() => replay.check()).not.toThrow()
		} finally {
			await replay.close()
		}
	})

	it('refuses reversed internally paired identities, altered bytes and incomplete histories at construction', () => {
		const history = buildStudyExchangeHistory()
		for (const changed of [
			{ ...history, exchanges: [...history.exchanges].reverse() },
			{ ...history, exchanges: [] },
			{ ...history, completion: { phase: 'complete' as const, count: 1 } },
			{
				...history,
				exchanges: history.exchanges.map((row) => ({
					...row,
					response: { ...row.response, digest: 'c'.repeat(64) },
				})),
			},
		]) {
			expect(
				() =>
					new ollama.StudyOllamaReplay({
						history: changed,
						url: 'http://127.0.0.1:1',
						prefix: history.exchanges.length,
						limit: { calls: 20, bytes: 65536, duration: 5000 },
						signal: new AbortController().signal,
					}),
			).toThrow(/\S/)
		}
	})
})

describe('StudyOllamaReplay after its prefix', () => {
	it('leaves a budget cut unlatched and marks only the replies it served', async () => {
		const budget = createForeignBudgetError()
		const history = buildStudyExchangeHistory()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: history.exchanges.findIndex(({ attempt }) => attempt.stage === 'execution'),
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
			fetch: () => Promise.reject(budget),
		})
		try {
			for (const { attempt } of history.exchanges.filter(
				(pair) => pair.attempt.stage === 'preflight',
			)) {
				const response = await replay.fetch(attempt.role, `http://127.0.0.1:1${attempt.path}`, {
					method: attempt.method,
					...(attempt.size === 0 ? {} : { body: Buffer.from(attempt.body, 'base64').toString() }),
				})
				expect(replay.served(response)).toBe(true)
				await response.text()
			}
			expect(replay.served(new Response('live'))).toBe(false)
			await expect(
				replay.fetch('judge', 'http://127.0.0.1:1/api/generate', { method: 'POST', body: '{}' }),
			).rejects.toBe(budget)
			expect(() => replay.check()).not.toThrow()
		} finally {
			await replay.close()
		}
	})

	it('refuses a live forwarded response that resolves after close', async () => {
		const history = buildStudyExchangeHistory()
		const entered = Promise.withResolvers<void>()
		const gate = Promise.withResolvers<void>()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: history.exchanges.findIndex(({ attempt }) => attempt.stage === 'execution'),
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
			fetch: async () => {
				entered.resolve()
				await gate.promise
				return new Response('late-live')
			},
		})
		try {
			for (const { attempt } of history.exchanges.filter(
				(pair) => pair.attempt.stage === 'preflight',
			)) {
				const response = await replay.fetch(attempt.role, `http://127.0.0.1:1${attempt.path}`, {
					method: attempt.method,
					...(attempt.size === 0 ? {} : { body: Buffer.from(attempt.body, 'base64').toString() }),
				})
				await response.text()
			}
			const live = replay.fetch('judge', 'http://127.0.0.1:1/api/generate', {
				method: 'POST',
				body: '{}',
			})
			await entered.promise
			const closing = replay.close()
			gate.resolve()
			await expect(live).rejects.toMatchObject({
				code: 'FAULT',
				message: expect.stringMatching(/closed/i),
			})
			await closing
		} finally {
			gate.resolve()
			await replay.close()
		}
	})

	it('errors a locked recorded response reader on close', async () => {
		const history = buildStudyExchangeHistory()
		const replay = new ollama.StudyOllamaReplay({
			history,
			url: 'http://127.0.0.1:1',
			prefix: history.exchanges.length,
			limit: { calls: 20, bytes: 65536, duration: 5000 },
			signal: new AbortController().signal,
		})
		try {
			const response = await replay.fetch('metadata', 'http://127.0.0.1:1/api/version', {
				method: 'GET',
			})
			const reader = requireValue(response.body).getReader()
			await replay.close()
			await expect(reader.read()).rejects.toThrow(/closed/i)
		} finally {
			await replay.close()
		}
	})
})
