import { createScratch, destroyScratch } from '@orkestrel/test/server'
import { spawnSync } from 'node:child_process'
import { closeSync, ftruncateSync, openSync, readFileSync, linkSync, unlinkSync } from 'node:fs'
import { join, parse } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ArtifactLoader } from '../../../../src/server/artifacts/ArtifactLoader.js'
import {
	ARTIFACT_BYTES,
	ARTIFACT_DEPTH,
	ARTIFACT_FILE_BYTES,
	ARTIFACT_FILES,
	ARTIFACT_ROOTS,
	ARTIFACT_VISITS,
} from '../../../../src/server/artifacts/constants.js'
import { hashStudyBytes } from '../../../../src/server/helpers.js'
import { verifyArtifactClosure } from '../../../../src/server/artifacts/helpers.js'
import {
	ARTIFACT_NATIVE_FILES,
	ARTIFACT_CLOSURE_FILES,
	ARTIFACT_CREDENTIAL_NAMES,
	ARTIFACT_MEMBER_SUFFIXES,
	buildArtifactClosureOptions,
	createArtifactWorker,
} from '../../../setupServer.js'

describe('ArtifactLoader', () => {
	it('materializes exact Unicode BOM and CRLF bytes with a portable digest and native nested resolution', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const options = buildArtifactClosureOptions(scratch)
			const artifacts = new ArtifactLoader(options)
			const inventory = artifacts.inspect()
			if (options.source === undefined) throw new Error('Missing source selection')
			expect(
				new ArtifactLoader({
					...options,
					source: { entry: options.source.entry, root: options.source.root },
				}).inspect().digest,
			).toBe(inventory.digest)
			expect(inventory.assets).toEqual(options.assets)
			const first = await artifacts.materialize(join(scratch.path, 'first'))
			const second = await artifacts.materialize(join(scratch.path, 'second'))
			expect(first.digest).toBe(second.digest)
			expect(scratch.has('first/closure.json')).toBe(false)
			expect(first.members.map((member) => member.source)).toEqual(
				inventory.files.map((file) => file.path),
			)
			for (const member of first.members)
				expect(readFileSync(join(first.destination, ...member.key.split('/')))).toEqual(
					readFileSync(member.source),
				)
			const worker = createArtifactWorker(
				scratch,
				`
const closure = ${JSON.stringify(first)}
const loader = new ArtifactLoader(closure.options)
const subject = await loader.load(closure.options.entries[0])
const provider = await loader.load(closure.options.entries[1])
assert.equal(subject.value, 11)
assert.equal(provider.value, 22)
loader.verify()
console.log('relocated:11:22')
`,
			)
			const result = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 15000,
				windowsHide: true,
			})
			expect({ status: result.status, error: result.status === 0 ? '' : result.stderr }).toEqual({
				status: 0,
				error: '',
			})
			expect(result.stdout).toContain('relocated:11:22')
		} finally {
			await destroyScratch(scratch)
		}
	}, 30000)

	it('materializes inside a root, outside what the root copies, and copies no earlier closure', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			scratch.ensure('subject/closures')
			const options = buildArtifactClosureOptions(scratch)
			const first = await new ArtifactLoader(options).materialize(
				join(scratch.path, 'subject', 'closures', 'first'),
			)
			expect(first.members.some((member) => member.key.includes('closures'))).toBe(false)
			expect(() => verifyArtifactClosure(first)).not.toThrow()
			const second = await new ArtifactLoader(options).materialize(
				join(scratch.path, 'subject', 'closures', 'second'),
			)
			expect(second.digest).toBe(first.digest)
			expect(second.members.map((member) => member.key)).toEqual(
				first.members.map((member) => member.key),
			)
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('refuses occupied overlapping redirected aliased duplicate and stale selections before destination writes', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const options = buildArtifactClosureOptions(scratch)
			const artifacts = new ArtifactLoader(options)
			artifacts.inspect()
			const occupied = scratch.ensure('occupied')
			await expect(artifacts.materialize(occupied)).rejects.toMatchObject({ code: 'OCCUPIED' })
			expect(scratch.names('occupied')).toEqual([])
			for (const copied of [
				'subject/dist/copy',
				'subject/package.json',
				'subject/studies/adapter/copy',
				'subject/studies/adapter/café/é.txt/copy',
				'subject/node_modules/provider/dist/copy',
			]) {
				await expect(
					artifacts.materialize(join(scratch.path, ...copied.split('/'))),
				).rejects.toMatchObject({ code: 'OVERLAP' })
			}
			expect(scratch.has('subject/dist/copy')).toBe(false)
			await expect(artifacts.materialize(join(scratch.path, 'subject'))).rejects.toMatchObject({
				code: 'OVERLAP',
			})
			await expect(artifacts.materialize(scratch.path)).rejects.toMatchObject({ code: 'OVERLAP' })
			await expect(
				artifacts.materialize(join(scratch.path, 'absent', 'copy')),
			).rejects.toMatchObject({
				code: 'PARENT',
				message: `Artifact destination parent is missing: ${join(scratch.path, 'absent')}`,
			})
			expect(scratch.has('absent')).toBe(false)
			const outside = scratch.ensure('outside')
			scratch.link('redirect', outside)
			await expect(
				artifacts.materialize(join(scratch.path, 'redirect', 'copy')),
			).rejects.toMatchObject({ code: 'REDIRECT' })
			expect(scratch.has('outside/copy')).toBe(false)
			if (options.source === undefined) throw new Error('Missing source selection')
			scratch.link('source-alias', options.source.root)
			await expect(
				new ArtifactLoader({
					...options,
					source: {
						root: join(scratch.path, 'source-alias'),
						entry: join(scratch.path, 'source-alias', 'index.ts'),
					},
				}).materialize(join(scratch.path, 'redirected-source')),
			).rejects.toMatchObject({ code: 'REDIRECT' })
			expect(scratch.has('redirected-source')).toBe(false)
			for (const name of ARTIFACT_CREDENTIAL_NAMES) {
				await expect(
					new ArtifactLoader({
						...options,
						assets: [join(scratch.path, 'missing', name)],
					}).materialize(join(scratch.path, 'unsafe')),
				).rejects.toMatchObject({ code: 'NAME' })
				expect(scratch.has('unsafe')).toBe(false)
			}
			await expect(
				new ArtifactLoader({
					...options,
					assets: [...(options.assets ?? []), ...(options.assets ?? [])],
				}).materialize(join(scratch.path, 'duplicate')),
			).rejects.toMatchObject({ code: 'DUPLICATE' })
			expect(scratch.has('duplicate')).toBe(false)
			const helper = join(scratch.path, 'subject', 'studies', 'adapter', 'helper.ts')
			const alias = join(scratch.path, 'subject', 'studies', 'adapter', 'alias.ts')
			linkSync(helper, alias)
			await expect(
				new ArtifactLoader(options).materialize(join(scratch.path, 'alias-copy')),
			).rejects.toMatchObject({ code: 'ALIAS' })
			expect(scratch.has('alias-copy')).toBe(false)
			unlinkSync(alias)
			scratch.write(helper, 'export const helper: number = 4\n')
			await expect(artifacts.materialize(join(scratch.path, 'stale'))).rejects.toMatchObject({
				code: 'STALE',
			})
			expect(scratch.has('stale')).toBe(false)
		} finally {
			await destroyScratch(scratch)
		}
	})

	// Native drive-qualified path syntax is required to name a second volume before lookup.
	it.skipIf(!/^[a-z]:\\$/i.test(parse(process.cwd()).root))(
		'refuses a second destination volume before lookup or writes',
		async () => {
			const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
			try {
				const other = parse(scratch.path).root.startsWith('C:') ? 'D:\\' : 'C:\\'
				await expect(
					new ArtifactLoader(buildArtifactClosureOptions(scratch)).materialize(
						join(other, 'absent-closure'),
					),
				).rejects.toMatchObject({ code: 'VOLUME' })
				expect(scratch.names()).not.toContain('absent-closure')
			} finally {
				await destroyScratch(scratch)
			}
		},
	)

	it('requires every source module built dependency and explicit asset and refuses added changed or deleted members', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const closure = await new ArtifactLoader(buildArtifactClosureOptions(scratch)).materialize(
				join(scratch.path, 'copy'),
			)
			verifyArtifactClosure(closure)
			for (const suffix of ARTIFACT_MEMBER_SUFFIXES) {
				const member = closure.members.find((entry) => entry.key.endsWith(suffix))
				if (member === undefined) throw new Error(`Missing population ${suffix}`)
				expect(() =>
					verifyArtifactClosure({
						...closure,
						members: closure.members.filter((entry) => entry !== member),
					}),
				).toThrow(/membership|identity/)
				const path = join(closure.destination, ...member.key.split('/'))
				const original = readFileSync(path)
				scratch.write(path, `${original.toString()}\n`)
				expect(() => verifyArtifactClosure(closure)).toThrow(/drift/)
				unlinkSync(path)
				expect(() => verifyArtifactClosure(closure)).toThrow(/membership/)
				scratch.write(path, original.toString())
				verifyArtifactClosure(closure)
			}
			scratch.write('copy/extra.txt', 'extra')
			expect(() => verifyArtifactClosure(closure)).toThrow(/membership/)
			scratch.remove('copy/extra.txt')
			scratch.ensure('copy/empty-extra')
			expect(() => verifyArtifactClosure(closure)).toThrow(/membership/)
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('refuses source drift during copying and never publishes a completion marker', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const artifacts = new ArtifactLoader(buildArtifactClosureOptions(scratch))
			artifacts.inspect()
			const copy = artifacts.materialize(join(scratch.path, 'copy'))
			scratch.write('subject/studies/adapter/helper.ts', 'export const helper: number = 4\n')
			await expect(copy).rejects.toMatchObject({ code: 'DRIFT' })
			expect(scratch.has('copy')).toBe(true)
			expect(scratch.has('copy/closure.json')).toBe(false)
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('refuses a redirected destination introduced between copies before writing through it', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const artifacts = new ArtifactLoader(buildArtifactClosureOptions(scratch))
			const copy = artifacts.materialize(join(scratch.path, 'copy'))
			scratch.link('copy/node_modules', scratch.ensure('outside'))
			await expect(copy).rejects.toMatchObject({ code: 'REDIRECT' })
			expect(scratch.names('outside')).toEqual([])
			expect(scratch.has('copy/closure.json')).toBe(false)
		} finally {
			await destroyScratch(scratch)
		}
	})

	it('retains explicit JSON and JavaScript asset bytes without granting executable imports', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const original = buildArtifactClosureOptions(scratch)
			if (original.source === undefined) throw new Error('Missing source selection')
			const custody = join(scratch.path, 'subject', 'assets', 'custody.js')
			const options = {
				...original,
				assets: [...(original.assets ?? []), join(original.source.root, 'rubric.json'), custody],
			}
			const worker = createArtifactWorker(
				scratch,
				`const options = ${JSON.stringify(options)}; const namespace = await new ArtifactLoader(options).load(options.source.entry); console.log('asset-control:' + namespace.value)`,
			)
			const control = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 15000,
				windowsHide: true,
			})
			expect({
				status: control.status,
				stderr: control.status === 0 ? '' : control.stderr,
			}).toEqual({
				status: 0,
				stderr: '',
			})
			expect(control.stdout).toContain('asset-control:7')
			scratch.write(
				original.source.entry,
				"export { default as value } from './rubric.json' with { type: 'json' }\n",
			)
			const json = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 15000,
				windowsHide: true,
			})
			expect(json.status).not.toBe(0)
			expect(json.stderr).toContain('not admitted')
			scratch.write(
				original.source.entry,
				`export { value } from ${JSON.stringify(pathToFileURL(custody).href)}\n`,
			)
			const javascript = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 15000,
				windowsHide: true,
			})
			expect(javascript.status).not.toBe(0)
			expect(javascript.stderr).toContain('not admitted')
		} finally {
			await destroyScratch(scratch)
		}
	}, 30000)

	it('admits distinct same-name package roots and preserves native provider dependency resolution', async () => {
		const scratch = createScratch({ files: ARTIFACT_NATIVE_FILES })
		try {
			const subject = join(scratch.path, 'subject')
			const dependency = join(subject, 'node_modules', 'same-name')
			const provider = join(subject, 'node_modules', 'provider')
			const entry = join(subject, 'dist', 'index.js')
			const part = join(dependency, 'dist', 'index.js')
			const providerEntry = join(provider, 'dist', 'index.js')
			const marker = join(dependency, 'evaluated.txt')
			const options = { entries: [entry, providerEntry], roots: [subject, dependency, provider] }
			const inventory = new ArtifactLoader(options).inspect()
			expect(inventory.packages.filter((item) => item.name === 'same-name')).toEqual(
				[subject, dependency]
					.toSorted()
					.map((root) => ({ root, name: 'same-name', version: '1.0.0' })),
			)
			expect(inventory.files.find((file) => file.path === entry)?.digest).toBe(
				hashStudyBytes(ARTIFACT_NATIVE_FILES['subject/dist/index.js']),
			)
			expect(inventory.files.find((file) => file.path === part)?.digest).toBe(
				hashStudyBytes(ARTIFACT_NATIVE_FILES['subject/node_modules/same-name/dist/index.js']),
			)
			expect(inventory.files.find((file) => file.path === entry)?.digest).not.toBe(
				inventory.files.find((file) => file.path === part)?.digest,
			)
			expect(scratch.has(marker)).toBe(false)
			expect(() =>
				new ArtifactLoader({ ...options, roots: [subject, provider, subject] }).inspect(),
			).toThrow('Artifact package identity is duplicated: same-name')
			const worker = createArtifactWorker(
				scratch,
				`
const options = ${JSON.stringify(options)}
const selection = process.argv[2] === 'omitted' ? { ...options, roots: options.roots.filter((root) => root !== ${JSON.stringify(dependency)}) } : options
const artifacts = new ArtifactLoader(selection)
const subject: unknown = await artifacts.load(${JSON.stringify(entry)})
assert.ok(typeof subject === 'object' && subject !== null && 'value' in subject)
assert.equal(subject.value, 11)
const provider: unknown = await artifacts.load(${JSON.stringify(providerEntry)})
assert.ok(typeof provider === 'object' && provider !== null && 'value' in provider)
assert.equal(provider.value, 22)
artifacts.verify()
console.log('native-roots:' + subject.value + ':' + provider.value)
`,
			)
			const omitted = spawnSync(process.execPath, [worker, 'omitted'], {
				encoding: 'utf8',
				timeout: 10000,
				windowsHide: true,
			})
			expect(omitted.status).toBe(1)
			expect(omitted.stderr).toContain(
				`Artifact dependency is not admitted ESM: ${pathToFileURL(part).href}`,
			)
			expect(scratch.has(marker)).toBe(false)
			const loaded = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 10000,
				windowsHide: true,
			})
			expect({ status: loaded.status, stderr: loaded.status === 0 ? '' : loaded.stderr }).toEqual({
				status: 0,
				stderr: '',
			})
			expect(loaded.stdout).toContain('native-roots:11:22')
			expect(scratch.read(marker)).toBe('installed')
		} finally {
			await destroyScratch(scratch)
		}
	}, 30000)

	it('captures separate built and source inventories and drives native confined execution in fresh workers', async () => {
		const scratch = createScratch()
		try {
			scratch.ensure('subject/dist')
			const subject = scratch.ensure('subject')
			const dependency = scratch.ensure('subject/node_modules/dependency')
			scratch.write(
				'subject/package.json',
				JSON.stringify({
					name: 'subject',
					version: '1.0.0',
					type: 'module',
					exports: './dist/index.js',
				}),
			)
			scratch.write(
				'subject/node_modules/dependency/package.json',
				JSON.stringify({
					name: 'dependency',
					version: '1.0.0',
					type: 'module',
					exports: { import: './dist/index.js', require: './dist/index.cjs' },
				}),
			)
			const part = scratch.write(
				'subject/node_modules/dependency/dist/index.js',
				'export const value = 7\n',
			)
			scratch.write(
				'subject/node_modules/dependency/dist/index.cjs',
				'module.exports = { value: 99 }\n',
			)
			scratch.write('subject/src/index.js', 'export const value = 100\n')
			scratch.write('subject/dist/data.json', '{"message":"ran"}\n')
			const marker = join(scratch.path, 'executed.txt')
			const entry = scratch.write(
				'subject/dist/index.js',
				`import { writeFileSync } from 'node:fs'; import { value } from 'dependency'; import data from './data.json' with { type: 'json' }; writeFileSync(${JSON.stringify(marker)}, data.message); export { value }; export const late = () => import('./late.js')\n`,
			)
			const late = scratch.write('subject/dist/late.js', 'export const value = 11\n')
			const sourceRoot = scratch.ensure('subject/studies/example')
			const sourcePart = scratch.write(
				'subject/studies/example/part.ts',
				'export const value: number = 5\n',
			)
			scratch.write('subject/studies/example/types.d.ts', 'export type Unused = string\n')
			const sourceEntry = scratch.write(
				'subject/studies/example/index.ts',
				"import type { Unused } from './types.js'; import { value } from './part.js'; import { value as built, late } from 'subject'; export const total: number = value + built; export { late }; export const asynchronous = await Promise.resolve(19)\n",
			)
			const options = {
				entries: [entry],
				roots: [subject, dependency],
				source: { root: sourceRoot, entry: sourceEntry },
			}
			const artifacts = new ArtifactLoader(options)
			const inventory = artifacts.inspect()
			scratch.write('subject/studies/example/rubric.json', '{"hidden":"first"}\n')
			expect(new ArtifactLoader(options).inspect().digest).toBe(inventory.digest)
			scratch.write('subject/studies/example/rubric.json', '{"hidden":"changed"}\n')
			expect(new ArtifactLoader(options).inspect().digest).toBe(inventory.digest)
			expect(scratch.has(marker)).toBe(false)
			expect(inventory.node).toBe(process.version)
			expect(inventory.runtime.arguments).toEqual(process.execArgv)
			expect(inventory.source).toEqual(options.source)
			expect(Object.isFrozen(inventory.files)).toBe(true)
			expect(inventory.files.map((file) => file.path)).toContain(part)
			expect(inventory.files.map((file) => file.path)).toContain(sourcePart)
			expect(inventory.files.map((file) => file.path)).not.toContain(join(sourceRoot, 'types.d.ts'))
			expect(
				new ArtifactLoader({ entries: [], roots: [], source: options.source }).inspect().packages,
			).toEqual([])
			expect(() => new ArtifactLoader({ entries: [], roots: [] }).inspect()).toThrow(/empty/)
			expect(() => new ArtifactLoader({ ...options, roots: ['relative'] }).inspect()).toThrow(
				/canonical package root/,
			)
			expect(() => new ArtifactLoader({ ...options, roots: [subject, subject] }).inspect()).toThrow(
				/duplicated/,
			)
			expect(() =>
				new ArtifactLoader({ ...options, entries: [join(subject, 'src/index.js')] }).inspect(),
			).toThrow(/built ESM/)
			expect(() =>
				new ArtifactLoader({
					...options,
					source: { root: sourceRoot, entry: join(sourceRoot, 'missing.ts') },
				}).inspect(),
			).toThrow(/source entry/)
			expect(() =>
				new ArtifactLoader({ ...options, source: { root: sourceRoot, entry } }).inspect(),
			).toThrow(/source entry/)
			expect(
				() => new ArtifactLoader({ entries: [], roots: Array(ARTIFACT_ROOTS + 1).fill(subject) }),
			).toThrow(/limit/)
			expect(
				() =>
					new ArtifactLoader({ entries: Array(ARTIFACT_FILES + 1).fill(entry), roots: [subject] }),
			).toThrow(/limit/)
			const worker = createArtifactWorker(
				scratch,
				`
const options = ${JSON.stringify(options)}
const artifacts = new ArtifactLoader(options)
artifacts.inspect()
if (process.argv[2] === 'drift') writeFileSync(${JSON.stringify(part)}, 'export const value = 8\\n')
if (process.argv[2] === 'source-drift') writeFileSync(${JSON.stringify(sourcePart)}, 'export const value: number = 6\\n')
const namespace: unknown = await artifacts.load(${JSON.stringify(sourceEntry)})
assert.ok(typeof namespace === 'object' && namespace !== null && 'total' in namespace && 'late' in namespace && typeof namespace.late === 'function')
assert.equal(namespace.total, process.argv[2] === 'changed' ? 13 : 12)
assert.ok('asynchronous' in namespace)
assert.equal(namespace.asynchronous, 19)
if (process.argv[2] === 'late-drift') writeFileSync(${JSON.stringify(late)}, 'export const value = 12\\n')
const later = await namespace.late()
assert.equal(later.value, 11)
if (process.argv[2] === 'verify') writeFileSync(${JSON.stringify(part)}, 'export const value = 8\\n')
if (process.argv[2] === 'fresh') await new ArtifactLoader(options).load(${JSON.stringify(entry)})
artifacts.verify()
console.log('native-loaded:' + namespace.total + ':19:11')
`,
			)
			const loaded = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect({ status: loaded.status, stderr: loaded.status === 0 ? '' : loaded.stderr }).toEqual({
				status: 0,
				stderr: '',
			})
			expect(loaded.stdout).toContain('native-loaded:12:19:11')
			expect(scratch.read(marker)).toBe('ran')
			const builtOriginal = scratch.read(entry)
			if (builtOriginal === undefined) throw new Error('Missing built fixture')
			scratch.write(entry, "export { value } from '../src/index.js'\n")
			const builtEscape = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(builtEscape.status).not.toBe(0)
			expect(builtEscape.stderr).toContain('not admitted ESM')
			scratch.write(entry, "export { value } from '../node_modules/dependency/dist/index.cjs'\n")
			const commonjs = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect(commonjs.status).not.toBe(0)
			expect(commonjs.stderr).toContain('not admitted ESM')
			scratch.write(entry, builtOriginal)
			scratch.write(part, 'export const value = 8\n')
			const changedBuilt = spawnSync(process.execPath, [worker, 'changed'], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(changedBuilt.status).toBe(0)
			expect(changedBuilt.stdout).toContain('native-loaded:13:19:11')
			scratch.write(part, 'export const value = 7\n')
			const reused = spawnSync(process.execPath, [worker, 'fresh'], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(reused.status).not.toBe(0)
			expect(reused.stderr).toContain('fresh process')
			const drift = spawnSync(process.execPath, [worker, 'drift'], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(drift.status).not.toBe(0)
			expect(drift.stderr).toContain('drifted')
			scratch.write(part, 'export const value = 7\n')
			const sourceDrift = spawnSync(process.execPath, [worker, 'source-drift'], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(sourceDrift.status).not.toBe(0)
			expect(sourceDrift.stderr).toContain('drifted')
			scratch.write(sourcePart, 'export const value: number = 5\n')
			const lateDrift = spawnSync(process.execPath, [worker, 'late-drift'], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(lateDrift.status).not.toBe(0)
			expect(lateDrift.stderr).toContain('drifted')
			scratch.write(late, 'export const value = 11\n')
			const verify = spawnSync(process.execPath, [worker, 'verify'], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(verify.status).not.toBe(0)
			expect(verify.stderr).toContain('drifted')
			scratch.write(part, 'export const value = 7\n')
			const original = scratch.read(sourceEntry)
			expect(original).toBeDefined()
			if (original === undefined) throw new Error('Missing source fixture')
			scratch.write(
				sourceEntry,
				"import rubric from './rubric.json' with { type: 'json' }; export const total = rubric.hidden\n",
			)
			const sourceJSON = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect(sourceJSON.status).not.toBe(0)
			expect(sourceJSON.stderr).toContain('not admitted')
			scratch.write(sourceEntry, "throw new Error('source-top-level-failure')\n")
			const crash = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect(crash.status).not.toBe(0)
			expect(crash.stderr).toContain('source-top-level-failure')
			scratch.write(sourceEntry, 'export enum Unsupported { Value }\n')
			expect(() => new ArtifactLoader(options).inspect()).toThrow(/not supported/)
			scratch.write(sourceEntry, "export { value } from '../outside.js'\n")
			scratch.write('subject/studies/outside.ts', 'export const value = 42\n')
			const escape = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect(escape.status).not.toBe(0)
			expect(escape.stderr).toContain('escapes its root')
			scratch.write(sourceEntry, "export { value } from './missing.js'\n")
			const absence = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect(absence.status).not.toBe(0)
			expect(absence.stderr).toContain('not admitted')
			scratch.write(
				sourceEntry,
				"export { value } from 'data:text/javascript,export const value=42'\n",
			)
			const data = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect(data.status).not.toBe(0)
			expect(data.stderr).toContain('URL is unsupported')
			scratch.write(sourceEntry, "export * from 'node:module'\n")
			const builtin = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect(builtin.status).not.toBe(0)
			expect(builtin.stderr).toContain('alternate loader is unsupported')
			scratch.write(sourceEntry, original)
			scratch.write('subject/studies/example/part.js', 'export const value = 99\n')
			expect(() => new ArtifactLoader(options).inspect()).toThrow(/ambiguous/)
			scratch.remove('subject/studies/example/part.js')
			scratch.link('subject/studies/example/linked', scratch.ensure('outside'))
			expect(() => new ArtifactLoader(options).inspect()).toThrow(/links are unsupported/)
			scratch.remove('subject/studies/example/linked')
			scratch.write(sourcePart, 'export const value: number = 6\n')
			expect(new ArtifactLoader(options).inspect().digest).not.toBe(inventory.digest)
			expect(() => artifacts.verify()).toThrow(/drifted/)
			const changedSource = spawnSync(process.execPath, [worker, 'changed'], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(changedSource.status).toBe(0)
			expect(changedSource.stdout).toContain('native-loaded:13:19:11')
			scratch.write(sourcePart, 'export const value: number = 5\n')
			scratch.write('subject/studies/example/added.ts', 'export const added = true\n')
			expect(() => artifacts.verify()).toThrow(/drifted/)
			scratch.remove('subject/studies/example/added.ts')
			scratch.write('subject/dist/added.js', 'export const added = true\n')
			expect(() => artifacts.verify()).toThrow(/drifted/)
			scratch.remove('subject/dist/added.js')
			artifacts.verify()
			const oversized = scratch.write('subject/studies/example/oversized.ts', '')
			const descriptor = openSync(oversized, 'w')
			try {
				ftruncateSync(descriptor, ARTIFACT_FILE_BYTES + 1)
			} finally {
				closeSync(descriptor)
			}
			expect(() => new ArtifactLoader(options).inspect()).toThrow(/byte limit/)
			scratch.remove(oversized)
			const sourceOnly = createArtifactWorker(
				scratch,
				`const options = ${JSON.stringify({ entries: [], roots: [], source: { root: sourceRoot, entry: sourcePart } })}; const artifacts = new ArtifactLoader(options); const namespace = await artifacts.load(options.source.entry); assert.equal(namespace.value, 5); console.log('source-only-loaded')`,
			)
			const isolated = spawnSync(process.execPath, [sourceOnly], {
				encoding: 'utf8',
				timeout: 15000,
			})
			expect(isolated.status).toBe(0)
			expect(isolated.stdout).toContain('source-only-loaded')
		} finally {
			await destroyScratch(scratch)
		}
	}, 60000)

	it('refuses excluded built entries at direct and transitive edges while shared admitted modules load', async () => {
		const scratch = createScratch()
		try {
			const subject = scratch.ensure('subject')
			scratch.write(
				'subject/package.json',
				JSON.stringify({
					name: 'subject',
					version: '1.0.0',
					type: 'module',
					exports: './dist/index.js',
				}),
			)
			const marker = join(scratch.path, 'evaluated.txt')
			const entry = scratch.write(
				'subject/dist/index.js',
				`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'subject'); export const value = 1\n`,
			)
			const shared = scratch.write('subject/dist/shared.js', 'export const shared = 3\n')
			const sourceRoot = scratch.ensure('subject/studies/adapter')
			scratch.write('subject/studies/adapter/part.ts', "export { value } from 'subject'\n")
			const sourceEntry = scratch.write(
				'subject/studies/adapter/index.ts',
				`export { shared } from ${JSON.stringify(pathToFileURL(shared).href)}\nexport const value = 0\n`,
			)
			const options = {
				entries: [],
				roots: [subject],
				source: { root: sourceRoot, entry: sourceEntry },
			}
			expect(new ArtifactLoader({ ...options, excluded: [entry] }).inspect().digest).toBe(
				new ArtifactLoader(options).inspect().digest,
			)
			const load = `.load(${JSON.stringify(sourceEntry)})\nconsole.log('excluded-loaded:' + namespace.value)\n`
			const worker = createArtifactWorker(
				scratch,
				`const namespace = await new ArtifactLoader(${JSON.stringify({ ...options, excluded: [entry] })})${load}`,
			)
			const allowed = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect({
				status: allowed.status,
				stderr: allowed.status === 0 ? '' : allowed.stderr,
			}).toEqual({
				status: 0,
				stderr: '',
			})
			expect(allowed.stdout).toContain('excluded-loaded:0')
			for (const source of [
				"export { value } from 'subject'\n",
				"export { value } from './part.js'\n",
			]) {
				scratch.write('subject/studies/adapter/index.ts', source)
				const refused = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
				expect(refused.status).not.toBe(0)
				expect(refused.stderr).toContain(`Artifact module is excluded: ${entry}`)
				expect(scratch.has(marker)).toBe(false)
			}
			createArtifactWorker(
				scratch,
				`const namespace = await new ArtifactLoader(${JSON.stringify(options)})${load}`,
			)
			const control = spawnSync(process.execPath, [worker], { encoding: 'utf8', timeout: 15000 })
			expect({
				status: control.status,
				stderr: control.status === 0 ? '' : control.stderr,
			}).toEqual({
				status: 0,
				stderr: '',
			})
			expect(control.stdout).toContain('excluded-loaded:1')
			expect(scratch.read(marker)).toBe('subject')
		} finally {
			await destroyScratch(scratch)
		}
	}, 30000)

	it('refuses file counts, aggregate bytes, traversal populations and depth at finite capture limits', async () => {
		const scratch = createScratch()
		try {
			const source = scratch.ensure('files')
			for (const index of Array.from({ length: ARTIFACT_FILES + 1 }).keys())
				scratch.write(join(source, `${index}.ts`), '')
			expect(() =>
				new ArtifactLoader({
					entries: [],
					roots: [],
					source: { root: source, entry: join(source, '0.ts') },
				}).inspect(),
			).toThrow('file count limit')
			const bytes = scratch.ensure('bytes')
			for (const index of Array.from({ length: ARTIFACT_BYTES / ARTIFACT_FILE_BYTES + 1 }).keys()) {
				const descriptor = openSync(join(bytes, `${index}.ts`), 'w')
				try {
					ftruncateSync(descriptor, ARTIFACT_FILE_BYTES)
				} finally {
					closeSync(descriptor)
				}
			}
			expect(() =>
				new ArtifactLoader({
					entries: [],
					roots: [],
					source: { root: bytes, entry: join(bytes, '0.ts') },
				}).inspect(),
			).toThrow('byte limit')
			const visits = scratch.ensure('visits')
			scratch.write(
				'visits/package.json',
				JSON.stringify({ name: 'visits', version: '1.0.0', type: 'module' }),
			)
			for (const index of Array.from({
				length: Math.ceil(ARTIFACT_VISITS / ARTIFACT_ROOTS) + 1,
			}).keys())
				scratch.write(`visits/dist/${index}.txt`, '')
			expect(() =>
				new ArtifactLoader({
					entries: [join(visits, 'dist/0.js')],
					roots: Array(ARTIFACT_ROOTS).fill(visits),
				}).inspect(),
			).toThrow('traversal limit')
			const depth = scratch.ensure('depth')
			const directory = scratch.ensure(
				join(depth, ...Array.from({ length: ARTIFACT_DEPTH + 1 }, () => 'd')),
			)
			const entry = scratch.write(join(directory, 'index.ts'), '')
			expect(() =>
				new ArtifactLoader({ entries: [], roots: [], source: { root: depth, entry } }).inspect(),
			).toThrow('depth limit')
		} finally {
			await destroyScratch(scratch)
		}
	}, 60000)

	it('auto-admits nested node_modules/@orkestrel/* inside trusted Study roots during inspect, load, verify, and materialize while keeping external and non-@orkestrel omissions refused', async () => {
		const scratch = createScratch()
		try {
			const app = scratch.ensure('app')
			const instrument = join(app, 'node_modules', '@orkestrel', 'study')
			const hoistedConsole = join(app, 'node_modules', '@orkestrel', 'console')
			const nestedAgent = join(
				app,
				'node_modules',
				'@orkestrel',
				'study',
				'node_modules',
				'@orkestrel',
				'agent',
			)
			const outsideOrkestrel = scratch.ensure('external-orkestrel')
			scratch.write(
				'app/package.json',
				JSON.stringify({
					name: 'app',
					version: '1.0.0',
					type: 'module',
					exports: './dist/index.js',
					dependencies: { '@orkestrel/study': '1.0.0' },
				}),
			)
			scratch.write('app/dist/index.js', 'export const app = "app"\n')
			scratch.write(
				'app/node_modules/@orkestrel/study/package.json',
				JSON.stringify({
					name: '@orkestrel/study',
					version: '1.0.0',
					type: 'module',
					exports: './dist/index.js',
					dependencies: { '@orkestrel/console': '1.0.0', '@orkestrel/agent': '1.0.0' },
				}),
			)
			scratch.write(
				'app/node_modules/@orkestrel/study/dist/index.js',
				"import { tag as consoleTag } from '@orkestrel/console'; import { tag as agentTag } from '@orkestrel/agent'; export const study = `${consoleTag}:${agentTag}`\n",
			)
			scratch.write(
				'app/node_modules/@orkestrel/console/package.json',
				JSON.stringify({
					name: '@orkestrel/console',
					version: '1.0.0',
					type: 'module',
					exports: './dist/index.js',
				}),
			)
			scratch.write(
				'app/node_modules/@orkestrel/console/dist/index.js',
				'export const tag = "hoisted-console"\n',
			)
			scratch.write(
				'app/node_modules/@orkestrel/study/node_modules/@orkestrel/agent/package.json',
				JSON.stringify({
					name: '@orkestrel/agent',
					version: '1.0.0',
					type: 'module',
					exports: './dist/index.js',
				}),
			)
			scratch.write(
				'app/node_modules/@orkestrel/study/node_modules/@orkestrel/agent/dist/index.js',
				'export const tag = "nested-agent"\n',
			)
			scratch.write(
				'external-orkestrel/package.json',
				JSON.stringify({
					name: '@orkestrel/outside',
					version: '1.0.0',
					type: 'module',
					exports: './dist/index.js',
				}),
			)
			scratch.write('external-orkestrel/dist/index.js', 'export const outside = true\n')
			const adapterRoot = scratch.ensure('app/studies/adapter')
			const adapterEntry = scratch.write(
				'app/studies/adapter/index.ts',
				"import { study } from '@orkestrel/study'; export const result = study\n",
			)
			const options = {
				entries: [],
				roots: [app, instrument],
				instrument,
				source: { root: adapterRoot, entry: adapterEntry },
			}
			const loader = new ArtifactLoader(options)
			const inventory = loader.inspect()
			expect(inventory.packages.map((packageEntry) => packageEntry.root)).toEqual(
				[app, hoistedConsole, instrument, nestedAgent].toSorted(),
			)
			expect(() => loader.verify()).not.toThrow()
			const closure = await loader.materialize(join(scratch.path, 'frozen'))
			expect(closure.options.roots).toHaveLength(4)

			const worker = createArtifactWorker(
				scratch,
				`const options = ${JSON.stringify(options)}; const loader = new ArtifactLoader(options); const ns = await loader.load(options.source.entry); assert.equal(ns.result, 'hoisted-console:nested-agent'); loader.verify(); console.log('nested-orkestrel-loaded')`,
			)
			const loaded = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 15000,
				windowsHide: true,
			})
			expect(loaded.status).toBe(0)
			expect(loaded.stdout).toContain('nested-orkestrel-loaded')

			// Drift inside an auto-admitted nested @orkestrel/* package is caught on verify().
			scratch.write(
				'app/node_modules/@orkestrel/study/node_modules/@orkestrel/agent/dist/index.js',
				'export const tag = "drifted"\n',
			)
			expect(() => loader.verify()).toThrow(/drifted/)

			// External @orkestrel/* root outside trusted Study roots remains refused on load().
			scratch.write(
				'app/studies/adapter/index.ts',
				`export * from ${JSON.stringify(pathToFileURL(join(outsideOrkestrel, 'dist', 'index.js')).href)}\n`,
			)
			const externalRefusal = spawnSync(process.execPath, [worker], {
				encoding: 'utf8',
				timeout: 15000,
				windowsHide: true,
			})
			expect(externalRefusal.status).not.toBe(0)
			expect(externalRefusal.stderr).toContain('not admitted ESM')
		} finally {
			await destroyScratch(scratch)
		}
	}, 20000)
})
