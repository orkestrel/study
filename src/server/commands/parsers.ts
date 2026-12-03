import type { StudyCommandRequest, StudyProgressFormat } from './types.js'
import { StudyError, isStudyDigest, isStudyName } from '@src/core'
import { isNumber, isRecord, parseJSON } from '@orkestrel/contract'
import { isAbsolute, resolve } from 'node:path'
import { isStudyCustodyName } from '../stores/validators.js'
import { STUDY_OLLAMA_KEYED_ROLES } from '../ollama/constants.js'
import { isStudyKeyedSelection } from '../processes/validators.js'
import { STUDY_COMMAND_HELP } from './constants.js'
import { normalizeStudyPath, resolveStudyPath } from './helpers.js'

/** Parses public command tokens with operation-specific grammar diagnostics.
 * @remarks
 * Each path flag, the seed's result, and a result target take the form `normalizeStudyPath` returns before any check reads them.
 * @param arguments_ - Exact command tokens, after the CLI help boundary.
 * @returns The independent operation request.
 * @throws StudyError when a token, required flag, or portable path is invalid.
 * @example Parse a study command
 * ```ts
 * import { parseStudyArguments } from '@orkestrel/study/server'
 *
 * parseStudyArguments(['check', 'files', '--profile', 'local'])
 * ```
 */
export function parseStudyArguments(arguments_: readonly string[]): StudyCommandRequest {
	const command = arguments_[0]
	const target = arguments_[1]
	const usage =
		STUDY_COMMAND_HELP.split('\n').find((line) => line.startsWith('study ' + command + ' ')) ??
		'Expected study check, freeze, execute, grade, label, report, progress, or history; use study --help.'
	if (
		!['check', 'freeze', 'execute', 'grade', 'label', 'report', 'progress', 'history'].includes(
			command ?? '',
		)
	)
		throw new StudyError(
			'CONFIG',
			'Unknown or missing command ' + JSON.stringify(command ?? '<command>') + '. ' + usage,
		)
	if (target === undefined || target === '' || target.startsWith('-'))
		throw new StudyError(
			'CONFIG',
			'Missing <' +
				(command === 'check' || command === 'execute' || command === 'freeze'
					? 'study'
					: command === 'history'
						? 'directory'
						: 'result') +
				'> before ' +
				JSON.stringify(target ?? '<end>') +
				'. ' +
				usage,
		)
	const allowed =
		command === 'check'
			? ['--profile', '--closure', '--extend', '--trial', '--goals', '--seed']
			: command === 'execute'
				? [
						'--profile',
						'--out',
						'--expected',
						'--closure',
						'--trace',
						'--budget',
						'--resume',
						'--replay',
						'--prefix',
						'--roles',
						'--offline',
						'--extend',
						'--trial',
						'--goals',
						'--seed',
					]
				: command === 'freeze'
					? ['--profile', '--to']
					: command === 'grade'
						? ['--rubric']
						: command === 'label'
							? ['--assessment', '--labels']
							: command === 'progress'
								? ['--from', '--follow', '--format']
								: command === 'history'
									? []
									: ['--assessment']
	const tokens = arguments_.slice(2)
	const rawFlags = parseStudyFlags(tokens, 0, command ?? '', allowed, usage, new Map())
	const flags = new Map(
		[...rawFlags.entries()].map(([flag, value]) => [
			flag,
			[
				'--to',
				'--out',
				'--closure',
				'--trace',
				'--extend',
				'--replay',
				'--resume',
				'--rubric',
				'--labels',
			].includes(flag)
				? normalizeStudyPath(value)
				: value,
		]),
	)
	if (command === 'check' || command === 'execute' || command === 'freeze') {
		if (!isStudyCustodyName(target))
			throw new StudyError(
				'CONFIG',
				'Invalid study token ' + JSON.stringify(target) + '; use a portable study name. ' + usage,
			)
		const profile = flags.get('--profile') ?? 'local'
		const out = flags.get('--out')
		const trace = flags.get('--trace')
		const expected = flags.get('--expected')
		if (!isStudyCustodyName(profile))
			throw new StudyError(
				'CONFIG',
				'--profile ' + JSON.stringify(profile) + ' must be a portable name. ' + usage,
			)
		if (command === 'freeze') {
			if (!flags.has('--profile')) throw new StudyError('CONFIG', 'Missing --profile. ' + usage)
			const destination = flags.get('--to')
			if (destination === undefined) throw new StudyError('CONFIG', 'Missing --to. ' + usage)
			if (!isAbsolute(destination)) resolveStudyPath(resolve('.'), destination)
			return { command, target, profile, destination }
		}
		if (out !== undefined && !isAbsolute(out)) {
			try {
				resolveStudyPath(resolve('.'), out)
			} catch {
				throw new StudyError(
					'CONFIG',
					'--out ' +
						JSON.stringify(out) +
						' must be a portable contained path and cannot escape the consumer root. ' +
						usage,
				)
			}
		}
		if (trace !== undefined && !isAbsolute(trace)) {
			try {
				resolveStudyPath(resolve('.'), trace)
			} catch {
				throw new StudyError(
					'CONFIG',
					'--trace ' +
						JSON.stringify(trace) +
						' must be a portable contained path and cannot escape the consumer root. ' +
						usage,
				)
			}
		}
		if (expected !== undefined && !isStudyDigest(expected))
			throw new StudyError(
				'CONFIG',
				'--expected ' + JSON.stringify(expected) + ' must be a SHA-256 fingerprint. ' + usage,
			)
		const closure = flags.get('--closure')
		if (closure !== undefined && !isAbsolute(closure)) resolveStudyPath(resolve('.'), closure)
		const result = flags.get('--replay')
		const extend = flags.get('--extend')
		const resume = flags.get('--resume')
		const rawBudget = flags.get('--budget')
		if (extend !== undefined && result !== undefined)
			throw new StudyError('CONFIG', '--extend and --replay are mutually exclusive. ' + usage)
		if (resume !== undefined && out !== undefined)
			throw new StudyError('CONFIG', '--resume and --out are mutually exclusive. ' + usage)
		if (resume !== undefined && extend !== undefined)
			throw new StudyError('CONFIG', '--resume and --extend are mutually exclusive. ' + usage)
		if (extend !== undefined && !isAbsolute(extend)) resolveStudyPath(resolve('.'), extend)
		if (resume !== undefined && !isAbsolute(resume)) {
			try {
				resolveStudyPath(resolve('.'), resume)
			} catch {
				throw new StudyError(
					'CONFIG',
					'--resume ' +
						JSON.stringify(resume) +
						' must be a portable contained path inside the consumer root. ' +
						usage,
				)
			}
		}
		const budget = rawBudget === undefined ? undefined : Number(rawBudget)
		if (
			rawBudget !== undefined &&
			(!/^[1-9]\d*$/.test(rawBudget) || budget === undefined || !Number.isSafeInteger(budget))
		)
			throw new StudyError(
				'CONFIG',
				'--budget ' +
					JSON.stringify(rawBudget) +
					' must be a positive safe integer millisecond allowance. ' +
					usage,
			)
		const prefix = flags.get('--prefix')
		const roles = flags.get('--roles')
		const offline = flags.get('--offline')
		if (
			result === undefined &&
			(prefix !== undefined || roles !== undefined || offline !== undefined)
		)
			throw new StudyError('CONFIG', '--prefix, --roles, and --offline require --replay. ' + usage)
		if (prefix !== undefined && roles !== undefined)
			throw new StudyError('CONFIG', '--prefix and --roles are mutually exclusive. ' + usage)
		const keyed =
			result === undefined || roles === undefined
				? undefined
				: { result, roles: parseJSON(roles), offline: offline === 'true' }
		if (
			keyed !== undefined &&
			(!isStudyKeyedSelection(keyed) || (offline !== 'true' && offline !== 'false'))
		)
			throw new StudyError(
				'CONFIG',
				'--replay with --roles requires a JSON list of distinct roles among ' +
					STUDY_OLLAMA_KEYED_ROLES.join(', ') +
					' and --offline true or false; metadata needs --offline true, because served inventory verifies the recording, not the daemon. ' +
					usage,
			)
		const replay = result === undefined || keyed !== undefined ? undefined : parseJSON(prefix ?? '')
		if (
			result !== undefined &&
			keyed === undefined &&
			(!isRecord(replay) ||
				Object.keys(replay).length === 0 ||
				!Object.entries(replay).every(
					([trial, count]) =>
						isStudyCustodyName(trial) &&
						isNumber(count) &&
						Number.isSafeInteger(count) &&
						count > 0,
				) ||
				(offline !== 'true' && offline !== 'false'))
		)
			throw new StudyError(
				'CONFIG',
				'--replay requires --prefix trial counts or --roles, and --offline true or false. ' + usage,
			)
		const selected = flags.get('--trial')
		const goals = flags.get('--goals')
		const seed = flags.get('--seed')
		if (
			extend !== undefined &&
			(selected !== undefined || goals !== undefined || seed !== undefined)
		)
			throw new StudyError(
				'CONFIG',
				'--trial, --goals, and --seed cannot join --extend; continue a segment with --seed. ' +
					usage,
			)
		if (selected !== undefined && !isStudyCustodyName(selected))
			throw new StudyError(
				'CONFIG',
				'--trial ' +
					JSON.stringify(selected) +
					' must be a scheduled trial id such as r1-s1-a2. ' +
					usage,
			)
		const [first, last, ...extra] = goals?.split('..') ?? []
		if (goals !== undefined && (extra.length > 0 || !isStudyName(first) || !isStudyName(last)))
			throw new StudyError(
				'CONFIG',
				'--goals ' + JSON.stringify(goals) + ' must name two goal ids as <first>..<last>. ' + usage,
			)
		const parts = seed?.split(':') ?? []
		const source = normalizeStudyPath(parts.slice(0, -2).join(':'))
		const [origin, goal] = parts.slice(-2)
		if (seed !== undefined && (source === '' || !isStudyCustodyName(origin) || !isStudyName(goal)))
			throw new StudyError(
				'CONFIG',
				'--seed ' + JSON.stringify(seed) + ' must name <result>:<trial>:<goal>. ' + usage,
			)
		if (seed !== undefined && !isAbsolute(source)) {
			try {
				resolveStudyPath(resolve('.'), source)
			} catch {
				throw new StudyError(
					'CONFIG',
					'--seed result ' +
						JSON.stringify(source) +
						' must be a portable contained path and cannot escape the consumer root. ' +
						usage,
				)
			}
		}
		return {
			command,
			target,
			profile,
			out,
			expected,
			...(closure === undefined ? {} : { closure }),
			...(trace === undefined ? {} : { trace }),
			...(budget === undefined ? {} : { budget }),
			...(resume === undefined ? {} : { resume }),
			...(extend === undefined ? {} : { extend }),
			...(selected === undefined ? {} : { trial: selected }),
			...(isStudyName(first) && isStudyName(last) ? { goals: { first, last } } : {}),
			...(seed === undefined || !isStudyName(origin) || !isStudyName(goal)
				? {}
				: { seed: { result: source, trial: origin, goal } }),
			...(keyed === undefined || !isStudyKeyedSelection(keyed) ? {} : { keyed }),
			...(result === undefined || !isRecord(replay)
				? {}
				: {
						replay: {
							result,
							prefix: Object.fromEntries(
								Object.entries(replay).map(([trial, count]) => [trial, Number(count)]),
							),
							offline: offline === 'true',
						},
					}),
		}
	}
	const location = normalizeStudyPath(target)
	if (command === 'progress') {
		const follow = flags.get('--follow') === 'true'
		const rawFormat = flags.get('--format')
		if (
			rawFormat !== undefined &&
			rawFormat !== 'json' &&
			rawFormat !== 'ndjson' &&
			rawFormat !== 'text'
		)
			throw new StudyError(
				'CONFIG',
				'--format ' + JSON.stringify(rawFormat) + ' must be json, ndjson, or text. ' + usage,
			)
		const format: StudyProgressFormat = rawFormat ?? (follow ? 'ndjson' : 'json')
		if (follow && format === 'json')
			throw new StudyError('CONFIG', '--follow requires --format ndjson or text. ' + usage)
		return { command, target: location, from: flags.get('--from'), follow, format }
	}
	if (command === 'history') return { command, target: location }
	if (command === 'grade') {
		const rubric = flags.get('--rubric')
		if (rubric === undefined) throw new StudyError('CONFIG', 'Missing --rubric. ' + usage)
		return { command, target: location, rubric }
	}
	const assessment = flags.get('--assessment')
	if (!isStudyDigest(assessment))
		throw new StudyError(
			'CONFIG',
			'--assessment ' +
				JSON.stringify(assessment ?? '<missing>') +
				' must be an exact SHA-256 grading identity. ' +
				usage,
		)
	if (command === 'label') {
		const labels = flags.get('--labels')
		if (labels === undefined) throw new StudyError('CONFIG', 'Missing --labels. ' + usage)
		return { command, target: location, assessment, labels }
	}
	return { command: 'report', target: location, assessment }
}

/**
 * Parses CLI flag tokens sequentially while honoring value-less switches such as `--follow`.
 * @param tokens - Remaining CLI tokens after command and target
 * @param index - Current token index
 * @param command - Active command name for error messages
 * @param allowed - Allowed flag names for the active command
 * @param usage - Usage line appended to diagnostics
 * @param seen - Accumulated parsed flag values
 * @returns Map of parsed flag names to their raw string values
 * @throws StudyError - Thrown with code `CONFIG` on unknown, duplicate, or missing-value flags
 * @example Parse progress flags
 * ```ts
 * parseStudyFlags(['--follow', '--format', 'text'], 0, 'progress', ['--follow', '--format'], 'usage', new Map())
 * ```
 */
export function parseStudyFlags(
	tokens: readonly string[],
	index: number,
	command: string,
	allowed: readonly string[],
	usage: string,
	seen: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
	if (index >= tokens.length) return seen
	const flag = tokens[index]
	if (flag === undefined || !allowed.includes(flag))
		throw new StudyError(
			'CONFIG',
			JSON.stringify(flag ?? '<end>') +
				' is not a ' +
				command +
				' flag; ' +
				(allowed.length === 0 ? command + ' takes no flags' : 'accepts ' + allowed.join(', ')) +
				'. ' +
				usage,
		)
	if (seen.has(flag)) throw new StudyError('CONFIG', flag + ' is duplicate. ' + usage)
	if (flag === '--follow')
		return parseStudyFlags(
			tokens,
			index + 1,
			command,
			allowed,
			usage,
			new Map([...seen, [flag, 'true']]),
		)
	const value = tokens[index + 1]
	if (value === undefined || value === '' || value.startsWith('-'))
		throw new StudyError(
			'CONFIG',
			flag + ' requires a value before ' + JSON.stringify(value ?? '<end>') + '. ' + usage,
		)
	return parseStudyFlags(
		tokens,
		index + 2,
		command,
		allowed,
		usage,
		new Map([...seen, [flag, value]]),
	)
}
