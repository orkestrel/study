import type { StudyArtifactIdentity } from '@src/core'
import type { StudyArtifactLoaderInterface, StudyArtifactLoaderOptions } from './types.js'
import type { StudyAdapterInterface, StudyArtifactModule } from '../adapters/types.js'
import { StudyError } from '@src/core'
import { dirname, isAbsolute } from 'node:path'
import { readFileSync } from 'node:fs'
import { ArtifactLoader } from '../artifacts/ArtifactLoader.js'
import {
	computeArtifactRuntimeDigest,
	computeArtifactContentDigest,
	verifyArtifactClosure,
} from '../artifacts/helpers.js'
import { readStudyAdapter } from '../adapters/helpers.js'
import { hashStudyBytes } from '../helpers.js'
import { readStudyBytes } from '../stores/helpers.js'
import { STUDY_CUSTODY_BYTES } from '../stores/constants.js'
import {
	collectStudyEntries,
	computeStudyBundleDigest,
	computeStudyInstrumentDigest,
	resolveStudyInstrument,
	validateStudyRuntime,
} from './helpers.js'

/**
 * Binds consumer instrumentation separately from selected executable identities.
 * @example
 * ```ts
 * declare const options: StudyArtifactLoaderOptions
 * const artifacts = new StudyArtifactLoader(options)
 * const identity = await artifacts.inspect()
 * artifacts.verify()
 * ```
 */
export class StudyArtifactLoader implements StudyArtifactLoaderInterface {
	#options: StudyArtifactLoaderOptions
	#loader: ArtifactLoader | undefined
	#instrument: ArtifactLoader | undefined
	#identity: StudyArtifactIdentity | undefined
	#entry: string | undefined
	/** Owns resolved built and consumer source selections.
	 * @param options - The trusted host, adapter, and profile.
	 */
	constructor(options: StudyArtifactLoaderOptions) {
		this.#options = structuredClone(options)
		if (
			![
				options.entry,
				options.root,
				options.adapter,
				...collectStudyEntries(options.profile),
				...options.profile.roots,
			].every(isAbsolute)
		)
			throw new StudyError('CONFIG', 'Study artifact paths must be absolute')
	}
	/** Inventories bytes without importing selected code.
	 * @returns Bound executable and instrumentation identities.
	 */
	async inspect(): Promise<StudyArtifactIdentity> {
		const closure = this.#options.closure
		if (closure !== undefined) verifyArtifactClosure(closure.closure, true)
		if (this.#identity !== undefined) {
			this.verify()
			return this.#identity
		}
		const profile = this.#options.profile
		const instrument = resolveStudyInstrument(this.#options.entry)
		const roots = [...new Set([...profile.roots, instrument])]
		validateStudyRuntime(instrument, roots)
		const source = { root: dirname(this.#options.adapter), entry: this.#options.adapter }
		// Without a closure one loader serves both inventories, because a capture never reads its entries.
		const selected = new ArtifactLoader({
			entries: closure === undefined ? collectStudyEntries(profile) : [],
			roots,
			source,
			instrument,
		})
		this.#instrument = closure === undefined ? undefined : selected
		const entry = hashStudyBytes(await readStudyBytes(this.#options.entry, STUDY_CUSTODY_BYTES))
		this.#entry = entry
		this.#loader = closure === undefined ? selected : new ArtifactLoader(closure.closure.options)
		const inventory = this.#loader.inspect()
		const code =
			this.#instrument === undefined
				? { ...inventory, entries: [this.#options.adapter] }
				: this.#instrument.inspect()
		this.#identity = Object.freeze({
			runtime: computeArtifactRuntimeDigest(code),
			content: computeArtifactContentDigest({ ...code, entries: inventory.entries }, entry),
			agent: computeStudyBundleDigest(code, profile.agent),
			subject: computeStudyBundleDigest(code, profile.subject),
			provider:
				profile.provider === undefined
					? undefined
					: computeStudyBundleDigest(code, profile.provider.entry),
			instrument: computeStudyInstrumentDigest(entry, code),
		})
		if (closure === undefined) this.#check()
		else this.verify()
		return this.#identity
	}
	/** Loads the adapter from the trial inventory.
	 * @returns The complete consumer adapter.
	 */
	async adapter(): Promise<StudyAdapterInterface> {
		await this.#prepare()
		if (this.#loader === undefined)
			throw new StudyError('CONFIG', 'Artifact inspection is required')
		return readStudyAdapter(await this.#loader.load(this.#options.adapter))
	}
	/** Loads admitted built namespaces inside the trial child.
	 * @returns The agent, subject and optional provider; a shared entry loads once and keeps each role.
	 */
	async load(): Promise<StudyArtifactModule> {
		await this.#prepare()
		if (this.#loader === undefined)
			throw new StudyError('CONFIG', 'Artifact inspection is required')
		const profile = this.#options.profile
		const loaded: Array<readonly [string, unknown]> = []
		for (const entry of collectStudyEntries(profile))
			loaded.push([entry, await this.#loader.load(entry)])
		const namespaces = new Map(loaded)
		this.verify()
		const provider = profile.provider
		return Object.freeze({
			agent: namespaces.get(profile.agent),
			subject: namespaces.get(profile.subject),
			provider: provider === undefined ? undefined : namespaces.get(provider.entry),
		})
	}
	/** Refuses instrument and inventory drift after inspection. */
	verify(): void {
		if (this.#loader === undefined)
			throw new StudyError('CONFIG', 'Artifact inspection is required')
		this.#check()
		this.#loader.verify()
		this.#instrument?.verify()
		if (this.#options.closure !== undefined)
			verifyArtifactClosure(this.#options.closure.closure, true)
	}

	// Inspects once; after that, without a closure, rechecks only the instrument entry, because the following load verifies the forest before it imports.
	async #prepare(): Promise<void> {
		if (this.#options.closure !== undefined || this.#identity === undefined) await this.inspect()
		else this.#check()
	}

	// Refuses instrument entry bytes that differ from the inspected digest.
	#check(): void {
		if (hashStudyBytes(readFileSync(this.#options.entry)) !== this.#entry)
			throw new StudyError('FAULT', 'Study instrument bytes drifted')
	}
}
