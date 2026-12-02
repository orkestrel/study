/** Bounds each supervised operation other than execution to 60 seconds. */
export const STUDY_LAUNCH_DURATION = 60000

/** Extends supervised execution beyond its declared series duration for cleanup. */
export const STUDY_LAUNCH_CLEANUP = 15000

/** Bounds supervised command standard output to 16 MiB before terminating the tree. */
export const STUDY_LAUNCH_BYTES = 16 * 1024 * 1024

/** Bounds retained command standard error tail to 64 KiB for exit diagnostics. */
export const STUDY_LAUNCH_TAIL = 64 * 1024

/**
 * Names the installed Study package's built executable as a path relative to an install root.
 * @example
 * ```ts
 * import { STUDY_INSTALL_ENTRY } from '@orkestrel/study/server'
 *
 * STUDY_INSTALL_ENTRY // 'node_modules/@orkestrel/study/dist/bin/main.js'
 * ```
 */
export const STUDY_INSTALL_ENTRY = 'node_modules/@orkestrel/study/dist/bin/main.js'
