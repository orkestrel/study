import { createRecorder, requireValue } from '@orkestrel/test'
import { createScratch, destroyScratch } from '@orkestrel/test/server'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ARTIFACT_FILES, ARTIFACT_ROOTS } from '../../../../src/server/artifacts/constants.js'
import { ArtifactLoader } from '../../../../src/server/artifacts/ArtifactLoader.js'
import {
	isArtifactClosure,
	isArtifactKey,
	isArtifactLoaderOptions,
	isArtifactMember,
} from '../../../../src/server/artifacts/validators.js'
import {
	createUnreadableArtifactDestination,
	ARTIFACT_CLOSURE_FILES,
	ARTIFACT_REFUSED_KEYS,
	buildArtifactClosureOptions,
} from '../../../setupServer.js'

describe('artifact validators', () => {
	it.each(['entries', 'roots', 'excluded', 'assets'])(
		'refuses an oversized %s selection before reading any of its elements',
		(group) => {
			const limit = group === 'roots' ? ARTIFACT_ROOTS : ARTIFACT_FILES
			const reads = createRecorder<readonly []>()
			const selection = Object.defineProperty(
				Array.from({ length: limit + 1 }, () => 'path'),
				0,
				{ enumerable: true, get: () => (reads.handler(), 'path') },
			)
			expect(isArtifactLoaderOptions({ entries: [], roots: [], [group]: selection })).toBe(false)
			expect(reads.calls).toEqual([])
		},
	)

	it('admits excluded selections through the file limit and refuses malformed selections', () => {
		expect(isArtifactLoaderOptions({ entries: [], roots: [], excluded: [] })).toBe(true)
		expect(
			isArtifactLoaderOptions({
				entries: [],
				roots: [],
				excluded: Array.from({ length: ARTIFACT_FILES }, () => 'path'),
			}),
		).toBe(true)
		expect(isArtifactLoaderOptions({ entries: [], roots: [], excluded: 'path' })).toBe(false)
		expect(isArtifactLoaderOptions({ entries: [], roots: [], excluded: [false] })).toBe(false)
	})

	it('narrows closure shapes and refuses malformed and unreadable records without throwing', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const options = buildArtifactClosureOptions(scratch)
			const closure = await new ArtifactLoader(options).materialize(join(scratch.path, 'copy'))
			expect(isArtifactLoaderOptions(options)).toBe(true)
			expect(isArtifactClosure(closure)).toBe(true)
			for (const member of closure.members) expect(isArtifactMember(member)).toBe(true)
			for (const key of ARTIFACT_REFUSED_KEYS) expect(isArtifactKey(key)).toBe(false)
			expect(isArtifactKey('caf\u00e9/e\u0301.txt')).toBe(true)
			for (const invalid of [undefined, null, [], 1, {}, createUnreadableArtifactDestination()]) {
				expect(isArtifactClosure(invalid)).toBe(false)
				expect(isArtifactLoaderOptions(invalid)).toBe(false)
				expect(isArtifactMember(invalid)).toBe(false)
			}
			expect(isArtifactClosure({ ...closure, members: [] })).toBe(false)
			expect(isArtifactClosure({ ...closure, extra: true })).toBe(false)
			expect(
				isArtifactClosure(Object.defineProperty({ ...closure }, 'hidden', { value: true })),
			).toBe(false)
			const member = requireValue(closure.members[0])
			expect(isArtifactMember({ ...member, extra: true })).toBe(false)
			expect(
				isArtifactMember(Object.defineProperty({ ...member }, 'hidden', { value: true })),
			).toBe(false)
			expect(isArtifactLoaderOptions({ ...options, source: {} })).toBe(false)
			expect(
				isArtifactLoaderOptions({
					...options,
					source: { root: scratch.path, entry: 'index.js', extra: true },
				}),
			).toBe(false)
			expect(isArtifactLoaderOptions({ ...options, extra: true })).toBe(false)
			expect(
				isArtifactLoaderOptions(Object.defineProperty({ ...options }, 'hidden', { value: true })),
			).toBe(false)
			expect(isArtifactLoaderOptions({ ...options, assets: [false] })).toBe(false)
			expect(
				isArtifactMember({ source: '', key: 'plain', digest: '0'.repeat(64), size: Number.NaN }),
			).toBe(false)
		} finally {
			await destroyScratch(scratch)
		}
	})
})
