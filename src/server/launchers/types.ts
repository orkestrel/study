import type { StudyAllowance, StudyProviderDigest } from '@src/core'
import type { StreamTargetInterface } from '@orkestrel/console/server'
import type { StudyExecutionSelector } from '../commands/types.js'
import type { StudyResultView } from '../stores/types.js'

/** Retains the bounded command exit and the text each captured stream carried. */
export interface StudyLaunchResult {
	readonly code: number
	readonly stdout: string
	readonly stderr: string
}

/**
 * Holds the validated bounds a check reply carries and its execution fingerprint when valid.
 * @example
 * ```ts
 * import type { StudyCheckReply } from '@orkestrel/study/server'
 *
 * declare const reply: StudyCheckReply
 * const allowance = reply.bounds.series.duration
 * const pinned = reply.fingerprint
 * ```
 */
export interface StudyCheckReply {
	readonly bounds: StudyAllowance
	readonly fingerprint: string | undefined
}

/**
 * Retains an install command's exit, the text each captured stream carried, and its elapsed milliseconds.
 * @example
 * ```ts
 * import type { StudyInstallResult } from '@orkestrel/study/server'
 *
 * declare const result: StudyInstallResult
 * const expired = result.code === 124
 * const elapsed = result.duration
 * ```
 */
export interface StudyInstallResult extends StudyLaunchResult {
	readonly duration: number
}

/**
 * Selects the consumer root, the absent install directory, the studies and profiles to copy, and an optional provider to rebind.
 * @remarks
 * The `profiles` option defaults to `['local']`. The `provider` option rebinds each listed profile's
 * copy to its URL and digests and drops that profile's daemon.
 * @example
 * ```ts
 * import type { StudyInstallOptions } from '@orkestrel/study/server'
 *
 * declare const root: string
 * declare const directory: string
 * const options: StudyInstallOptions = { root, directory, studies: ['assessment'] }
 * ```
 */
export interface StudyInstallOptions {
	readonly root: string
	readonly directory: string
	readonly studies: readonly string[]
	readonly profiles?: readonly string[]
	readonly provider?: StudyInstallProvider
}

/** Holds the provider URL and model pins an install rebinds each listed profile's copy to. */
export interface StudyInstallProvider {
	readonly url: string
	readonly digest: StudyProviderDigest
}

/**
 * Selects, per stream, whether a launched child's output goes to this process, a stream target, or into the result.
 * @remarks
 * `stdout` set to `true` forwards to `process.stdout`, and `false` captures into the result.
 * `stderr` set to `true` forwards to `process.stderr`, a `StreamTargetInterface` forwards live
 * chunks to that target, and `false` captures only into the bounded tail of the result.
 */
export interface StudyLaunchForward {
	readonly stdout: boolean
	readonly stderr: boolean | StreamTargetInterface
}

/**
 * Selects the study and profile to rehearse, an absent working directory, and an optional trial, goal range, or seed.
 * @example
 * ```ts
 * import type { StudyRehearsalOptions } from '@orkestrel/study/server'
 *
 * declare const directory: string
 * const options: StudyRehearsalOptions = {
 * 	study: 'assessment',
 * 	profile: 'local',
 * 	directory,
 * 	selection: { trial: 'r1-s1-a1' },
 * }
 * ```
 */
export interface StudyRehearsalOptions {
	readonly study: string
	readonly profile: string
	readonly directory: string
	readonly selection?: StudyExecutionSelector
}

/**
 * Holds the frozen closure and each rehearsal step's outcome; a step after a failed one stays undefined.
 * @example
 * ```ts
 * import type { StudyRehearsal } from '@orkestrel/study/server'
 *
 * declare const rehearsal: StudyRehearsal
 * const sealed = rehearsal.result?.status === 'sealed'
 * const report = rehearsal.report?.stdout
 * ```
 */
export interface StudyRehearsal {
	readonly closure: StudyInstallInterface | undefined
	readonly freeze: StudyInstallResult
	readonly check: StudyInstallResult | undefined
	readonly execute: StudyInstallResult | undefined
	readonly result: StudyResultView | undefined
	readonly grade: StudyInstallResult | undefined
	readonly report: StudyInstallResult | undefined
}

/** Dispatches private child routes before the public native supervisor. */
export interface StudyCLIInterface {
	/** Executes one route with truthful public exit semantics.
	 * @param input - Native command arguments.
	 * @returns The command, deadline, interruption, or invalid-input exit code.
	 */
	execute(input: readonly string[]): Promise<number>
}

/** Supervises finite command trees and binds offline check to execution. */
export interface StudyLauncherInterface {
	/** Checks and supervises the requested command under its finite native allowance.
	 * @param input - Public command tokens.
	 * @returns The exact operational or supervisor exit code.
	 */
	execute(input: readonly string[]): Promise<number>
}

/** Runs an installed Study executable through its public command line, in its root and under a deadline. */
export interface StudyInstallInterface {
	/** Reports the install root each command runs in. */
	readonly root: string
	/** Reports the Study executable each command runs. */
	readonly entry: string
	/** Runs the executable with only the given arguments and captures both streams under a deadline.
	 * @param input - The command tokens after the entry.
	 * @param duration - The deadline in milliseconds. Default: `STUDY_LAUNCH_DURATION + STUDY_LAUNCH_CLEANUP`.
	 * @returns The exit code, 124 after the deadline, each captured stream, and the elapsed milliseconds.
	 */
	execute(input: readonly string[], duration?: number): Promise<StudyInstallResult>
	/** Freezes a study, then checks, executes, reads, grades, and reports it through the frozen closure, skipping every step after a failed one.
	 * @param options - The study, profile, absent working directory, and optional selection.
	 * @returns The frozen closure and each step's outcome; a skipped step reads undefined.
	 */
	rehearse(options: StudyRehearsalOptions): Promise<StudyRehearsal>
}

/**
 * Supplies one launched child's deadline, output route, and the launcher's interruption.
 * @remarks
 * `duration` is the deadline in milliseconds. `forward` routes each stream to this process, a
 * target, or the result. `signal` is the launcher's interruption; an abort terminates the child and
 * reports 130.
 */
export interface StudyLaunchChildOptions {
	readonly duration: number
	readonly forward: StudyLaunchForward
	readonly signal: AbortSignal
}

/** Supervises one launched command child until it closes under its stdout allowance and deadline. */
export interface StudyLaunchChildInterface {
	/** Waits for the child to close and reports its exit code and the text each captured stream carried.
	 * @returns The child's code, 130 after interruption or 124 after the deadline, with each captured stream.
	 */
	execute(): Promise<StudyLaunchResult>
}
