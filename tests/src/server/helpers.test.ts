import { StudyError } from '../../../src/core/errors.js'
import { createRecorder } from '@orkestrel/test'
import { createScratch } from '@orkestrel/test/server'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	computeStudySetDigest,
	containsArtifact,
	decodeStudyJSON,
	encodeStudyJSON,
	hashStudyBytes,
	matchesSystemError,
} from '../../../src/server/helpers.js'

describe('server environment helpers', () => {
	it('matches only an Error carrying the selected system code and contains hostile accessors', () => {
		expect(
			matchesSystemError(Object.assign(new Error('missing'), { code: 'ENOENT' }), 'ENOENT'),
		).toBe(true)
		expect(
			matchesSystemError(Object.assign(new Error('exists'), { code: 'EEXIST' }), 'ENOENT'),
		).toBe(false)
		expect(matchesSystemError({ code: 'ENOENT' }, 'ENOENT')).toBe(false)
		expect(matchesSystemError('ENOENT', 'ENOENT')).toBe(false)
		expect(matchesSystemError(null, 'ENOENT')).toBe(false)
		expect(matchesSystemError(new Error('plain'), 'ENOENT')).toBe(false)
		const hostile = Object.defineProperty(new Error('hostile'), 'code', {
			get() {
				throw new Error('unreadable code')
			},
		})
		expect(matchesSystemError(hostile, 'ENOENT')).toBe(false)
	})
	it('identifies exact bytes and UTF-8 text with the same independent SHA-256 digest', () => {
		const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
		expect(hashStudyBytes('abc')).toBe(abc)
		expect(hashStudyBytes(new TextEncoder().encode('abc'))).toBe(abc)
		expect(hashStudyBytes(new Uint8Array())).toBe(
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
		)
		expect(hashStudyBytes('é ✓')).toBe(hashStudyBytes(new TextEncoder().encode('é ✓')))
		expect(hashStudyBytes('changed evidence')).not.toBe(hashStudyBytes('retained evidence'))
	})

	it('encodes stable keys and omitted optional fields as one terminated canonical record', () => {
		expect(
			Buffer.from(encodeStudyJSON({ optional: undefined, nested: { z: 2, a: 1 } })).toString(),
		).toBe('{"nested":{"a":1,"z":2}}\n')
		expect(encodeStudyJSON({ b: 2, a: 1 })).toEqual(encodeStudyJSON({ a: 1, b: 2 }))
		expect(hashStudyBytes(encodeStudyJSON({ id: 1 }))).toBe(hashStudyBytes('{"id":1}\n'))
		expect(() => encodeStudyJSON(undefined)).toThrow('Record cannot be encoded')
	})

	it('decodes strict UTF-8 JSON, returns undefined for malformed JSON and refuses invalid bytes', () => {
		expect(decodeStudyJSON(encodeStudyJSON({ id: 1, label: 'é' }))).toEqual({
			label: 'é',
			id: 1,
		})
		expect(decodeStudyJSON(Buffer.from('{', 'utf8'))).toBeUndefined()
		expect(() => decodeStudyJSON(new Uint8Array([0x7b, 0xff, 0x7d]))).toThrow(TypeError)
	})

	it('checks strict lexical containment without admitting the root or an escape', () => {
		const scratch = createScratch()
		try {
			const path = scratch.write('entry.js', 'abc')
			expect(containsArtifact(scratch.path, path)).toBe(true)
			expect(containsArtifact(scratch.path, scratch.path)).toBe(false)
			expect(containsArtifact(scratch.path, join(scratch.path, '..', 'outside.js'))).toBe(false)
			expect(containsArtifact(scratch.path, join(`${scratch.path}-sibling`, 'entry.js'))).toBe(
				false,
			)
		} finally {
			scratch.destroy()
		}
	})

	it('computes order-independent SHA-256 set digests matching pinned vectors and refuses invalid sets', () => {
		expect(
			computeStudySetDigest([
				{ path: 'b.json', bytes: new TextEncoder().encode('[]\n') },
				{ path: 'a.json', bytes: '{}\n' },
			]),
		).toBe('99a7bb4b6d34256d53858091590777e5c75616857dc04629e2ed6e30dd90e55a')
		expect(
			computeStudySetDigest([
				{ path: 'a.json', bytes: '1' },
				{ path: 'Z.json', bytes: '2' },
			]),
		).toBe('0f814f91c4bc613048fbeda352739325140af5ff9882b1aeddbb1228106c2656')
		const sparse: Array<{ readonly path: string; readonly bytes: string }> = []
		sparse.length = 1
		const throwing = Object.defineProperty({ bytes: 'x' }, 'path', {
			enumerable: true,
			get: () => {
				throw new Error('boom')
			},
		})
		for (const bad of [
			[],
			sparse,
			[throwing],
			[
				{ path: 'a.json', bytes: '1' },
				{ path: 'a.json', bytes: '2' },
			],
			[{ path: '../escape.json', bytes: '1' }],
			[{ path: 'bad\ud800.json', bytes: '1' }],
			[{ path: 'a.json', bytes: Object.setPrototypeOf({}, Uint8Array.prototype) }],
		]) {
			expect(() => Reflect.apply(computeStudySetDigest, undefined, [bad])).toThrow(StudyError)
			expect(() => Reflect.apply(computeStudySetDigest, undefined, [bad])).toThrow(
				expect.objectContaining({ code: 'CONFIG' }),
			)
		}
		expect(() => Reflect.apply(computeStudySetDigest, undefined, [throwing])).toThrow(StudyError)
		const throwingLength = new Proxy([{ path: 'a.json', bytes: '1' }], {
			get(target, prop, receiver) {
				if (prop === 'length') throw new Error('hostile length')
				return Reflect.get(target, prop, receiver)
			},
		})
		const throwingDescriptor = new Proxy([{ path: 'a.json', bytes: '1' }], {
			getOwnPropertyDescriptor() {
				throw new Error('hostile descriptor')
			},
		})
		for (const hostileSet of [throwingLength, throwingDescriptor]) {
			expect(() => Reflect.apply(computeStudySetDigest, undefined, [hostileSet])).toThrow(
				StudyError,
			)
			expect(() => Reflect.apply(computeStudySetDigest, undefined, [hostileSet])).toThrow(
				expect.objectContaining({ code: 'CONFIG' }),
			)
		}
		const setLengthReads = createRecorder<readonly []>()
		const driftingEntries = new Proxy([{ path: 'a.json', bytes: '{}\n' }], {
			get(target, prop, receiver) {
				if (prop === 'length') {
					setLengthReads.handler()
					return setLengthReads.calls.length === 1 ? 1 : 99
				}
				return Reflect.get(target, prop, receiver)
			},
		})
		expect(computeStudySetDigest(driftingEntries)).toBe(
			computeStudySetDigest([{ path: 'a.json', bytes: '{}\n' }]),
		)
		expect(setLengthReads.calls).toHaveLength(1)
	})
})
