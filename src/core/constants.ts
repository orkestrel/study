import type { StudyCause, StudyLayer, StudyRole, StudyVerdict, StudyWager } from './types.js'

/**
 * Keys the own self-identity every study error stamps on itself.
 * @remarks
 * The global symbol registry lets every package, ESM, CommonJS and captured copy read the same
 * key. The registry makes the key discoverable; it recognizes the contract without proving
 * its origin.
 */
export const STUDY_ERROR_BRAND = Symbol.for('@orkestrel/study.StudyError')

/** Caps a declared trial population before schedule allocation. */
export const STUDY_TRIALS = 4096

/** Caps a declared scenario horizon before execution. */
export const STUDY_GOALS = 4096

/** Restricts identifiers to portable path-safe names. */
export const STUDY_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Lists every measured request role in report order. */
export const STUDY_ROLES: readonly StudyRole[] = Object.freeze([
	'agent',
	'judge',
	'triage',
	'metadata',
	'maintenance',
	'tool',
])

/** Lists every verdict a judgment holds. */
export const STUDY_VERDICTS: readonly StudyVerdict[] = Object.freeze([
	'achieved',
	'unsuccessful',
	'unknown',
])

/** Lists every ceiling a run can stop at in report order. */
export const STUDY_LAYERS: readonly StudyLayer[] = Object.freeze([
	'scope',
	'window',
	'custody',
	'meter',
	'budget',
	'model',
])

/** Lists every operational ending in report order. */
export const STUDY_CAUSES: readonly StudyCause[] = Object.freeze([
	'capacity',
	'infrastructure',
	'deadline',
	'interrupted',
	'content',
])

/** Sets the default anytime Type-I error bound for sequential betting early stop (`wealth >= 1 / alpha`). */
export const STUDY_WAGER_ALPHA = 0.05

/** Sets the default null rate in `(0, 1)` used when an e-process wager omits `rate`. */
export const STUDY_WAGER_RATE = 0.5

/** Bounds allowable drift between log wealth and accumulated log evidence in a study wager state. */
export const STUDY_WAGER_TOLERANCE = 0.000001

/** Holds the start state of a sequential betting e-process with zero observations and unit wealth. */
export const STUDY_WAGER_START: StudyWager = Object.freeze({
	observations: 0,
	events: 0,
	wealth: 1,
	evidence: 0,
	stopped: false,
})
