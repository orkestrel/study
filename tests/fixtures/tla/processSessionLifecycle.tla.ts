// Model: StudyProcessSession startup mkdtemp, spawn readiness, and close race
// Traces: src/server/processes/StudyProcessSession.ts:84-195
// Traces: src/server/processes/StudyProcessSession.ts:238-241
// Traces: src/server/processes/StudyProcessSession.ts:314-376

interface ProcessSessionLifecycleState {
	startPhase: 'idle' | 'mkdtemp' | 'forked' | 'ready' | 'aborted' | 'failed'
	tempDir: boolean
	childAlive: boolean
	closePhase: 'open' | 'closing' | 'done'
}

const state: ProcessSessionLifecycleState = {
	startPhase: 'idle',
	tempDir: false,
	childAlive: false,
	closePhase: 'open',
}

export function beginStart(): void {
	if (state.startPhase !== 'idle' || state.closePhase !== 'open') return
	state.startPhase = 'mkdtemp'
}

export function finishMkdtemp(): void {
	if (state.startPhase !== 'mkdtemp') return
	state.tempDir = true
	if (state.closePhase !== 'open') {
		state.tempDir = false
		state.startPhase = 'aborted'
		return
	}
	state.childAlive = true
	state.startPhase = 'forked'
}

export function failReadiness(): void {
	if (state.startPhase !== 'forked') return
	state.childAlive = false
	state.startPhase = 'failed'
}

export function succeedReadiness(): void {
	if (state.startPhase !== 'forked') return
	state.startPhase = 'ready'
}

export function beginClose(): void {
	if (state.closePhase !== 'open') return
	state.closePhase = 'closing'
}

export function finishClose(): void {
	if (state.closePhase !== 'closing') return
	state.childAlive = false
	state.closePhase = 'done'
}

export function noChildAfterDoneClose(): boolean {
	return state.closePhase !== 'done' || !state.childAlive
}

export function failedStartLeavesNoChild(): boolean {
	return state.startPhase !== 'failed' || !state.childAlive
}

export function abortedStartLeavesNoTempDir(): boolean {
	return state.startPhase !== 'aborted' || !state.tempDir
}
