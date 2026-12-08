import { createScratch, destroyScratch } from '@orkestrel/test/server'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ArtifactLoader } from '../../../../src/server/artifacts/ArtifactLoader.js'
import { isStudyClosure } from '../../../../src/server/commands/validators.js'
import { ARTIFACT_CLOSURE_FILES, buildArtifactClosureOptions } from '../../../setupServer.js'
import { buildStudyManifest } from '../../../setupStudy.js'

describe('isStudyClosure', () => {
	it('admits valid closure publications and refuses extra, non-enumerable, or unreadable keys', async () => {
		const scratch = createScratch({ files: ARTIFACT_CLOSURE_FILES })
		try {
			const closure = await new ArtifactLoader(buildArtifactClosureOptions(scratch)).materialize(
				join(scratch.path, 'copy'),
			)
			const { identity } = buildStudyManifest()
			const publication = {
				closure,
				root: scratch.path,
				entry: 'dist/index.js',
				target: 'study',
				profile: 'local',
				source: identity,
				identity,
				fingerprint: 'a'.repeat(64),
			}
			expect(isStudyClosure(publication)).toBe(true)
			expect(isStudyClosure({ ...publication, extra: true })).toBe(false)
			expect(
				isStudyClosure(Object.defineProperty({ ...publication }, 'hidden', { value: true })),
			).toBe(false)
			expect(isStudyClosure(undefined)).toBe(false)
			expect(isStudyClosure({})).toBe(false)
			expect(
				isStudyClosure({
					get closure() {
						throw new Error('unreadable')
					},
				}),
			).toBe(false)
		} finally {
			await destroyScratch(scratch)
		}
	})
})
