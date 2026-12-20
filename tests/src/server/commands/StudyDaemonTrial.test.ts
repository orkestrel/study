import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { StudyDaemonTrial } from '../../../../src/server/commands/StudyDaemonTrial.js'
import {
	buildStudyExchangeRows,
	buildStudyLibrary,
	createStudyScratch,
} from '../../../setupServer.js'

describe('StudyDaemonTrial', () => {
	it('refuses a maintenance send before its journal opens', async () => {
		const declaration = buildStudyExchangeRows()[0]
		if (declaration?.phase !== 'declaration') throw new Error('Missing fixture declaration')
		const trial = new StudyDaemonTrial({
			destination: { path: resolve('tmp/units/absent-exchanges.jsonl'), declaration },
			signal: new AbortController().signal,
		})
		await expect(
			trial.fetch('http://127.0.0.1:1/api/generate', { method: 'POST', body: '{}' }),
		).rejects.toThrow('Daemon journal is not open')
	})

	it('closes the opened journal handle when sink construction throws', async () => {
		const scratch = createStudyScratch(resolve('tmp/units'), 'orkestrel-test-')
		try {
			const built = await buildStudyLibrary(
				scratch,
				resolve('src/server/commands/StudyDaemonTrial.ts'),
			)
			const declaration = buildStudyExchangeRows()[0]
			if (declaration?.phase !== 'declaration') throw new Error('Missing fixture declaration')
			const path = join(scratch.path, 'invalid-exchanges.jsonl')
			const result = spawnSync(
				process.execPath,
				[
					'--expose-gc',
					'-e',
					`import { StudyDaemonTrial } from ${JSON.stringify(pathToFileURL(built).href)}
const warnings = []
process.on('warning', (warning) => warnings.push(warning.code ?? warning.message))
const trial = new StudyDaemonTrial({
	destination: { path: ${JSON.stringify(path)}, declaration: ${JSON.stringify({ ...declaration, record: { ...declaration.record, bytes: -1 } })} },
	signal: new AbortController().signal,
})
try { await trial.execute({ unload: async () => undefined }) } catch {}
global.gc()
await new Promise((done) => setTimeout(done, 50))
global.gc()
await new Promise((done) => setTimeout(done, 50))
process.stdout.write(JSON.stringify(warnings))`,
				],
				{ encoding: 'utf8', windowsHide: true, cwd: resolve('.') },
			)
			expect(result.error).toBeUndefined()
			expect(result.stderr).toBe('')
			expect(result.status).toBe(0)
			expect(result.stdout).toBe('[]')
		} finally {
			scratch.destroy()
		}
	}, 30000)
})
