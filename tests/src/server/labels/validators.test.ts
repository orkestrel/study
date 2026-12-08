import { describe, expect, it } from 'vitest'
import { isStudyLabelLegend, isStudyLabelPacket } from '../../../../src/server/labels/validators.js'

describe('isStudyLabelPacket', () => {
	it('admits entries with and without a product or disclosure', () => {
		expect(
			isStudyLabelPacket({
				disclosure: 'Blind packet disclosure',
				entries: [
					{
						trial: 'r1-s1-a1',
						criterion: 'first-write',
						input: 'open',
						product: 'saved',
						assertion: 'saved',
					},
					{ trial: 'r1-s1-a2', criterion: 'first-write', input: 'open', assertion: 'saved' },
				],
			}),
		).toBe(true)
		expect(isStudyLabelPacket({ entries: [] })).toBe(true)
	})

	it('refuses missing, extra, explicit-undefined optional, non-enumerable, and malformed fields', () => {
		const entry = { trial: 'r1-s1-a1', criterion: 'first-write', input: 'open', assertion: 'saved' }
		const { criterion: _criterion, ...unnamed } = entry
		for (const entries of [
			[unnamed],
			[{ ...entry, trial: 1 }],
			[{ ...entry, input: Symbol.for('open') }],
			[{ ...entry, assertion: undefined }],
			[{ ...entry, product: undefined }],
			[{ ...entry, extra: true }],
			[Object.defineProperty({ ...entry }, 'hidden', { value: true })],
			'entries',
		])
			expect(isStudyLabelPacket({ entries })).toBe(false)
		expect(isStudyLabelPacket({ disclosure: undefined, entries: [] })).toBe(false)
		expect(isStudyLabelPacket({ disclosure: 1, entries: [] })).toBe(false)
		expect(isStudyLabelPacket({ entries: [], extra: true })).toBe(false)
		expect(
			isStudyLabelPacket(Object.defineProperty({ entries: [] }, 'hidden', { value: true })),
		).toBe(false)
		expect(isStudyLabelPacket(undefined)).toBe(false)
	})
})

describe('isStudyLabelLegend', () => {
	it('admits a result, optional rubric, and links with their source pairs', () => {
		expect(
			isStudyLabelLegend({
				result: 'a'.repeat(64),
				rubric: 'b'.repeat(64),
				entries: [
					{
						trial: 'row-1',
						criterion: 'row-1',
						source: { trial: 'r1-s1-a1', criterion: 'first-write' },
					},
				],
			}),
		).toBe(true)
		expect(
			isStudyLabelLegend({
				result: 'a'.repeat(64),
				entries: [],
			}),
		).toBe(true)
	})

	it('refuses missing, extra, explicit-undefined optional, non-enumerable, and malformed fields', () => {
		const link = {
			trial: 'row-1',
			criterion: 'row-1',
			source: { trial: 'r1-s1-a1', criterion: 'first-write' },
		}
		expect(isStudyLabelLegend({ entries: [link] })).toBe(false)
		expect(isStudyLabelLegend({ result: 'a'.repeat(64), rubric: undefined, entries: [link] })).toBe(
			false,
		)
		expect(isStudyLabelLegend({ result: 'a'.repeat(64), rubric: 1, entries: [link] })).toBe(false)
		expect(isStudyLabelLegend({ result: 'a'.repeat(64), entries: [link], extra: true })).toBe(false)
		expect(
			isStudyLabelLegend(
				Object.defineProperty({ result: 'a'.repeat(64), entries: [link] }, 'hidden', {
					value: true,
				}),
			),
		).toBe(false)
		expect(isStudyLabelLegend({ result: 'a'.repeat(64), entries: [{ ...link, trial: 1 }] })).toBe(
			false,
		)
		expect(
			isStudyLabelLegend({ result: 'a'.repeat(64), entries: [{ ...link, extra: true }] }),
		).toBe(false)
		expect(
			isStudyLabelLegend({
				result: 'a'.repeat(64),
				entries: [Object.defineProperty({ ...link }, 'hidden', { value: true })],
			}),
		).toBe(false)
		expect(
			isStudyLabelLegend({
				result: 'a'.repeat(64),
				entries: [{ ...link, source: { trial: 'r1-s1-a1' } }],
			}),
		).toBe(false)
		expect(
			isStudyLabelLegend({
				result: 'a'.repeat(64),
				entries: [{ ...link, source: { ...link.source, extra: true } }],
			}),
		).toBe(false)
		expect(
			isStudyLabelLegend({
				result: 'a'.repeat(64),
				entries: [
					{ ...link, source: Object.defineProperty({ ...link.source }, 'hidden', { value: true }) },
				],
			}),
		).toBe(false)
		expect(isStudyLabelLegend({ result: 'a'.repeat(64), entries: link })).toBe(false)
	})
})
