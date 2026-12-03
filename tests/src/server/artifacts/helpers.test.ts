import { DerivedArtifactError } from '../../../setupServer.js'
import { createScratch, destroyScratch } from '@orkestrel/test/server'
import { closeSync, openSync, opendirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ArtifactError, isArtifactError } from '../../../../src/server/artifacts/errors.js'
import {
	collectArtifactRuntimeRoots,
	iterateArtifactEntries,
	matchesArtifactOverlap,
	readArtifact,
	readArtifactBytes,
	matchesArtifactCredential,
	readArtifactPhysical,
	resolveArtifactMember,
	resolveArtifactBase,
	relocateArtifactPath,
	computeArtifactClosureDigest,
	verifyArtifactClosure,
	computeArtifactRuntimeDigest,
	computeArtifactContentDigest,
	computeArtifactManifestDigest,
} from '../../../../src/server/artifacts/helpers.js'
import { ARTIFACT_MANIFEST_INTENT } from '../../../../src/server/artifacts/constants.js'
import { ArtifactLoader } from '../../../../src/server/artifacts/ArtifactLoader.js'
import {
	ARTIFACT_BENIGN_NAMES,
	ARTIFACT_CREDENTIAL_NAMES,
	ARTIFACT_REFUSED_KEYS,
	ARTIFACT_CLOSURE_FILES,
	buildArtifactClosureOptions,
} from '../../../setupServer.js'

describe('artifact helpers', () => {
	it('binds every runtime condition independently of paths and captured content', () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const inventory = new ArtifactLoader(buildArtifactClosureOptions(scratch)).inspect()
			const digest = computeArtifactRuntimeDigest(inventory)
			expect(computeArtifactRuntimeDigest({ ...inventory, files: [], entries: [] })).toBe(digest)
			expect(
				computeArtifactRuntimeDigest({ ...inventory, node: inventory.node + '-changed' }),
			).not.toBe(digest)
			expect(
				computeArtifactRuntimeDigest({
					...inventory,
					runtime: {
						...inventory.runtime,
						arguments: [...inventory.runtime.arguments, '--no-warnings'],
					},
				}),
			).not.toBe(digest)
			expect(
				computeArtifactRuntimeDigest({
					...inventory,
					runtime: { ...inventory.runtime, options: '--no-warnings' },
				}),
			).not.toBe(digest)
			expect(
				computeArtifactRuntimeDigest({
					...inventory,
					runtime: { ...inventory.runtime, platform: 'different' },
				}),
			).not.toBe(digest)
			expect(
				computeArtifactRuntimeDigest({
					...inventory,
					runtime: { ...inventory.runtime, architecture: 'different' },
				}),
			).not.toBe(digest)
		} finally {
			scratch.destroy()
		}
	})

	it('hashes content with sorted relative members, selections, package identities, source, and Study entry bytes', () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const inventory = new ArtifactLoader(buildArtifactClosureOptions(scratch)).inspect()
			const entry = 'a'.repeat(64)
			const digest = computeArtifactContentDigest(inventory, entry)
			expect(
				computeArtifactContentDigest(
					{
						...inventory,
						files: [...inventory.files].reverse(),
						packages: [...inventory.packages].reverse(),
						entries: [...inventory.entries].reverse(),
					},
					entry,
				),
			).toBe(digest)
			expect(
				computeArtifactContentDigest(
					{
						...inventory,
						runtime: { ...inventory.runtime, options: 'different' },
						node: 'different',
					},
					entry,
				),
			).toBe(digest)
			expect(computeArtifactContentDigest(inventory, 'b'.repeat(64))).not.toBe(digest)
			expect(computeArtifactContentDigest({ ...inventory, entries: [] }, entry)).not.toBe(digest)
			const { source: _source, ...built } = inventory
			expect(computeArtifactContentDigest(built, entry)).not.toBe(digest)
			expect(
				computeArtifactContentDigest(
					{
						...inventory,
						files: inventory.files.map((file) => ({ ...file, size: file.size + 1 })),
					},
					entry,
				),
			).not.toBe(digest)
			expect(
				computeArtifactContentDigest(
					{
						...inventory,
						packages: inventory.packages.map((member) => ({ ...member, version: 'changed' })),
					},
					entry,
				),
			).not.toBe(digest)
		} finally {
			scratch.destroy()
		}
	})

	it('recognizes branded artifact refusals and refuses malformed members and proxies', () => {
		const error = new DerivedArtifactError()
		const brand = Symbol.for('@orkestrel/study.ArtifactError')
		expect(Object.getOwnPropertyDescriptor(error, brand)).toMatchObject({
			value: error,
			enumerable: false,
			writable: false,
		})
		expect(isArtifactError(error)).toBe(true)
		expect(isArtifactError(new Proxy(error, {}))).toBe(false)
		expect(isArtifactError(Object.assign(new Error('Look-alike'), { code: 'DRIFT' }))).toBe(false)
		const plain = {}
		Object.defineProperty(plain, brand, { value: plain })
		expect(isArtifactError(plain)).toBe(false)
		const revoked = Proxy.revocable(error, {})
		revoked.revoke()
		expect(isArtifactError(revoked.proxy)).toBe(false)
		const invalid = new ArtifactError('Invalid code')
		Object.defineProperty(invalid, 'code', { value: 'CONFIG' })
		expect(isArtifactError(invalid)).toBe(false)
		const malformed = new ArtifactError('Invalid member')
		Object.defineProperty(malformed, 'message', { value: 7 })
		expect(isArtifactError(malformed)).toBe(false)
		const access = new ArtifactError('Throwing member')
		Object.defineProperty(access, 'code', {
			get: () => {
				throw new Error('Unreadable code')
			},
		})
		expect(isArtifactError(access)).toBe(false)
	})

	it('refuses exact credential names and portable key hazards before reading while retaining benign case variants', () => {
		for (const name of ARTIFACT_REFUSED_KEYS.flatMap((part) => [part, part.toUpperCase()])) {
			expect(() => resolveArtifactMember(process.cwd(), name)).toThrow(ArtifactError)
		}
		for (const name of ARTIFACT_CREDENTIAL_NAMES)
			expect(() => readArtifactPhysical(join(process.cwd(), 'nonexistent', name))).toThrow(
				ArtifactError,
			)
		for (const name of ARTIFACT_BENIGN_NAMES.flatMap((part) => [part, part.toUpperCase()])) {
			expect(matchesArtifactCredential(name)).toBe(false)
			expect(resolveArtifactMember(process.cwd(), `plain/${name}/plain.txt`)).toBe(
				join(process.cwd(), 'plain', name, 'plain.txt'),
			)
		}
		expect(matchesArtifactCredential('api-token.txt')).toBe(true)
	})

	it('admits benign credential-like physical ancestors in either case', () => {
		const scratch = createScratch()
		try {
			for (const name of ARTIFACT_BENIGN_NAMES.flatMap((part) => [part, part.toUpperCase()])) {
				const path = scratch.ensure(join(Buffer.from(name).toString('hex'), name, 'plain'))
				expect(readArtifactPhysical(path).isDirectory()).toBe(true)
			}
		} finally {
			scratch.destroy()
		}
	})

	it('verifies complete independent membership and portable keys and excludes provenance from the digest', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const closure = await new ArtifactLoader(buildArtifactClosureOptions(scratch)).materialize(
				join(scratch.path, 'copy'),
			)
			verifyArtifactClosure(closure)
			expect(resolveArtifactBase(closure.members.map((member) => member.source))).toBe(
				join(scratch.path, 'subject'),
			)
			expect(relocateArtifactPath(closure, join(scratch.path, 'subject'))).toBe(closure.destination)
			expect(() => relocateArtifactPath(closure, scratch.path)).toThrow(/traverses/)
			const inventory = new ArtifactLoader(closure.options).inspect()
			expect(
				computeArtifactClosureDigest(closure.members, inventory.packages, closure.destination),
			).toBe(closure.digest)
			expect(
				computeArtifactClosureDigest(
					closure.members.map((member) => ({ ...member, source: 'ignored-provenance' })),
					inventory.packages,
					closure.destination,
				),
			).toBe(closure.digest)
			const member = closure.members[0]
			if (member === undefined) throw new Error('Missing copied member')
			expect(() =>
				verifyArtifactClosure({ ...closure, members: [...closure.members, member] }),
			).toThrow(/duplicated/)
			for (const key of ARTIFACT_REFUSED_KEYS)
				expect(() =>
					verifyArtifactClosure({
						...closure,
						members: [{ ...member, key }, ...closure.members.slice(1)],
					}),
				).toThrow(ArtifactError)
			scratch.write('copy/closure.json', '{}')
			expect(() => verifyArtifactClosure(closure)).toThrow(/membership/)
			verifyArtifactClosure(closure, true)
			scratch.write('copy/other.json', '{}')
			expect(() => verifyArtifactClosure(closure, true)).toThrow(/membership/)
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('fills a buffer from the file position it continues at and returns only the bytes before an early end of file', async () => {
		const scratch = createScratch()
		try {
			const descriptor = openSync(scratch.write('bytes.bin', 'abcdef'), 'r')
			try {
				const whole = Buffer.alloc(6)
				expect(readArtifactBytes(descriptor, whole)).toBe(whole)
				expect(whole.toString()).toBe('abcdef')
				const resumed = Buffer.alloc(6)
				expect(readArtifactBytes(descriptor, resumed, 4)).toBe(resumed)
				expect(resumed.subarray(0, 4)).toEqual(Buffer.alloc(4))
				expect(resumed.subarray(4).toString()).toBe('ef')
				expect(readArtifactBytes(descriptor, Buffer.alloc(0)).length).toBe(0)
				const short = readArtifactBytes(descriptor, Buffer.alloc(8))
				expect(short.length).toBe(6)
				expect(short.toString()).toBe('abcdef')
			} finally {
				closeSync(descriptor)
			}
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('iterates the remaining entries of a directory handle lazily and ends at the last entry', async () => {
		const scratch = createScratch()
		try {
			scratch.write('listing/a.ts', '')
			scratch.write('listing/b.ts', '')
			scratch.write('listing/c.ts', '')
			const handle = opendirSync(scratch.ensure('listing'))
			try {
				const entries = iterateArtifactEntries(handle)
				const first = entries.next()
				if (first.done === true) throw new Error('Missing first directory entry')
				const rest = [...entries]
				expect([first.value, ...rest].map((entry) => entry.name).sort()).toEqual([
					'a.ts',
					'b.ts',
					'c.ts',
				])
				expect(rest).toHaveLength(2)
				expect([...iterateArtifactEntries(handle)]).toEqual([])
			} finally {
				handle.closeSync()
			}
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('reads canonical bounded bytes and checks identities against an independent digest', async () => {
		const scratch = createScratch()
		try {
			const path = scratch.write('entry.js', 'abc')
			expect(readArtifact(path).digest).toBe(
				'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
			)
			expect(readArtifact(path).size).toBe(3)
			expect(Buffer.from(readArtifact(path).source).toString()).toBe('abc')
			expect(() => readArtifact(path, 2)).toThrow(/byte limit/)
			expect(() => readArtifact(path, Number.NaN)).toThrow(/byte budget/)
			expect(() => readArtifact('relative.js')).toThrow(/canonical regular file/)
			expect(() => readArtifact(scratch.path)).toThrow(/canonical regular file/)
			expect(isArtifactError(new ArtifactError('refusal'))).toBe(true)
			expect(isArtifactError(new Error('other'))).toBe(false)
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('refuses a destination that equals, holds, or sits inside a copied path', () => {
		const options = {
			entries: [],
			roots: [resolve('/work'), resolve('/work/packages/inner')],
			source: { root: resolve('/work/studies/one'), entry: resolve('/work/studies/one/index.ts') },
			assets: [resolve('/work/studies/rubric.json')],
		}
		for (const free of ['/elsewhere/copy', '/work/tmp/copy', '/work/packages/copy'])
			expect(matchesArtifactOverlap(options, resolve(free))).toBe(false)
		for (const copied of [
			'/',
			'/work',
			'/work/packages',
			'/work/packages/inner',
			'/work/package.json',
			'/work/dist',
			'/work/dist/copy',
			'/work/packages/inner/dist/copy',
			'/work/studies/one',
			'/work/studies/one/copy',
			'/work/studies/rubric.json',
			'/work/studies/rubric.json/copy',
			'/work/studies',
		])
			expect(matchesArtifactOverlap(options, resolve(copied))).toBe(true)
	})

	it('digests a package root manifest without its install intent members, in the remaining member order', () => {
		const manifest = {
			name: 'fixture-subject',
			version: '1.0.0',
			type: 'module',
			exports: './dist/index.js',
		}
		const digest = computeArtifactManifestDigest(Buffer.from(JSON.stringify(manifest)))
		const intent = Object.fromEntries(
			ARTIFACT_MANIFEST_INTENT.map((key) => [key, { nested: { 'fixture-dependency': '^1.0.0' } }]),
		)
		expect(
			computeArtifactManifestDigest(Buffer.from(JSON.stringify({ ...manifest, ...intent }))),
		).toBe(digest)
		expect(
			computeArtifactManifestDigest(Buffer.from(`${JSON.stringify(manifest, undefined, 2)}\n`)),
		).toBe(digest)
		for (const kept of [
			{ ...manifest, version: '1.0.1' },
			{ ...manifest, exports: './dist/main.js' },
			{ ...manifest, imports: { '#helper': './dist/helper.js' } },
			{ type: 'module', name: 'fixture-subject', version: '1.0.0', exports: './dist/index.js' },
		])
			expect(computeArtifactManifestDigest(Buffer.from(JSON.stringify(kept)))).not.toBe(digest)
		for (const text of ['{', '[]', 'null', '"fixture-subject"'])
			expect(() => computeArtifactManifestDigest(Buffer.from(text))).toThrow(ArtifactError)
	})

	it('captures a package root manifest by its projection digest with its exact bytes, and a dist manifest by its bytes', () => {
		const scratch = createScratch()
		try {
			const text = JSON.stringify({
				name: 'fixture-subject',
				version: '1.0.0',
				type: 'module',
				dependencies: { 'fixture-dependency': '^1.0.0' },
			})
			const manifest = scratch.write('subject/package.json', text)
			const entry = scratch.write('subject/dist/index.js', 'export const value = 1\n')
			const nested = scratch.write(
				'subject/dist/cjs/package.json',
				'{"type":"commonjs","dependencies":{}}',
			)
			const inventory = new ArtifactLoader({
				entries: [entry],
				roots: [join(scratch.path, 'subject')],
			}).inspect()
			const captured = inventory.files.find((file) => file.path === manifest)
			expect(captured?.digest).toBe(computeArtifactManifestDigest(Buffer.from(text)))
			expect(captured?.digest).not.toBe(readArtifact(manifest).digest)
			expect(captured?.size).toBe(Buffer.byteLength(text))
			expect(inventory.files.find((file) => file.path === nested)?.digest).toBe(
				readArtifact(nested).digest,
			)
		} finally {
			scratch.destroy()
		}
	})

	it('collects transitive non-symlink @orkestrel runtime roots contained in explicit roots while ignoring external, non-@orkestrel, and spoofed ones', () => {
		const scratch = createScratch()
		try {
			const trusted = scratch.ensure('trusted')
			scratch.write(
				'trusted/package.json',
				JSON.stringify({
					name: 'trusted-consumer',
					version: '1.0.0',
					type: 'module',
					dependencies: {
						'@orkestrel/nested': '^1.0.0',
						'@orkestrel/deep': '^1.0.0',
						'@orkestrel/spoofed': '^1.0.0',
						'@orkestrel/linked': '^1.0.0',
						'@other/ignored': '^1.0.0',
						'external-pkg': '^1.0.0',
					},
				}),
			)
			const nested = scratch.ensure('trusted/node_modules/@orkestrel/nested')
			scratch.write(
				'trusted/node_modules/@orkestrel/nested/package.json',
				JSON.stringify({
					name: '@orkestrel/nested',
					version: '1.0.0',
					type: 'module',
					dependencies: { '@orkestrel/leaf': '^1.0.0' },
				}),
			)
			const leaf = scratch.ensure('trusted/node_modules/@orkestrel/leaf')
			scratch.write(
				'trusted/node_modules/@orkestrel/leaf/package.json',
				JSON.stringify({ name: '@orkestrel/leaf', version: '1.0.0', type: 'module' }),
			)
			const external = scratch.ensure('outside/@orkestrel/deep')
			scratch.write(
				'outside/@orkestrel/deep/package.json',
				JSON.stringify({ name: '@orkestrel/deep', version: '1.0.0', type: 'module' }),
			)
			scratch.link('trusted/node_modules/@orkestrel/deep', external)
			const spoofed = scratch.ensure('trusted/node_modules/@orkestrel/spoofed')
			scratch.write(
				'trusted/node_modules/@orkestrel/spoofed/package.json',
				JSON.stringify({ name: '@orkestrel/wrong-name', version: '1.0.0', type: 'module' }),
			)
			const linkedTarget = scratch.ensure('outside-link/@orkestrel/linked')
			scratch.write(
				'outside-link/@orkestrel/linked/package.json',
				JSON.stringify({ name: '@orkestrel/linked', version: '1.0.0', type: 'module' }),
			)
			scratch.link('trusted/node_modules/@orkestrel/linked', linkedTarget)
			scratch.write(
				'trusted/node_modules/@other/ignored/package.json',
				JSON.stringify({ name: '@other/ignored', version: '1.0.0', type: 'module' }),
			)
			scratch.write(
				'trusted/node_modules/external-pkg/package.json',
				JSON.stringify({ name: 'external-pkg', version: '1.0.0', type: 'module' }),
			)
			const missing = join(scratch.path, 'missing')
			const collected = collectArtifactRuntimeRoots([trusted, missing])
			expect(collected).toEqual([trusted, missing, nested, leaf])
			expect(collected).not.toContain(spoofed)
			expect(collected).not.toContain(external)
			expect(collected).not.toContain(linkedTarget)
			expect(collectArtifactRuntimeRoots([])).toEqual([])
		} finally {
			scratch.destroy()
		}
	})
})
