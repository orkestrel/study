/** Caps declared execution duration at the native supervisor's host ceiling. */
export const STUDY_COMMAND_DURATION = 86400000

/** Names the trusted command's independent offline predicate. */
export const STUDY_COMMAND_GRADER = 'adapter'

/** Names the evidence event whose row a seeded execution hands its trial at open. */
export const STUDY_CHECKPOINT_EVENT = 'checkpoint'

/** Sets the live stderr progress heartbeat interval in milliseconds. */
export const STUDY_HEARTBEAT_DURATION = 30000

/** Sets the bounded fallback scan interval for `study progress --follow` in milliseconds. */
export const STUDY_FOLLOW_INTERVAL = 250

/** Lists the supported output formats for `study progress`. */
export const STUDY_PROGRESS_FORMATS = Object.freeze(['json', 'ndjson', 'text'] as const)

/** Names the Ollama `options` members a report reads as a model's placement; `num_gpu` mirrors Ollama's count of layers it offloads to a GPU, so 0 runs the model on the CPU. */
export const STUDY_PLACEMENT_OPTIONS: readonly string[] = Object.freeze(['num_gpu'])

/** Defines the complete public CLI reference shared by help and grammar diagnostics. */
export const STUDY_COMMAND_HELP = `study check <study> [--profile <name>] [--closure <directory>] [--extend <result>] [--trial <name>] [--goals <first>..<last>] [--seed <result>:<trial>:<goal>]
study freeze <study> --profile <name> --to <directory>
study execute <study> [--profile <name>] [--out <path>] [--expected <sha256>] [--closure <directory>] [--trace <path>] [--budget <ms>] [--resume <result>] [--extend <result> | --replay <result> --prefix <JSON trial counts> --offline <true|false> | --replay <result> --roles <JSON roles> --offline <true|false>] [--trial <name>] [--goals <first>..<last>] [--seed <result>:<trial>:<goal>]
study grade <result> --rubric <path>
study label <result> --assessment <sha256> --labels <path>
study report <result> --assessment <sha256>
study progress <result> [--from <goal>] [--follow] [--format <json|ndjson|text>]
study history <directory>
study --help
study --version

Profiles default to local; freeze requires --profile. Flags except --follow require values and may appear only once.
Results default to tmp/studies/<result>; scratch also uses tmp/studies.
A result is its id under tmp/studies, a root-relative path, or an absolute path; so is a history directory.
Relative paths, including --out and --trace, must stay inside the consumer working directory.
Output directories must be new; existing results are never overwritten.
--trace writes live execution milestones as NDJSON outside the result directory.
--expected pins the fingerprint returned by check. --assessment selects an exact assessment.
--rubric selects independent criteria. --labels imports caller-supplied semantic labels.
--closure selects retained artifacts. Replay requires explicit prefix counts or roles, and offline behavior.
--roles serves a listed role's request whose path, method, and body bytes equal a recorded attempt's.
--extend continues a sealed open recording with further goals; the profile can omit a daemon.
--budget pauses execution cleanly between trials after elapsed time reaches the millisecond allowance.
--resume continues an unsealed execution directory without re-running completed trials.
progress --follow streams live trial, goal, and evidence advances in ndjson or text until seal.json arrives.
history groups the sealed results under a directory by fingerprint, with costs, spread, and an estimate.
check carries --extend into next and binds the ancestor seal into its fingerprint.
check binds --trial, --goals, and --seed into its fingerprint and carries them into next.
Success writes one JSON document on stdout; execute writes live progress to stderr. next contains suggested argv, never executed automatically.
check, freeze, grade, label, report, non-follow progress, and history have a fixed allowance of 60 seconds.
execute checks first, then uses the declared series duration plus 15 seconds for cleanup.
Exit codes: 0 success, 64 invalid input, 124 deadline, 130 interruption, 1 operational failure.
`
