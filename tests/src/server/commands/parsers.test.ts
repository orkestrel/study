import { captureError } from '@orkestrel/test'
import { resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	STUDY_COMMAND_INVALID_ARGUMENTS,
	STUDY_HISTORY_REFUSALS,
	STUDY_PROGRESS_REFUSALS,
} from '../../../setupStudy.js'
import { STUDY_SELECTION_ARGUMENTS, STUDY_SELECTION_REFUSALS } from '../../../setupServer.js'
import { parseStudyArguments } from '../../../../src/server/commands/parsers.js'

describe('study command arguments', () => {
	it('admits extend for check and execution and refuses replay or manual prefix combinations', () => {
		expect(parseStudyArguments(['check', 'files', '--extend', 'baseline'])).toMatchObject({
			command: 'check',
			extend: 'baseline',
		})
		expect(parseStudyArguments(['execute', 'files', '--extend', 'baseline'])).toMatchObject({
			command: 'execute',
			extend: 'baseline',
		})
		expect(() =>
			parseStudyArguments([
				'execute',
				'files',
				'--extend',
				'baseline',
				'--replay',
				'baseline',
				'--prefix',
				'{"trial":7}',
				'--offline',
				'false',
			]),
		).toThrow(/mutually exclusive/)
		expect(() =>
			parseStudyArguments(['execute', 'files', '--extend', 'baseline', '--prefix', '{"trial":7}']),
		).toThrow(/require --replay/)
		expect(() => parseStudyArguments(['execute', 'files', '--extend'])).toThrow(
			/--extend requires a value/,
		)
		expect(() => parseStudyArguments(['execute', 'files', '--extend', '../outside'])).toThrow(
			/path/i,
		)
	})
	it('accepts contained relative output and gives actionable flag diagnostics', () => {
		expect(parseStudyArguments(['execute', 'files', '--out', 'tmp/studies/chosen'])).toMatchObject({
			out: 'tmp/studies/chosen',
		})
		expect(parseStudyArguments(['execute', 'files', '--trace', 'tmp/trace.ndjson'])).toMatchObject({
			trace: 'tmp/trace.ndjson',
		})
		expect(() => parseStudyArguments(['execute', 'files', '--trace', '../escape'])).toThrow(
			/--trace.*escape/,
		)
		expect(() => parseStudyArguments(['check', 'files', '--trace', 'tmp/trace.ndjson'])).toThrow(
			/--trace.*check/,
		)
		expect(() => parseStudyArguments(['execute', 'files', '--out', '../escape'])).toThrow(
			/--out.*escape/,
		)
		expect(() => parseStudyArguments(['execute', 'files', '--profile', '../bad'])).toThrow(
			/--profile.*bad/,
		)
		expect(() => parseStudyArguments(['check', 'files', '--out', 'chosen'])).toThrow(
			/--out.*check.*--profile/,
		)
		expect(() => parseStudyArguments(['grade', 'result'])).toThrow(/--rubric.*study grade/)
		expect(() => parseStudyArguments(['check', 'files', '--profile'])).toThrow(
			/--profile.*value.*study check/,
		)
		expect(() =>
			parseStudyArguments(['check', 'files', '--profile', 'local', '--profile', 'local']),
		).toThrow(/--profile.*duplicate.*study check/)
	})
	it.each(STUDY_COMMAND_INVALID_ARGUMENTS)(
		'refuses malformed command tokens %j',
		(...arguments_) => {
			expect(() => parseStudyArguments(arguments_)).toThrow(/\S/)
		},
	)

	it('refuses a sparse token array at its absent flag or value exactly as a dense one that ends early', () => {
		const flag = Object.assign(new Array<string>(4), { 0: 'check', 1: 'files' })
		const value = Object.assign(new Array<string>(4), { 0: 'check', 1: 'files', 2: '--profile' })
		const interior = Object.assign(new Array<string>(6), {
			0: 'check',
			1: 'files',
			2: '--profile',
			3: 'local',
			5: 'tail',
		})
		expect(1 in flag).toBe(true)
		expect(2 in flag).toBe(false)
		expect(() => parseStudyArguments(flag)).toThrow(/"<end>" is not a check flag.*study check/)
		expect(() => parseStudyArguments(value)).toThrow(
			/--profile requires a value before "<end>".*study check/,
		)
		expect(() => parseStudyArguments(interior)).toThrow(/"<end>" is not a check flag.*study check/)
		expect(() => parseStudyArguments(['check', 'files', '--unknown', 'x'])).toThrow(
			/"--unknown" is not a check flag.*study check/,
		)
	})

	it('parses independent operations and the supervisor fingerprint without duplicate flags', () => {
		expect(parseStudyArguments(['check', 'tools'])).toEqual({
			command: 'check',
			target: 'tools',
			profile: 'local',
			out: undefined,
			expected: undefined,
		})
		expect(parseStudyArguments(['execute', 'tools', '--expected', 'a'.repeat(64)])).toMatchObject({
			command: 'execute',
			expected: 'a'.repeat(64),
		})
		expect(parseStudyArguments(['grade', 'result', '--rubric', 'rubric.json'])).toEqual({
			command: 'grade',
			target: 'result',
			rubric: 'rubric.json',
		})
		expect(
			parseStudyArguments([
				'label',
				'result',
				'--assessment',
				'a'.repeat(64),
				'--labels',
				'labels.json',
			]),
		).toMatchObject({ command: 'label', labels: 'labels.json' })
		expect(parseStudyArguments(['report', 'result', '--assessment', 'a'.repeat(64)])).toMatchObject(
			{
				command: 'report',
				assessment: 'a'.repeat(64),
			},
		)
	})

	it('parses progress over a result with optional first goal, follow, and format', () => {
		expect(parseStudyArguments(['progress', 'result'])).toEqual({
			command: 'progress',
			target: 'result',
			from: undefined,
			follow: false,
			format: 'json',
		})
		expect(parseStudyArguments(['progress', 'tmp/studies/result', '--from', 'read'])).toEqual({
			command: 'progress',
			target: 'tmp/studies/result',
			from: 'read',
			follow: false,
			format: 'json',
		})
		expect(parseStudyArguments(['progress', 'result', '--follow'])).toEqual({
			command: 'progress',
			target: 'result',
			from: undefined,
			follow: true,
			format: 'ndjson',
		})
		expect(
			parseStudyArguments(['progress', 'result', '--follow', '--format', 'text', '--from', 'read']),
		).toEqual({
			command: 'progress',
			target: 'result',
			from: 'read',
			follow: true,
			format: 'text',
		})
		expect(() =>
			parseStudyArguments(['progress', 'result', '--follow', '--format', 'json']),
		).toThrow(/--follow requires --format ndjson or text/)
		expect(() => parseStudyArguments(['progress', 'result', '--format', 'xml'])).toThrow(
			/--format "xml" must be json, ndjson, or text/,
		)
		expect(() => parseStudyArguments(['progress', 'result', '--follow', '--follow'])).toThrow(
			/--follow is duplicate/,
		)
		expect(() => parseStudyArguments(['progress', 'result', '--follow', 'true'])).toThrow(
			/"true" is not a progress flag/,
		)
	})

	it.each(STUDY_PROGRESS_REFUSALS)(
		'refuses a progress $name as invalid input',
		async ({ tokens, message }) => {
			const refusal = Promise.resolve().then(() => parseStudyArguments(tokens))
			await expect(refusal).rejects.toMatchObject({
				code: 'CONFIG',
				message: expect.stringMatching(message),
			})
		},
	)

	it('parses history over a directory selector with no flags', () => {
		expect(parseStudyArguments(['history', 'runs'])).toEqual({ command: 'history', target: 'runs' })
		expect(parseStudyArguments(['history', 'tmp/studies/runs'])).toEqual({
			command: 'history',
			target: 'tmp/studies/runs',
		})
	})

	it.each(STUDY_HISTORY_REFUSALS)(
		'refuses a history $name as invalid input',
		async ({ tokens, message }) => {
			const refusal = Promise.resolve().then(() => parseStudyArguments(tokens))
			await expect(refusal).rejects.toMatchObject({
				code: 'CONFIG',
				message: expect.stringMatching(message),
			})
		},
	)
	it('parses freeze, closure and an explicit replay selection without defaulting its bounds', () => {
		expect(
			parseStudyArguments(['freeze', 'files', '--profile', 'local', '--to', 'closure']),
		).toMatchObject({ command: 'freeze', destination: 'closure' })
		expect(parseStudyArguments(['check', 'files', '--closure', 'closure'])).toMatchObject({
			command: 'check',
			closure: 'closure',
		})
		expect(
			parseStudyArguments([
				'execute',
				'files',
				'--replay',
				'retained',
				'--prefix',
				'{"trial":7}',
				'--offline',
				'true',
			]),
		).toMatchObject({ replay: { result: 'retained', prefix: { trial: 7 }, offline: true } })
		expect(() => parseStudyArguments(['execute', 'files', '--replay', 'retained'])).toThrow(
			/--replay/,
		)
		expect(() =>
			parseStudyArguments(['execute', 'files', '--prefix', '{}', '--offline', 'true']),
		).toThrow(/--replay/)
		expect(() =>
			parseStudyArguments([
				'execute',
				'files',
				'--replay',
				'retained',
				'--prefix',
				'{"trial":0}',
				'--offline',
				'true',
			]),
		).toThrow(/--prefix/)
		expect(() =>
			parseStudyArguments([
				'execute',
				'files',
				'--replay',
				'retained',
				'--prefix',
				'{"trial":7}',
				'--offline',
				'yes',
			]),
		).toThrow(/--offline/)
	})
})

describe('forward-slash path arguments', () => {
	it('gives every path flag and result target its canonical form before any check', () => {
		const result = resolve('tmp/studies/result')
		// On a host whose separator is a backslash this is the forward-slash spelling; elsewhere it equals the canonical path.
		const forward = result.split(sep).join('/')
		const assessment = 'a'.repeat(64)
		expect(
			parseStudyArguments(['freeze', 'files', '--profile', 'local', '--to', forward]),
		).toMatchObject({ destination: result })
		expect(
			parseStudyArguments([
				'execute',
				'files',
				'--out',
				forward,
				'--closure',
				forward,
				'--extend',
				forward,
			]),
		).toMatchObject({ out: result, closure: result, extend: result })
		expect(
			parseStudyArguments([
				'execute',
				'files',
				'--replay',
				forward,
				'--prefix',
				'{"trial":1}',
				'--offline',
				'true',
			]),
		).toMatchObject({ replay: { result } })
		expect(
			parseStudyArguments([
				'execute',
				'files',
				'--replay',
				forward,
				'--roles',
				'["judge"]',
				'--offline',
				'true',
			]),
		).toMatchObject({ keyed: { result } })
		expect(
			parseStudyArguments([
				'check',
				'files',
				'--trial',
				'r1-s1-a2',
				'--seed',
				`${forward}:r1-s1-a1:g2`,
			]),
		).toMatchObject({ seed: { result, trial: 'r1-s1-a1', goal: 'g2' } })
		expect(parseStudyArguments(['grade', forward, '--rubric', forward])).toEqual({
			command: 'grade',
			target: result,
			rubric: result,
		})
		expect(
			parseStudyArguments(['label', forward, '--assessment', assessment, '--labels', forward]),
		).toEqual({ command: 'label', target: result, assessment, labels: result })
		expect(parseStudyArguments(['report', forward, '--assessment', assessment])).toEqual({
			command: 'report',
			target: result,
			assessment,
		})
		expect(parseStudyArguments(['progress', forward])).toEqual({
			command: 'progress',
			target: result,
			from: undefined,
			follow: false,
			format: 'json',
		})
	})

	it('keeps a traversal and a UNC path as written and refuses a relative path that leaves the root', () => {
		const result = resolve('tmp/studies/result')
		const forward = result.split(sep).join('/')
		expect(
			parseStudyArguments([
				'freeze',
				'files',
				'--profile',
				'local',
				'--to',
				`${forward}/../closure`,
			]),
		).toMatchObject({ destination: [result, '..', 'closure'].join(sep) })
		expect(
			parseStudyArguments([
				'freeze',
				'files',
				'--profile',
				'local',
				'--to',
				'//server/share/closure',
			]),
		).toMatchObject({ destination: '//server/share/closure' })
		for (const tokens of [
			['execute', 'files', '--out', 'tmp/../../escape'],
			['check', 'files', '--closure', '../outside'],
			['freeze', 'files', '--profile', 'local', '--to', 'tmp/../../closure'],
		])
			expect(() => parseStudyArguments(tokens)).toThrow(expect.objectContaining({ code: 'CONFIG' }))
	})
})

describe('study selection arguments', () => {
	it('parses trial, goal range, and seed selectors for check and execute', () => {
		for (const { tokens, request } of STUDY_SELECTION_ARGUMENTS)
			expect(parseStudyArguments(tokens)).toMatchObject(request)
		const plain = parseStudyArguments(['execute', 'files'])
		expect(plain).not.toHaveProperty('trial')
		expect(plain).not.toHaveProperty('goals')
		expect(plain).not.toHaveProperty('seed')
		const trial = parseStudyArguments(['check', 'files', '--trial', 'r1-s1-a1'])
		expect(trial).not.toHaveProperty('goals')
		const source = resolve('tmp/studies/source')
		const seed = `${source}:r1-s1-a1:g2`
		const seeded = parseStudyArguments(['execute', 'files', '--trial', 'r1-s1-a2', '--seed', seed])
		expect(seeded).toMatchObject({ seed: { result: source, trial: 'r1-s1-a1', goal: 'g2' } })
	})
	it('refuses malformed selectors and any selector beside extend with the usage line', () => {
		for (const tokens of STUDY_SELECTION_REFUSALS) {
			const error = captureError(() => parseStudyArguments(tokens))
			expect(error).toMatchObject({
				code: 'CONFIG',
				message: expect.stringMatching(/study (check|execute) <study>/),
			})
			expect(error).not.toMatchObject({
				message: expect.stringMatching(/is not a (check|execute) flag/),
			})
		}
	})
})

describe('keyed replay arguments', () => {
	it('selects triage while retaining the keyed continuation refusal', () => {
		const selection = [
			'execute',
			'files',
			'--replay',
			'recorded',
			'--roles',
			'["triage"]',
			'--offline',
			'false',
		]
		expect(parseStudyArguments(selection)).toMatchObject({
			keyed: { roles: ['triage'], offline: false },
		})
		expect(() => parseStudyArguments([...selection, '--extend', 'recorded'])).toThrow(
			/mutually exclusive/,
		)
	})
	const base = ['execute', 'files', '--replay', 'recorded']

	it('parses a role list and offline behavior into a keyed selection', () => {
		expect(
			parseStudyArguments([...base, '--roles', '["judge","agent"]', '--offline', 'false']),
		).toMatchObject({ keyed: { result: 'recorded', roles: ['judge', 'agent'], offline: false } })
		const parsed = parseStudyArguments([...base, '--roles', '["judge"]', '--offline', 'true'])
		expect(parsed).toMatchObject({ keyed: { offline: true } })
		expect(parsed).not.toHaveProperty('replay')
	})

	it.each([
		[['--roles', '["judge"]', '--prefix', '{"t":1}', '--offline', 'true'], 'mutually exclusive'],
		[['--roles', '["judge"]', '--extend', 'recorded', '--offline', 'true'], 'mutually exclusive'],
		[['--roles', '[]', '--offline', 'true'], 'distinct roles'],
		[['--roles', '["judge","judge"]', '--offline', 'true'], 'distinct roles'],
		[['--roles', '["tool"]', '--offline', 'true'], 'distinct roles'],
		[['--roles', '["maintenance"]', '--offline', 'true'], 'distinct roles'],
		[['--roles', 'judge', '--offline', 'true'], 'distinct roles'],
		[['--roles', '["judge"]'], 'distinct roles'],
		[['--roles', '["judge"]', '--offline', 'maybe'], 'distinct roles'],
		[['--roles', '["metadata","judge"]', '--offline', 'false'], 'metadata needs --offline true'],
	])('refuses %j', (tokens, message) => {
		expect(() => parseStudyArguments([...base, ...tokens])).toThrow(
			expect.objectContaining({ code: 'CONFIG', message: expect.stringContaining(message) }),
		)
	})

	it('refuses --roles with no --replay', () => {
		expect(() =>
			parseStudyArguments(['execute', 'files', '--roles', '["judge"]', '--offline', 'true']),
		).toThrow(/require --replay/)
	})

	it('parses --budget and --resume for execute and enforces mutual exclusivity and bounds', () => {
		expect(parseStudyArguments(['execute', 'files', '--budget', '5000'])).toMatchObject({
			command: 'execute',
			budget: 5000,
		})
		expect(
			parseStudyArguments([
				'execute',
				'files',
				'--resume',
				'tmp/studies/partial',
				'--budget',
				'1500',
			]),
		).toMatchObject({
			command: 'execute',
			resume: 'tmp/studies/partial',
			budget: 1500,
		})
		expect(() =>
			parseStudyArguments([
				'execute',
				'files',
				'--out',
				'tmp/studies/one',
				'--resume',
				'tmp/studies/two',
			]),
		).toThrow(
			expect.objectContaining({
				code: 'CONFIG',
				message: expect.stringContaining('mutually exclusive'),
			}),
		)
		expect(() =>
			parseStudyArguments([
				'execute',
				'files',
				'--extend',
				'tmp/studies/one',
				'--resume',
				'tmp/studies/two',
			]),
		).toThrow(
			expect.objectContaining({
				code: 'CONFIG',
				message: expect.stringContaining('mutually exclusive'),
			}),
		)
		expect(() => parseStudyArguments(['execute', 'files', '--resume', '../outside'])).toThrow(
			expect.objectContaining({
				code: 'CONFIG',
				message: expect.stringContaining('inside the consumer root'),
			}),
		)
		expect(() => parseStudyArguments(['check', 'files', '--budget', '1000'])).toThrow(
			expect.objectContaining({ code: 'CONFIG' }),
		)
		expect(() => parseStudyArguments(['check', 'files', '--resume', 'partial'])).toThrow(
			expect.objectContaining({ code: 'CONFIG' }),
		)
		for (const bad of ['0', '-10', '1.5', '10ms', '9007199254740992']) {
			expect(() => parseStudyArguments(['execute', 'files', '--budget', bad])).toThrow(
				expect.objectContaining({ code: 'CONFIG', message: expect.stringContaining('--budget') }),
			)
		}
	})
})
