import { createStudyChannelOptions, createStudyChannelHandler } from '../../../setupServer.js'
import { isRecord } from '@orkestrel/contract'
import { createRecorder, waitForAbort, waitForCondition } from '@orkestrel/test'
import { createScratch } from '@orkestrel/test/server'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { StudyChannel } from '../../../../src/server/processes/StudyChannel.js'
import {
	STUDY_PENDING_LIMIT,
	STUDY_PROCESS_LABEL,
} from '../../../../src/server/processes/constants.js'
import { readStudyFailure } from '../../../../src/core/engines/helpers.js'
import { StudyDeadline } from '../../../../src/core/engines/StudyDeadline.js'
import { StudyError } from '../../../../src/core/errors.js'
import { createStudyPeer } from '../../../setupServer.js'

describe('StudyChannel', () => {
	it('correlates real child replies and rejects malformed, foreign, oversized and premature endings', async () => {
		for (const action of ['echo', 'malformed', 'foreign', 'failure', 'oversized', 'exit']) {
			const scratch = createScratch()
			const peer = createStudyPeer(
				scratch,
				`process.on('message', frame => {
				const action = ${JSON.stringify(action)}
				if (action === 'exit') { process.exit(7); return }
				if (action === 'malformed') { process.send({invalid:true}); return }
				if (action === 'failure') { process.send({id:frame.id,operation:'error',value:{invalid:true}}); return }
				if (action === 'oversized') { process.send({id:frame.id,operation:'reply',value:'x'.repeat(16*1024*1024)}); return }
				process.send({id:action === 'foreign' ? frame.id+1 : frame.id,operation:'reply',value:frame.value})
			})`,
			)
			const channel = new StudyChannel({
				endpoint: peer.child,
				handle: async () => true,
				abort: () => undefined,
			})
			try {
				const response = new StudyDeadline({ duration: 2000, label: STUDY_PROCESS_LABEL }).wait(
					channel.request('goal', { public: 'input' }),
				)
				const outcome = await response.then(
					(value) => ({ value }),
					(error: unknown) => ({ failure: readStudyFailure(error).cause }),
				)
				expect(outcome).toEqual(
					action === 'echo' ? { value: { public: 'input' } } : { failure: 'infrastructure' },
				)
			} finally {
				channel.close()
				await peer.close()
				expect(peer.child.listenerCount('message')).toBe(0)
				scratch.destroy()
			}
		}
	}, 15000)

	it('refuses nonsequential requests before invoking the domain handler', async () => {
		const scratch = createScratch()
		const peer = createStudyPeer(
			scratch,
			`process.send({id:2,operation:'admit',value:{}}); process.on('message',()=>{})`,
		)
		const operations: string[] = []
		const channel = new StudyChannel({
			endpoint: peer.child,
			handle: async (operation) => {
				operations.push(operation)
				return true
			},
			abort: () => undefined,
		})
		try {
			await new StudyDeadline({ duration: 2000, label: STUDY_PROCESS_LABEL }).wait(
				new Promise<void>((resolve) =>
					channel.signal.addEventListener('abort', () => resolve(), { once: true }),
				),
			)
			expect(operations).toEqual([])
			expect(channel.signal.reason).toMatchObject({
				context: {
					cause: 'infrastructure',
					message: 'Out-of-order or excessive study IPC request',
				},
			})
		} finally {
			channel.close()
			await peer.close()
			scratch.destroy()
		}
	})

	it('keeps its selected endpoint and handlers after the caller replaces the options', async () => {
		const firstScratch = createScratch()
		const secondScratch = createScratch()
		const first = createStudyPeer(
			firstScratch,
			`process.on('message', frame => {
				if (frame.operation !== 'goal') return
				process.send({id:1,operation:'admit',value:{}})
				process.send({id:frame.id,operation:'reply',value:'original'})
			})`,
		)
		const second = createStudyPeer(
			secondScratch,
			`process.on('message', frame => {
				if (frame.operation !== 'goal') return
				process.send({id:1,operation:'admit',value:{}})
				process.send({id:frame.id,operation:'reply',value:'replacement'})
			})`,
		)
		const original = createRecorder<readonly [string]>()
		const replacement = createRecorder<readonly [string]>()
		const options = createStudyChannelOptions(first.child, original.handler)
		const channel = new StudyChannel(options)
		try {
			options.endpoint = second.child
			options.handle = createStudyChannelHandler(replacement.handler)
			const result = await new StudyDeadline({ duration: 2000, label: STUDY_PROCESS_LABEL }).wait(
				channel.request('goal', { public: 'input' }),
			)
			expect(result).toBe('original')
			expect(original.calls).toEqual([['admit']])
			expect(replacement.calls).toEqual([])
			expect(first.child.listenerCount('message')).toBe(1)
			channel.close()
			expect(first.child.listenerCount('message')).toBe(0)
		} finally {
			channel.close()
			await Promise.allSettled([first.close(), second.close()])
			firstScratch.destroy()
			secondScratch.destroy()
		}
	}, 15000)

	it('caps 64 outbound pending calls, refuses the 65th and still resolves the original 64', async () => {
		const scratch = createScratch()
		const peer = createStudyPeer(
			scratch,
			`const release = new Promise(resolve => process.on('message', control => {
	if (control?.control === 'release') resolve()
}))
process.on('message', frame => {
	if (frame?.operation !== 'goal') return
	void release.then(() => process.send({id:frame.id,operation:'reply',value:frame.value}))
})`,
		)
		const channel = new StudyChannel({
			endpoint: peer.child,
			handle: async () => true,
			abort: () => undefined,
		})
		const diagnostics = createRecorder<readonly [chunk: unknown]>()
		peer.child.stderr?.on('data', diagnostics.handler)
		try {
			const requests = Array.from({ length: STUDY_PENDING_LIMIT }, (_, index) =>
				channel.request('goal', { index }),
			)
			for (const response of requests) void response.catch(() => undefined)
			await expect(channel.request('goal', { index: STUDY_PENDING_LIMIT })).rejects.toMatchObject({
				context: { cause: 'infrastructure', message: 'Study IPC pending limit exceeded' },
			})
			expect(channel.signal.aborted).toBe(false)
			// IPC sends preserve order; release follows the 64 accepted request frames.
			peer.child.send({ control: 'release' })
			await expect(
				new StudyDeadline({ duration: 3000, label: 'outbound pending replies' }).wait(
					Promise.all(requests),
				),
			).resolves.toEqual(Array.from({ length: STUDY_PENDING_LIMIT }, (_, index) => ({ index })))
			// The peer registers its listeners once, so Node reports no leak; the pipe is complete once the peer closes.
			await peer.close()
			expect(diagnostics.calls.map(([chunk]) => String(chunk)).join('')).not.toContain(
				'MaxListenersExceededWarning',
			)
		} finally {
			channel.close()
			await peer.close()
			scratch.destroy()
		}
	}, 10000)

	it('refuses the request past the limit even when each handler admits the next request before it suspends', async () => {
		const scratch = createScratch()
		const peer = createStudyPeer(scratch, `process.on('message', () => {})`)
		const handled = createRecorder<readonly [number]>()
		const channel = new StudyChannel({
			endpoint: peer.child,
			handle: async (_operation, value) => {
				const id = isRecord(value) && typeof value.id === 'number' ? value.id : 0
				handled.handler(id)
				// The next request arrives while this handler is still on its synchronous path.
				if (id < STUDY_PENDING_LIMIT + 6)
					peer.child.emit('message', { id: id + 1, operation: 'goal', value: { id: id + 1 } })
				return true
			},
			abort: () => undefined,
		})
		try {
			peer.child.emit('message', { id: 1, operation: 'goal', value: { id: 1 } })
			await waitForAbort(channel.signal)
			expect(handled.calls.map(([id]) => id)).toEqual(
				Array.from({ length: STUDY_PENDING_LIMIT }, (_, index) => index + 1),
			)
			expect(channel.signal.reason).toMatchObject({
				context: {
					cause: 'infrastructure',
					message: 'Out-of-order or excessive study IPC request',
				},
			})
		} finally {
			channel.close()
			await peer.close()
			scratch.destroy()
		}
	})

	it('closes on a faulting frame before it admits a later frame from the same read', async () => {
		const scratch = createScratch()
		const peer = createStudyPeer(scratch, `process.on('message', () => {})`)
		const handled = createRecorder<readonly [unknown]>()
		const channel = new StudyChannel({
			endpoint: peer.child,
			handle: async (_operation, value) => {
				handled.handler(value)
				return true
			},
			abort: () => {
				throw new StudyError('FAULT', 'Ticket cancellation is foreign')
			},
		})
		try {
			// Node emits every frame of one IPC read before any microtask runs, as these two emits do.
			peer.child.emit('message', { id: 0, operation: 'abort', value: { id: 1 } })
			peer.child.emit('message', { id: 1, operation: 'close', value: true })
			await waitForAbort(channel.signal)
			expect(handled.calls).toEqual([])
			expect(channel.signal.reason).toMatchObject({
				context: { message: 'Ticket cancellation is foreign' },
			})
		} finally {
			channel.close()
			await peer.close()
			scratch.destroy()
		}
	})

	it.each([false, true])(
		'answers an admitted request under the id it arrived with when another listener edits the frame while pending (rejected: %s)',
		async (rejected) => {
			const scratch = createScratch()
			const peer = createStudyPeer(
				scratch,
				`process.on('message', frame => process.send({receipt:frame})); process.send({id:1,operation:'goal',value:'accepted'})`,
			)
			const gate = Promise.withResolvers<boolean>()
			const handled = createRecorder<readonly [unknown]>()
			const edited = createRecorder<[]>()
			const receipts = createRecorder<readonly [unknown]>()
			const channel = new StudyChannel({
				endpoint: peer.child,
				handle: (_operation, value) => {
					handled.handler(value)
					return gate.promise
				},
				abort: () => undefined,
			})
			try {
				peer.child.on('message', (value: unknown) => {
					if (!isRecord(value)) return
					if ('receipt' in value) {
						receipts.handler(value.receipt)
						return
					}
					value.id = 99
					edited.handler()
				})
				await waitForCondition('the peer request is edited', () => edited.count === 1, {
					budget: 3000,
				})
				expect(edited.calls).toEqual([[]])
				expect(handled.calls).toEqual([['accepted']])
				for (const target of rejected ? [] : [true]) gate.resolve(target)
				for (const error of rejected ? [new Error('boundary refusal')] : []) gate.reject(error)
				await waitForCondition('the peer received the answer', () => receipts.count === 1, {
					budget: 3000,
				})
				expect(receipts.calls).toMatchObject([[{ id: 1, operation: rejected ? 'error' : 'reply' }]])
			} finally {
				gate.resolve(true)
				channel.close()
				await peer.close()
				scratch.destroy()
			}
		},
		15000,
	)

	it('closes on the 65th inbound request, refuses its work and rejects pending outbound work', async () => {
		const scratch = createScratch()
		const peer = createStudyPeer(
			scratch,
			`process.on('message', frame => {
	if (frame?.control === 'start') { for (const id of Array.from({ length: ${String(STUDY_PENDING_LIMIT + 1)} }, (_, index) => index + 1)) process.send({id,operation:'goal',value:{id}}); return }
	if (frame?.operation === 'reply') process.send({control:'replied',id:frame.id})
})`,
		)
		const gate = Promise.withResolvers<void>()
		const active = createRecorder<[]>()
		const accepted = Array.from({ length: STUDY_PENDING_LIMIT }, () => [])
		const replied = createRecorder<readonly [unknown]>()
		const channel = new StudyChannel({
			endpoint: peer.child,
			handle: async () => {
				active.handler()
				await gate.promise
				return true
			},
			abort: () => undefined,
		})
		try {
			peer.child.on('message', (value: unknown) => {
				if (isRecord(value) && value.control === 'replied') replied.handler(value.id)
			})
			const outbound = channel.request('goal', { held: true })
			const refused = Promise.allSettled([outbound])
			peer.child.send({ control: 'start' })
			await waitForCondition(
				'accepted handlers are active',
				() => isDeepStrictEqual(active.calls, accepted),
				{
					budget: 3000,
					interval: 10,
				},
			)
			await waitForAbort(channel.signal)
			expect(active.calls).toEqual(accepted)
			expect(channel.signal.reason).toMatchObject({
				context: {
					cause: 'infrastructure',
					message: 'Out-of-order or excessive study IPC request',
				},
			})
			expect(await refused).toMatchObject([
				{
					status: 'rejected',
					reason: {
						context: {
							cause: 'infrastructure',
							message: 'Out-of-order or excessive study IPC request',
						},
					},
				},
			])
			gate.resolve()
			await waitForCondition(
				'peer received all accepted replies',
				() => replied.count === STUDY_PENDING_LIMIT,
				{ budget: 3000 },
			)
			expect(new Set(replied.calls.map(([id]) => id))).toEqual(
				new Set(Array.from({ length: STUDY_PENDING_LIMIT }, (_, index) => index + 1)),
			)
		} finally {
			gate.resolve()
			channel.close()
			await peer.close()
			scratch.destroy()
		}
	}, 10000)

	it('forwards bounded progress notifications without consuming request quota and ignores oversized payloads', async () => {
		const scratch = createScratch()
		const peer = createStudyPeer(
			scratch,
			`process.on('message', frame => {
	if (frame?.operation === 'progress') process.send({ id: 0, operation: 'progress', value: frame.value })
})`,
		)
		const received = createRecorder<readonly [unknown]>()
		const channel = new StudyChannel({
			endpoint: peer.child,
			handle: async () => true,
			abort: () => undefined,
			progress: (value) => received.handler(value),
		})
		try {
			channel.progress({ event: 'append', goal: 'write', name: 'note' })
			channel.progress({ event: 'append', goal: 'write', name: 'x'.repeat(5000) })
			await waitForCondition('progress notification delivered', () => received.count === 1, {
				budget: 3000,
			})
			expect(received.calls).toEqual([[{ event: 'append', goal: 'write', name: 'note' }]])
			expect(channel.signal.aborted).toBe(false)
		} finally {
			channel.close()
			await peer.close()
			scratch.destroy()
		}
	}, 10000)
})
