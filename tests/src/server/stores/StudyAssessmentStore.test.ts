import type { StudyJudgment } from '../../../../src/core/types.js'
import { createRecorder, requireValue } from '@orkestrel/test'
import { createScratch } from '@orkestrel/test/server'
import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildCompactCustodyManifest, buildStudyRubric, readSettled } from '../../../setupStudy.js'
import {
	buildCustodyAssessment,
	buildCustodyLabels,
	buildCustodyPacketLabels,
	buildStudyObservedResult,
	changeStudyPublishedResult,
	measureStudyLabeledWrite,
	retainStudyFixture,
	retainStudyLabeledFixture,
} from '../../../setupServer.js'
import { StudyAssessmentStore } from '../../../../src/server/stores/StudyAssessmentStore.js'
import { parseStudyLabelSheet } from '../../../../src/core/parsers.js'
import { decodeStudyJSON, encodeStudyJSON, hashStudyBytes } from '../../../../src/server/helpers.js'
import {
	buildStudyPacket,
	computeStudyPacketDigest,
} from '../../../../src/server/stores/helpers.js'

describe('StudyGradingStore', () => {
	it('binds neutral packet and private map bytes and refuses forged, tampered or foreign packet custody', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const base = buildCustodyAssessment(result, rubric)
			const packet = buildStudyPacket(result, rubric, base.rubric)
			if (packet === undefined) throw new Error('Missing packet fixture')
			const assessment = { ...base, packet: computeStudyPacketDigest(packet) }
			const store = new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric), packet })
			const original = await readFile(join(result.directory, 'execution', 'manifest.json'))
			const id = await store.write(assessment)
			expect(await store.write(assessment)).toBe(id)
			await appendFile(
				join(result.directory, 'grades', id, `${assessment.packet}.packet.json`),
				' ',
			)
			await expect(store.read(id)).rejects.toMatchObject({ code: 'CUSTODY' })
			const later = await store.write({ ...assessment, grader: 'packet-v2' })
			await appendFile(
				join(result.directory, 'grades', later, `${assessment.packet}.mapping.json`),
				' ',
			)
			await expect(store.read(later)).rejects.toMatchObject({ code: 'CUSTODY' })
			const forged = { ...packet, legend: encodeStudyJSON({ entries: [] }) }
			await expect(
				new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric), packet: forged }).write(
					{
						...assessment,
						packet: computeStudyPacketDigest(forged),
					},
				),
			).rejects.toMatchObject({ code: 'CUSTODY' })
			const labels = buildCustodyPacketLabels(result, rubric)
			const foreign = {
				...labels,
				judgments: labels.judgments.map((judgment) => ({ ...judgment, criterion: 'first-write' })),
			}
			await expect(
				new StudyAssessmentStore({
					result,
					rubric: encodeStudyJSON(rubric),
					packet,
					labels: encodeStudyJSON(foreign),
				}).write({ ...assessment, labels: hashStudyBytes(encodeStudyJSON(foreign)) }),
			).rejects.toMatchObject({ code: 'EVIDENCE' })
			expect(await readFile(join(result.directory, 'execution', 'manifest.json'))).toEqual(original)
		} finally {
			scratch.destroy()
		}
	}, 20000)
	it('reproduces the same exact predicate grading identity and preserves execution bytes', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const grades = new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric) })
			const original = await Promise.all(
				result.seal.files.map((file) =>
					readFile(join(result.directory, 'execution', ...file.path.split('/'))),
				),
			)
			const assessment = buildCustodyAssessment(result, rubric)
			const [id, duplicate] = await Promise.all([
				grades.write(assessment),
				grades.write(assessment),
			])
			expect(duplicate).toBe(id)
			expect(
				await new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric) }).write(
					assessment,
				),
			).toBe(id)
			expect(await grades.read(id)).toEqual({ ...assessment, labels: undefined })
			expect(await grades.read('f'.repeat(64))).toBeUndefined()
			const changed = await grades.write({ ...assessment, grader: 'predicate-v2' })
			expect(changed).not.toBe(id)
			expect(scratch.names('result/grades')).toEqual(expect.arrayContaining([id, changed]))
			expect(
				await Promise.all(
					result.seal.files.map((file) =>
						readFile(join(result.directory, 'execution', ...file.path.split('/'))),
					),
				),
			).toEqual(original)
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('settles a later write only after every earlier write settled', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const grades = new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric) })
			const assessment = buildCustodyAssessment(result, rubric)
			const first = grades.write(assessment)
			// Refused after the same verification the first write needs, so it would settle first if unqueued.
			const second = grades.write({ ...assessment, rubric: 'f'.repeat(64) })
			await expect(second).rejects.toMatchObject({ code: 'EVIDENCE' })
			expect(await readSettled(first)).toBe(true)
			expect(scratch.names('result/grades')).toEqual([await first])
		} finally {
			scratch.destroy()
		}
	})

	it('imports exact labels bytes and assigns distinct identities to changed label provenance', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const originalLabels = buildCustodyLabels(result)
			const base = buildCustodyAssessment(result, rubric, originalLabels)
			const packet = buildStudyPacket(result, rubric, base.rubric)
			if (packet === undefined) throw new Error('Missing packet fixture')
			const labels = buildCustodyPacketLabels(result, rubric)
			const assessment = {
				...base,
				labels: hashStudyBytes(encodeStudyJSON(labels)),
				packet: computeStudyPacketDigest(packet),
			}
			const first = new StudyAssessmentStore({
				result,
				rubric: encodeStudyJSON(rubric),
				labels: encodeStudyJSON(labels),
				packet,
			})
			const id = await first.write(assessment)
			const changed = { ...labels, labeler: 'human-v2' }
			const second = new StudyAssessmentStore({
				result,
				rubric: encodeStudyJSON(rubric),
				labels: encodeStudyJSON(changed),
				packet,
			})
			const later = await second.write({
				...assessment,
				labels: hashStudyBytes(encodeStudyJSON(changed)),
			})
			expect(later).not.toBe(id)
			expect(
				await readFile(join(result.directory, 'grades', id, `${assessment.labels}.labels.json`)),
			).toEqual(Buffer.from(encodeStudyJSON(labels)))
			expect((await first.read(id))?.judgments).toEqual(assessment.judgments)
			expect((await first.read(later))?.labels).not.toBe(assessment.labels)
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('refuses omitted coverage, foreign attempt identities, artifact bindings, and unbound semantic success', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const grades = new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric) })
			const assessment = buildCustodyAssessment(result, rubric)
			await expect(grades.write({ ...assessment, judgments: [] })).rejects.toMatchObject({
				code: 'EVIDENCE',
			})
			await expect(grades.write({ ...assessment, attempts: ['unexecuted'] })).rejects.toMatchObject(
				{
					code: 'EVIDENCE',
				},
			)
			await expect(
				grades.write({ ...assessment, result: result.manifest.id }),
			).rejects.toMatchObject({
				code: 'EVIDENCE',
			})
			await expect(grades.write({ ...assessment, rubric: 'f'.repeat(64) })).rejects.toMatchObject({
				code: 'EVIDENCE',
			})
			await expect(grades.write({ ...assessment, labels: 'f'.repeat(64) })).rejects.toMatchObject({
				code: 'EVIDENCE',
			})
			await expect(
				grades.write({
					...assessment,
					judgments: assessment.judgments.map((judgment) =>
						judgment.method === 'human'
							? { ...judgment, verdict: 'achieved', references: ['unbound'] }
							: judgment,
					),
				}),
			).rejects.toMatchObject({ code: 'EVIDENCE' })
			expect(scratch.has('result/grades')).toBe(false)
		} finally {
			scratch.destroy()
		}
	}, 10000)

	it('refuses a read and a write once the execution changes after the store was built', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const grades = new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric) })
			const assessment = buildCustodyAssessment(result, rubric)
			const id = await grades.write(assessment)
			const trial = requireValue(result.manifest.schedule[0])
			await appendFile(
				join(result.directory, 'execution', 'trials', trial.id, 'evidence.jsonl'),
				'{"event":"saved","goal":"write","value":"saved:fabricated"}\n',
			)
			await expect(grades.read(id)).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(grades.write({ ...assessment, grader: 'after-tamper' })).rejects.toMatchObject({
				code: 'CUSTODY',
			})
			expect(scratch.names('result/grades')).toEqual([id])
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('verifies the execution twice per write and twice per read', async () => {
		const scratch = createScratch()
		try {
			const retained = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const reads = createRecorder<[]>()
			const rubric = buildStudyRubric()
			const grades = new StudyAssessmentStore({
				result: buildStudyObservedResult(retained, reads.handler),
				rubric: encodeStudyJSON(rubric),
			})
			// After construction, only a verification reads the result directory, once each.
			reads.clear()
			const id = await grades.write(buildCustodyAssessment(retained, rubric))
			expect(reads.count).toBe(2)
			reads.clear()
			await grades.read(id)
			expect(reads.count).toBe(2)
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('refuses a write whose execution changes after it publishes, and keeps the published version', async () => {
		const scratch = createScratch()
		try {
			const retained = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const grades = new StudyAssessmentStore({
				result: buildStudyObservedResult(retained, () => changeStudyPublishedResult(retained)),
				rubric: encodeStudyJSON(rubric),
			})
			await expect(grades.write(buildCustodyAssessment(retained, rubric))).rejects.toMatchObject({
				code: 'CUSTODY',
				message: 'Execution seal does not match the complete byte inventory',
			})
			expect(scratch.names('result/grades')).toHaveLength(1)
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('validates a labeled grading in time that grows linearly with its packet rows', async () => {
		const scratch = createScratch()
		try {
			// A first write warms the code paths, so neither measured write pays for compilation.
			await measureStudyLabeledWrite(
				await retainStudyLabeledFixture(join(scratch.path, 'warm'), 16),
			)
			const small = await measureStudyLabeledWrite(
				await retainStudyLabeledFixture(join(scratch.path, 'small'), 64),
			)
			const large = await measureStudyLabeledWrite(
				await retainStudyLabeledFixture(join(scratch.path, 'large'), 256),
			)
			// Four times the rows costs at most four times as much when each row is looked up once, and sixteen times under a search per row.
			expect(large / small).toBeLessThan(8)
		} finally {
			scratch.destroy()
		}
	}, 120000)

	it('refuses a grading that leaves an imported label unrecorded', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyLabeledFixture(join(scratch.path, 'result'), 3)
			const store = new StudyAssessmentStore({
				result: fixture.result,
				rubric: fixture.rubric,
				labels: fixture.labels,
				packet: fixture.packet,
			})
			const [first, ...rest] = fixture.assessment.judgments
			const unlabeled: StudyJudgment = {
				...requireValue(first),
				verdict: 'unknown',
				method: 'human',
				reason: 'No label in the selected imported packet',
				references: [],
			}
			await expect(
				store.write({ ...fixture.assessment, judgments: [unlabeled, ...rest] }),
			).rejects.toMatchObject({
				code: 'EVIDENCE',
				message: 'Imported label is absent or differs from its recorded judgment',
			})
			expect(scratch.has('result/grades')).toBe(false)
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('translates its imported labels through the verified horizon, and none without labels', async () => {
		const scratch = createScratch()
		try {
			const fixture = await retainStudyLabeledFixture(join(scratch.path, 'result'), 3)
			const store = new StudyAssessmentStore({
				result: fixture.result,
				rubric: fixture.rubric,
				labels: fixture.labels,
				packet: fixture.packet,
			})
			expect(store.translate()).toEqual(fixture.assessment.judgments)
			expect(
				new StudyAssessmentStore({ result: fixture.result, rubric: fixture.rubric }).translate(),
			).toEqual([])
			const foreign = new StudyAssessmentStore({
				result: fixture.result,
				rubric: fixture.rubric,
				labels: encodeStudyJSON({
					...parseStudyLabelSheet(decodeStudyJSON(fixture.labels)),
					packet: 'f'.repeat(64),
				}),
			})
			expect(() => foreign.translate()).toThrow('Labels bind a different semantic packet')
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('detects tampered grading, artifact, and execution bytes and never overwrites them', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const grades = new StudyAssessmentStore({ result, rubric: encodeStudyJSON(rubric) })
			const assessment = buildCustodyAssessment(result, rubric)
			const id = await grades.write(assessment)
			const artifact = join(result.directory, 'grades', id, `${assessment.rubric}.rubric.json`)
			await appendFile(artifact, ' ')
			await expect(grades.read(id)).rejects.toMatchObject({ code: 'CUSTODY' })
			await expect(grades.write(assessment)).rejects.toMatchObject({ code: 'CUSTODY' })
			expect((await readFile(artifact, 'utf8')).endsWith(' ')).toBe(true)
			const later = await grades.write({ ...assessment, grader: 'later' })
			await appendFile(join(result.directory, 'grades', later, 'grading.json'), ' ')
			await expect(grades.read(later)).rejects.toMatchObject({ code: 'CUSTODY' })
			await appendFile(join(result.directory, 'execution', 'manifest.json'), ' ')
			await expect(grades.write({ ...assessment, grader: 'after-tamper' })).rejects.toMatchObject({
				code: 'CUSTODY',
			})
		} finally {
			scratch.destroy()
		}
	}, 20000)

	it('publishes identical grading versions atomically across separate stores without staging residue', async () => {
		const scratch = createScratch()
		try {
			const result = await retainStudyFixture(
				join(scratch.path, 'result'),
				buildCompactCustodyManifest(),
			)
			const rubric = buildStudyRubric()
			const labels = buildCustodyPacketLabels(result, rubric)
			const base = buildCustodyAssessment(result, rubric, buildCustodyLabels(result))
			const packet = buildStudyPacket(result, rubric, base.rubric)
			if (packet === undefined) throw new Error('Missing packet fixture')
			const assessment = {
				...base,
				labels: hashStudyBytes(encodeStudyJSON(labels)),
				packet: computeStudyPacketDigest(packet),
			}
			const options = {
				result,
				rubric: encodeStudyJSON(rubric),
				labels: encodeStudyJSON(labels),
				packet,
			}
			const first = new StudyAssessmentStore(options)
			const second = new StudyAssessmentStore(options)
			const [firstId, secondId] = await Promise.all([
				first.write(assessment),
				second.write(assessment),
			])
			expect(firstId).toBe(secondId)
			expect(scratch.names('result/grades')).toEqual([firstId])
			expect((await first.read(firstId))?.judgments).toEqual(assessment.judgments)
		} finally {
			scratch.destroy()
		}
	}, 20000)
})
