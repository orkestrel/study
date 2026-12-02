/** Names the package that holds the Study runtime, which a bundle identity leaves out. */
export const STUDY_PACKAGE = '@orkestrel/study'

/** Limits each serialized IPC envelope, including its JSON framing. */
export const STUDY_FRAME_BYTES = 16 * 1024 * 1024

/** Limits outstanding bidirectional protocol work per process. */
export const STUDY_PENDING_LIMIT = 64

/** Limits combined worker stdout and stderr before termination. */
export const STUDY_LOG_BYTES = 64 * 1024

/** Bounds each lightweight IPC progress notification, including JSON framing. */
export const STUDY_PROGRESS_BYTES = 4096

/** Bounds how long inherited output handles stay open after the later of native exit and the drain's start, in milliseconds. */
export const STUDY_DRAIN_DURATION = 1000

/** Attributes an expired process handshake or cleanup deadline. */
export const STUDY_PROCESS_LABEL = 'Process lifecycle'

/** Names the worker operation routed by the built application entry. */
export const STUDY_WORKER_OPERATION = 'worker'

/** Names the private bounded validation and grading route. */
export const STUDY_TASK_OPERATION = 'task'

/** Names the command route beneath the native supervisor. */
export const STUDY_COMMAND_OPERATION = 'command'

/** Caps pure domain work independently of its event loop. */
export const STUDY_TASK_DURATION = 60000
