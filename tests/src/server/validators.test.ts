import { describe, expect, it } from 'vitest'
import { isStudySetEntry } from '../../../src/server/validators.js'

describe('server environment validators', () => {
	it('accepts portable relative entries and refuses unsafe paths, lone surrogates, and unknown keys without throwing', () => {
		expect(isStudySetEntry({ path: 'a.json', bytes: '{}\n' })).toBe(true)
		expect(isStudySetEntry({ path: 'nested/b.bin', bytes: new Uint8Array([1, 2, 3]) })).toBe(true)
		const hostile = Object.defineProperty({ path: 'a.json' }, 'bytes', {
			enumerable: true,
			get() {
				throw new Error('hostile')
			},
		})
		const invalid = [
			null,
			[],
			hostile,
			{ path: 'a.json', bytes: 'ok', extra: 1 },
			{ path: '', bytes: 'ok' },
			{ path: '/abs.json', bytes: 'ok' },
			{ path: 'C:/abs.json', bytes: 'ok' },
			{ path: 'dir\\file.json', bytes: 'ok' },
			{ path: '../escape.json', bytes: 'ok' },
			{ path: './dot.json', bytes: 'ok' },
			{ path: 'a//b.json', bytes: 'ok' },
			{ path: 'nul\0.json', bytes: 'ok' },
			{ path: 'ctrl\u0007.json', bytes: 'ok' },
			{ path: 'del\u007f.json', bytes: 'ok' },
			{ path: 'bad\ud800.json', bytes: 'ok' },
			{ path: 'a.json', bytes: 'bad\ud800text' },
			{ path: 'a.json', bytes: Object.setPrototypeOf({}, Uint8Array.prototype) },
			{ path: 'a.json', bytes: 123 },
		]
		for (const candidate of invalid) expect(isStudySetEntry(candidate)).toBe(false)
	})
})
