import type { StudyAttempt, StudyJudgment, StudyManifest, StudyProfile } from '@src/core'
import type { JSONValue } from '@orkestrel/contract'
import type {
	StudyAdapterInterface,
	StudyAdjudication,
	StudyProgressTarget,
} from '../adapters/types.js'
import type { ArtifactInventory } from '../artifacts/types.js'
import type { StudyTaskWorkerInterface } from './types.js'
import {
	isStudyError,
	StudyError,
	parseStudyDefinition,
	parseStudyProfile,
	parseStudyRubric,
	parseStudyScenario,
	isStudyJudgment,
} from '@src/core'
import { arrayOf, isArray, isJSONValue, isRecord, isString, parseJSON } from '@orkestrel/contract'
import { dirname, isAbsolute, join } from 'node:path'
import { ArtifactLoader } from '../artifacts/ArtifactLoader.js'
import { verifyArtifactClosure } from '../artifacts/helpers.js'
import { collectStudyEvidence } from '../commands/helpers.js'
import { isStudyClosure } from '../commands/validators.js'
import { readStudyAdapter } from '../adapters/helpers.js'
import { hashStudyBytes } from '../helpers.js'
import { STUDY_CUSTODY_BYTES } from '../stores/constants.js'
import { readStudyBytes } from '../stores/helpers.js'
import {
	isStudyCustodyAttempt,
	isStudyCustodyEvidence,
	isStudyCustodyManifest,
	isStudyCustodySeal,
	isStudyCustodyTrial,
} from '../stores/validators.js'
import { STUDY_FRAME_BYTES } from './constants.js'
import {
	collectStudyEntries,
	computeStudyBundleDigest,
	computeStudyInstrumentDigest,
	resolveStudyInstrument,
	validateStudyRuntime,
	valueToWire,
} from './helpers.js'

/**
 * Evaluates only admitted instrumentation in a disposable native child.
 * @remarks
 * A grading child reads and verifies the sealed evidence, then recomputes the agent, subject, and
 * provider bundle identities from the grading install and refuses with `CONFIG` when one differs
 * from the result's, all before any adapter module evaluates. It compares no instrument: the Study
 * executable and the adapter, which carries the grade function, may differ, and the assessment
 * records the grader's own instrument. Execution identity keeps the full instrument.
 * @example
 * ```ts
 * // Inside a child forked with an IPC channel, answer its one request and exit.
 * await new StudyTaskWorker().execute()
 * ```
 */
export class StudyTaskWorker implements StudyTaskWorkerInterface {
	/** Processes exactly one inherited request and returns a bounded response. */
	async execute(): Promise<void> {
		if (process.send === undefined || !process.connected)
			throw new StudyError('CONFIG', 'Adapter worker requires inherited IPC')
		process.channel?.ref()
		const value: unknown = await new Promise((resolve) => process.once('message', resolve))
		const outcome = await this.#execute(value).catch((error: unknown): JSONValue => ({
			error: error instanceof Error ? error.message : String(error),
			code: isStudyError(error) ? error.code : 'FAULT',
		}))
		const response: JSONValue =
			Buffer.byteLength(JSON.stringify(outcome)) > STUDY_FRAME_BYTES
				? { error: 'Adapter result exceeds the frame allowance', code: 'FAULT' }
				: outcome
		await new Promise<void>((resolve, reject) =>
			process.send?.(response, (error: Error | null) =>
				error === null ? resolve() : reject(error),
			),
		)
	}
	async #execute(value: unknown): Promise<JSONValue> {
		if (
			!isRecord(value) ||
			Buffer.byteLength(JSON.stringify(value)) > STUDY_FRAME_BYTES ||
			!isString(value.adapter) ||
			!isString(value.entry) ||
			!arrayOf(isString)(value.roots) ||
			!isRecord(value.input)
		)
			throw new StudyError('CONFIG', 'Adapter request is malformed')
		if (value.closure !== undefined && !isStudyClosure(value.closure))
			throw new StudyError('CONFIG', 'Adapter closure selection is malformed')
		const closure = value.closure
		if (closure !== undefined) verifyArtifactClosure(closure.closure, true)
		const runtime = resolveStudyInstrument(value.entry)
		const roots = [...new Set([...value.roots, runtime])]
		validateStudyRuntime(runtime, roots)
		// Grading reads and verifies its sealed evidence before any adapter module evaluates.
		const adjudication =
			value.operation === 'grade' ? await this.#adjudicate(value.input) : undefined
		// Validation precedes agent, subject and provider evaluation, so their selected entries stay
		// unreachable from every adapter import edge while shared admitted packages still load.
		const profile =
			value.operation === 'validate' ? parseStudyProfile(value.input.profile) : undefined
		const loader = new ArtifactLoader({
			entries: [],
			roots,
			instrument: runtime,
			source: { root: dirname(value.adapter), entry: value.adapter },
			...(profile === undefined ? {} : { excluded: collectStudyEntries(profile) }),
		})
		const inventory = loader.inspect()
		const instrument = computeStudyInstrumentDigest(
			hashStudyBytes(await readStudyBytes(value.entry, STUDY_CUSTODY_BYTES)),
			inventory,
		)
		if (adjudication !== undefined) this.#bundle(adjudication.manifest, inventory, value.root)
		const adapter = readStudyAdapter(await loader.load(value.adapter))
		if (profile === undefined && value.operation !== 'grade' && value.operation !== 'progress')
			throw new StudyError('CONFIG', 'Unknown adapter operation')
		const output: unknown =
			profile === undefined
				? adjudication === undefined
					? this.#progress(adapter, value.input)
					: this.#grade(adapter, adjudication)
				: this.#validate(adapter, value.input, profile)
		loader.verify()
		if (closure !== undefined) verifyArtifactClosure(closure.closure, true)
		return valueToWire({ instrument, value: output })
	}

	#validate(
		adapter: StudyAdapterInterface,
		input: Readonly<Record<string, unknown>>,
		profile: StudyProfile,
	): true {
		if (!isArray(input.scenarios)) throw new StudyError('CONFIG', 'Adapter scenarios are invalid')
		adapter.validate({
			definition: parseStudyDefinition(input.definition),
			scenarios: input.scenarios.map(parseStudyScenario),
			rubric: parseStudyRubric(input.rubric),
			profile,
		})
		return true
	}

	// Reads each scheduled trial's evidence from the sealed result against the seal the parent verified.
	async #adjudicate(input: Readonly<Record<string, unknown>>): Promise<StudyAdjudication> {
		const { directory, manifest, seal } = input
		if (
			!isString(directory) ||
			!isAbsolute(directory) ||
			!isStudyCustodyManifest(manifest) ||
			!isStudyCustodySeal(seal) ||
			seal.result !== manifest.id ||
			!isArray(input.attempts)
		)
			throw new StudyError('CONFIG', 'Adapter grading input is invalid')
		const attempts: readonly unknown[] = input.attempts
		if (
			!attempts.every((retained): retained is StudyAttempt =>
				isStudyCustodyAttempt(retained, manifest),
			)
		)
			throw new StudyError('CONFIG', 'Adapter attempts are invalid')
		const rubric = parseStudyRubric(input.rubric)
		const evidence = await collectStudyEvidence({ directory, manifest, seal })
		// The adapter receives unfrozen records and lists, as it did when they arrived through the frame.
		return {
			manifest,
			attempts,
			rubric,
			evidence: Object.fromEntries(
				Object.entries(evidence).map(([trial, records]) => [trial, [...records]]),
			),
		}
	}

	// Refuses a grading install whose agent, subject, or provider bundle differs from the execution's, before any adapter module evaluates.
	#bundle(manifest: StudyManifest, inventory: ArtifactInventory, root: unknown): void {
		const entry = parseJSON(manifest.host.entry ?? '')
		if (
			!isString(root) ||
			!isAbsolute(root) ||
			!isRecord(entry) ||
			!isString(entry.agent) ||
			!isString(entry.subject) ||
			(entry.provider !== undefined && !isString(entry.provider))
		)
			throw new StudyError('CONFIG', 'Execution does not retain relative role entry keys')
		const keys = [entry.agent, entry.subject, isString(entry.provider) ? entry.provider : undefined]
		if (keys.some((key) => key !== undefined && (isAbsolute(key) || key.includes('\\'))))
			throw new StudyError('CONFIG', 'Execution does not retain relative role entry keys')
		const [agent, subject, provider] = keys.map((key) =>
			key === undefined
				? undefined
				: computeStudyBundleDigest(inventory, join(root, ...key.split('/'))),
		)
		if (
			agent !== manifest.identity.agent ||
			subject !== manifest.identity.subject ||
			provider !== manifest.identity.provider
		)
			throw new StudyError(
				'CONFIG',
				"Grading bundle differs from the executed bundle; grade from an install whose agent, subject, and provider package bytes equal the execution's",
			)
	}

	#grade(adapter: StudyAdapterInterface, input: StudyAdjudication): readonly StudyJudgment[] {
		const output: unknown = adapter.grade(input)
		if (!isArray(output) || !output.every(isStudyJudgment))
			throw new StudyError('FAULT', 'Adapter returned invalid judgments')
		return output
	}

	#progress(
		adapter: StudyAdapterInterface,
		input: Readonly<Record<string, unknown>>,
	): readonly JSONValue[] {
		const targets: unknown = input.targets
		if (
			!isArray(targets) ||
			!targets.every(
				(target): target is StudyProgressTarget =>
					isRecord(target) &&
					isStudyCustodyTrial(target.trial) &&
					isString(target.goal) &&
					isArray(target.evidence) &&
					target.evidence.every(isStudyCustodyEvidence),
			)
		)
			throw new StudyError('CONFIG', 'Adapter progress input is invalid')
		if (adapter.progress === undefined) return []
		return targets.map((target) => {
			const projection = this.#project(adapter, target)
			if (!isJSONValue(projection))
				throw new StudyError(
					'FAULT',
					'Adapter returned an invalid progress projection for trial ' +
						JSON.stringify(target.trial.id) +
						' goal ' +
						JSON.stringify(target.goal),
				)
			return projection
		})
	}

	#project(adapter: StudyAdapterInterface, target: StudyProgressTarget): unknown {
		try {
			return adapter.progress?.(target)
		} catch (error) {
			throw new StudyError(
				isStudyError(error) ? error.code : 'FAULT',
				'Adapter progress failed for trial ' +
					JSON.stringify(target.trial.id) +
					' goal ' +
					JSON.stringify(target.goal) +
					': ' +
					(error instanceof Error ? error.message : String(error)),
			)
		}
	}
}
