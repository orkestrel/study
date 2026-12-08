import { STUDY_STOP_CAUSES, STUDY_OTHER_CAUSES } from '../../../setupStudy.js'
import { buildStudyStop, STUDY_INVALID_STOPS } from '../../../setupStudy.js'
import { createRecorder } from '@orkestrel/test'
import { buildStudyManifest } from '../../../setupStudy.js'
import { STUDY_PROCESS_GUARDS, buildOllamaDeclaration } from '../../../setupServer.js'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	isStudyExchangeDestination,
	isStudyKeyedSelection,
	isStudyCharge,
	isStudyEvidence,
	isStudyFrame,
	isStudyIdentity,
	isStudyProcessFailure,
	isStudyReplaySelection,
	isStudyTrial,
} from '../../../../src/server/processes/validators.js'

describe('process validators', () => {
	it('contains hostile property reads after admitting a plain record', () => {
		const required = new Map<unknown, Record<string, unknown>>([
			[isStudyFrame, { id: 0, operation: 'goal', value: true }],
			[isStudyProcessFailure, { cause: 'infrastructure', message: 'fail' }],
			[isStudyCharge, { role: 'tool', tokens: 0, bytes: 0 }],
			[isStudyEvidence, { event: 'saved', goal: 'write', value: 'one' }],
			[isStudyTrial, { id: 'trial', scenario: 'first', arm: 'tool', repetition: 0 }],
			[
				isStudyIdentity,
				{
					agent: 'a'.repeat(64),
					runtime: 'a'.repeat(64),
					content: 'a'.repeat(64),
					subject: 'a'.repeat(64),
					instrument: 'a'.repeat(64),
					fixtures: 'a'.repeat(64),
					profile: 'a'.repeat(64),
				},
			],
		])
		for (const guard of STUDY_PROCESS_GUARDS) {
			const seed = required.get(guard)
			if (seed === undefined) throw new Error('Missing required keys for process guard')
			const reads = createRecorder<[]>()
			const hostile = new Proxy(
				{ ...seed },
				{
					get() {
						reads.handler()
						throw new Error('Hostile property read')
					},
				},
			)
			expect(guard(hostile)).toBe(false)
			expect(reads.calls).toEqual([[]])
			const revoked = Proxy.revocable({}, {})
			revoked.revoke()
			expect(guard(revoked.proxy)).toBe(false)
		}
	})

	it('contains throwing enumerable-key traps in transport envelopes', () => {
		const reads = createRecorder<[]>()
		const hostile = new Proxy(
			{},
			{
				ownKeys() {
					reads.handler()
					throw new Error('Hostile key read')
				},
			},
		)
		expect(isStudyFrame(hostile)).toBe(false)
		expect(reads.calls).toEqual([[]])
	})

	it('refuses foreign envelopes and invalid domain leaves', () => {
		expect(isStudyFrame({ id: 1, operation: 'goal', value: true })).toBe(true)
		expect(isStudyFrame({ id: 1, operation: 'goal', value: true, extra: true })).toBe(false)
		expect(isStudyFrame({ id: 1, operation: 'goal', extra: true })).toBe(false)
		expect(isStudyFrame({ id: 1, operation: 'goal' })).toBe(false)
		expect(isStudyFrame({ id: NaN, operation: 'goal', value: true })).toBe(false)
		expect(isStudyFrame({ id: 1, operation: 'unknown', value: true })).toBe(false)
		expect(isStudyCharge({ role: 'tool', tokens: 0, bytes: 0 })).toBe(true)
		expect(isStudyCharge({ role: 'tool', tokens: -0, bytes: -0 })).toBe(true)
		expect(isStudyCharge({ role: 'tool', tokens: Number.MAX_SAFE_INTEGER + 1, bytes: 0 })).toBe(
			false,
		)
		expect(isStudyCharge({ role: 'tool', tokens: Infinity, bytes: 0 })).toBe(false)
		expect(isStudyCharge({ role: 'tool', tokens: 0, bytes: 0, extra: true })).toBe(false)
		expect(isStudyCharge({ role: 'foreign', tokens: 0, bytes: 0 })).toBe(false)
		expect(isStudyProcessFailure({ cause: 'deadline', message: 'expired' })).toBe(true)
		expect(isStudyProcessFailure({ cause: 'deadline', message: 'expired', extra: true })).toBe(
			false,
		)
		expect(isStudyProcessFailure({ cause: 'deadline', message: 'expired', role: 'judge' })).toBe(
			true,
		)
		expect(isStudyProcessFailure({ cause: 'deadline', message: 'expired', role: 'foreign' })).toBe(
			false,
		)
		expect(isStudyProcessFailure({ cause: 'success', message: 'won' })).toBe(false)
		expect(isStudyProcessFailure({ cause: 'content', message: 'unusable', role: 'judge' })).toBe(
			true,
		)
		expect(isStudyProcessFailure({ cause: 'content', message: 'unusable' })).toBe(true)
		expect(isStudyProcessFailure({ cause: 'Content', message: 'unusable' })).toBe(false)
		expect(isStudyEvidence({ event: 'saved', goal: 'write', value: 'one' })).toBe(true)
		expect(isStudyEvidence({ event: 'saved', goal: 'write', value: 'one', extra: true })).toBe(
			false,
		)
		expect(isStudyEvidence({ event: 'saved', goal: '', value: 'one' })).toBe(false)
		expect(isStudyTrial({ id: 'trial', scenario: 'first', arm: 'tool', repetition: 0 })).toBe(true)
		expect(
			isStudyTrial({ id: 'trial', scenario: 'first', arm: 'tool', repetition: 0, extra: true }),
		).toBe(false)
		expect(isStudyTrial({ id: 'trial', scenario: 'first', arm: 'tool', repetition: -1 })).toBe(
			false,
		)
		expect(isStudyIdentity(buildStudyManifest().identity)).toBe(true)
		expect(isStudyIdentity({ ...buildStudyManifest().identity, extra: true })).toBe(false)
		expect(isStudyIdentity({})).toBe(false)
		const { agent, ...unselected } = buildStudyManifest().identity
		expect(agent).toMatch(/^[a-f0-9]{64}$/)
		expect(isStudyIdentity(unselected)).toBe(false)
		expect(isStudyIdentity({ ...unselected, agent: 'unknown' })).toBe(false)
	})
})

describe('isStudyProcessFailure', () => {
	it('admits only capacity and deadline IPC stops with a valid owned shape', () => {
		for (const cause of STUDY_STOP_CAUSES)
			expect(isStudyProcessFailure({ cause, message: 'Capped', stop: buildStudyStop() })).toBe(true)
		expect(isStudyProcessFailure({ cause: 'capacity', message: 'Legacy' })).toBe(true)
		for (const cause of STUDY_OTHER_CAUSES)
			expect(isStudyProcessFailure({ cause, message: 'Capped', stop: buildStudyStop() })).toBe(
				false,
			)
		for (const stop of STUDY_INVALID_STOPS)
			expect(isStudyProcessFailure({ cause: 'capacity', message: 'Capped', stop })).toBe(false)
	})
})

describe('isStudyKeyedSelection', () => {
	it('admits distinct serving roles and refuses every other selection', () => {
		const selection = { result: 'recorded', roles: ['judge', 'agent'], offline: false }
		expect(isStudyKeyedSelection(selection)).toBe(true)
		expect(isStudyKeyedSelection({ ...selection, roles: ['metadata'], offline: true })).toBe(true)
		for (const invalid of [
			{},
			{ ...selection, result: '' },
			{ ...selection, roles: [] },
			{ ...selection, roles: ['judge', 'judge'] },
			{ ...selection, roles: ['tool'] },
			{ ...selection, offline: 'false' },
			{ ...selection, prefix: {} },
			{ ...selection, roles: ['metadata', 'judge'], offline: false },
		])
			expect(isStudyKeyedSelection(invalid)).toBe(false)
	})
})

describe('isStudyExchangeDestination', () => {
	it('admits an absolute exchange sidecar with a valid declaration and refuses every other destination', () => {
		const destination = {
			path: resolve('trials', 'r1-first-small', 'exchanges.jsonl'),
			declaration: buildOllamaDeclaration(),
		}
		const retained = {
			path: 'trials/r1-first-small/exchanges.jsonl',
			bytes: 0,
			digest: 'e'.repeat(64),
		}
		expect(isStudyExchangeDestination(destination)).toBe(true)
		expect(isStudyExchangeDestination({ ...destination, retained })).toBe(true)
		for (const invalid of [
			{},
			{ ...destination, path: 'exchanges.jsonl' },
			{ ...destination, path: resolve('trials', 'r1-first-small', 'evidence.jsonl') },
			{ ...destination, declaration: { ...destination.declaration, phase: 'attempt' } },
			{ ...destination, retained: { ...retained, path: 'other.json' } },
			{ ...destination, extra: true },
		])
			expect(isStudyExchangeDestination(invalid)).toBe(false)
	})
})

describe('isStudyReplaySelection', () => {
	it('admits a sealed source with positive per-trial prefixes and refuses every other selection', () => {
		const selection = { result: 'recorded', prefix: { 'r1-first-small': 2 }, offline: true }
		expect(isStudyReplaySelection(selection)).toBe(true)
		expect(isStudyReplaySelection({ ...selection, offline: false })).toBe(true)
		for (const invalid of [
			{},
			{ ...selection, result: '' },
			{ ...selection, prefix: {} },
			{
				...selection,
				prefix: Object.defineProperty({ 'r1-first-small': 2 }, 'hidden', { value: 1 }),
			},
			{ ...selection, prefix: { 'r1-first-small': 0 } },
			{ ...selection, prefix: { 'r1-first-small': 1.5 } },
			{ ...selection, prefix: { con: 1 } },
			{ ...selection, prefix: { 'Bad Name': 1 } },
			{ ...selection, offline: 'true' },
			{ ...selection, roles: ['judge'] },
		])
			expect(isStudyReplaySelection(invalid)).toBe(false)
	})
})
