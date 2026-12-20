import type { OllamaDaemonIdentity, OllamaDaemonInterface } from '@orkestrel/ollama/server'
import type { StudyTrial } from '@src/core'
import type { StudyDaemonSessionInterface, StudyDaemonSessionOptions } from './types.js'
import type { StudyExchangeDestination } from '../stores/types.js'
import { StudyError } from '@src/core'
import { canonicalStringify } from '@orkestrel/contract'
import { readFile } from 'node:fs/promises'
import { hashStudyBytes } from '../helpers.js'
import { validateStudyCaptureDeclaration } from '../processes/helpers.js'
import { StudyDaemonTrial } from './StudyDaemonTrial.js'

/** Owns the declared daemon and its serial trial preparation through permanent cleanup.
 * @example
 * ```ts
 * const session = new StudyDaemonSession(options)
 * try { await session.start() } finally { await session.stop() }
 * ```
 */
export class StudyDaemonSession implements StudyDaemonSessionInterface {
	readonly #options: StudyDaemonSessionOptions
	#daemon: OllamaDaemonInterface | undefined
	#shutdown: Promise<void> | undefined
	readonly #trials = new Set<StudyDaemonTrial>()
	readonly #unloads = new Set<symbol>()

	/** Captures resolved declarations without loading the daemon runtime.
	 * @param options - The execution profile, scenarios, workspace, and cancellation.
	 */
	constructor(options: StudyDaemonSessionOptions) {
		const provider = options.profile.provider
		const daemon = provider?.daemon
		if (provider === undefined || daemon === undefined)
			throw new StudyError('CONFIG', 'Execution has no declared daemon')
		this.#options = {
			...options,
			profile: structuredClone(options.profile),
			scenarios: structuredClone(options.scenarios),
		}
	}

	/** Starts the daemon and returns its verified execution provenance.
	 * @remarks The executable's SHA-256 is read here, at each start, and recorded in the returned identity; nothing compares it with an earlier reading.
	 * @returns The executable and its digest, endpoint, owned pid, reported version, and model receipt.
	 */
	async start(): Promise<OllamaDaemonIdentity> {
		this.#options.signal.throwIfAborted()
		const provider = this.#options.profile.provider
		const daemon = provider?.daemon
		if (provider === undefined || daemon === undefined)
			throw new StudyError('CONFIG', 'Execution has no declared daemon')
		const [{ createOllamaDaemon }, executable] = await Promise.all([
			import('@orkestrel/ollama/server'),
			readFile(daemon.executable),
		])
		this.#options.signal.throwIfAborted()
		if (this.#shutdown !== undefined) throw new StudyError('FAULT', 'Daemon session has stopped')
		this.#daemon ??= createOllamaDaemon({
			executable: { path: daemon.executable, digest: hashStudyBytes(executable) },
			url: provider.url,
			models: daemon.models,
			workspace: this.#options.workspace,
			...(daemon.environment === undefined ? {} : { environment: daemon.environment }),
			signal: this.#options.signal,
			readiness: this.#options.profile.bounds.request.duration,
			metadata: {
				timeout: this.#options.profile.bounds.request.duration,
				bytes: this.#options.profile.bounds.request.bytes,
			},
			fetch: (input, init) => this.#send(input, init),
		})
		return this.#daemon.start()
	}

	/** Unloads the declared population before opening one trial worker.
	 * @param trial - The scheduled trial.
	 * @param signal - The trial's cancellation.
	 * @param destination - The optional reserved recording destination.
	 * @returns The unchanged destination with its verified maintenance prefix when recording.
	 */
	async prepare(
		trial: StudyTrial,
		signal: AbortSignal,
		destination?: StudyExchangeDestination,
	): Promise<StudyExchangeDestination | undefined> {
		signal.throwIfAborted()
		const daemon = this.#daemon
		if (daemon === undefined) throw new StudyError('FAULT', 'Daemon startup is required')
		if (this.#trials.size !== 0 || this.#unloads.size !== 0)
			throw new StudyError('FAULT', 'Daemon preparations cannot overlap')
		if (destination === undefined) {
			if (this.#options.profile.record !== undefined)
				throw new StudyError('CUSTODY', 'Daemon maintenance requires its reserved sidecar')
			const unload = Symbol('unload')
			this.#unloads.add(unload)
			try {
				await daemon.unload()
			} finally {
				this.#unloads.delete(unload)
			}
			return undefined
		}
		const declaration = destination.declaration
		const models = this.#options.profile.provider?.daemon?.models
		const first = this.#options.scenarios.find((scenario) => scenario.id === trial.scenario)
			?.goals[0]
		validateStudyCaptureDeclaration(
			declaration,
			this.#options.profile,
			trial,
			this.#options.scenarios.find((scenario) => scenario.id === trial.scenario),
		)
		if (
			models === undefined ||
			first?.id !== declaration.goals[0] ||
			canonicalStringify(models) !== canonicalStringify(declaration.maintenance)
		)
			throw new StudyError('CONFIG', 'Maintenance must join the first declared goal')
		const preparation = new StudyDaemonTrial({
			destination,
			signal,
		})
		this.#trials.add(preparation)
		try {
			return await preparation.execute(daemon)
		} finally {
			this.#trials.delete(preparation)
		}
	}

	/** Stops and joins the owned tree and refuses an unconfirmed cleanup.
	 * @remarks Repeated calls share one outcome. An executable that changed or became unreadable while the daemon ran refuses nothing.
	 * @returns Completion after daemon and emitter teardown.
	 */
	stop(): Promise<void> {
		this.#shutdown ??= this.#finish()
		return this.#shutdown
	}

	async #finish(): Promise<void> {
		const daemon = this.#daemon
		if (daemon === undefined) return
		const { isOllamaError } = await import('@orkestrel/ollama/server')
		const faults: unknown[] = []
		daemon.emitter.on('error', (error) => {
			faults.push(error)
		})
		const confirmed = await daemon.stop().finally(() => daemon.destroy())
		// Ollama reports its stop-time executable re-hash as `digest` and an unconfirmed tree stop as `cleanup`; only the second refuses.
		if (
			!confirmed &&
			!(
				faults.length > 0 &&
				faults.every((fault) => isOllamaError(fault) && fault.code === 'digest')
			)
		)
			throw new StudyError('FAULT', 'Daemon cleanup was not confirmed')
	}

	#send(input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit): Promise<Response> {
		for (const trial of this.#trials) return trial.fetch(input, init)
		return globalThis.fetch(input, init)
	}
}
