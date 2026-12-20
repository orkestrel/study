// Model: StudyWorker open, close, and disconnect session teardown ownership
// Traces: src/server/processes/StudyWorker.ts:88-176
// Traces: src/server/processes/StudyWorker.ts:369-382

interface WorkerOpenCloseState {
	openPhase: 'idle' | 'opening' | 'done' | 'failed'
	closed: boolean
	closePhase: 'open' | 'waitingOpen' | 'closingSession' | 'done'
	sessionOwned: boolean
	sessionClosePhase: 'none' | 'active' | 'closed'
	disconnected: boolean
	exitState: 'running' | 'draining' | 'exited'
}

const state: WorkerOpenCloseState = {
	openPhase: 'idle',
	closed: false,
	closePhase: 'open',
	sessionOwned: false,
	sessionClosePhase: 'none',
	disconnected: false,
	exitState: 'running',
}

export function beginOpen(): void {
	if (state.openPhase !== 'idle' || state.closed || state.disconnected) return
	state.openPhase = 'opening'
}

export function finishOpen(): void {
	if (state.openPhase !== 'opening') return
	if (state.closed || state.disconnected) {
		state.sessionClosePhase = 'active'
		state.openPhase = 'failed'
		return
	}
	state.sessionOwned = true
	state.openPhase = 'done'
}

export function beginClose(): void {
	if (state.closed) return
	state.closed = true
	state.closePhase = 'waitingOpen'
}

export function beginCloseSession(): void {
	if (state.closePhase !== 'waitingOpen') return
	if (state.openPhase === 'opening') return
	state.closePhase = 'closingSession'
	if (state.sessionOwned) {
		state.sessionOwned = false
		state.sessionClosePhase = 'active'
	}
}

export function finishSessionClose(): void {
	if (state.sessionClosePhase !== 'active') return
	state.sessionClosePhase = 'closed'
}

export function finishClose(): void {
	if (state.closePhase !== 'closingSession') return
	if (state.sessionClosePhase === 'active') return
	state.closePhase = 'done'
}

export function disconnect(): void {
	if (state.disconnected) return
	state.disconnected = true
	state.exitState = 'draining'
	if (state.sessionOwned) {
		state.sessionOwned = false
		state.sessionClosePhase = 'active'
	}
}

export function finishExit(): void {
	if (state.exitState !== 'draining') return
	if (state.openPhase === 'opening') return
	if (state.sessionClosePhase === 'active') return
	state.exitState = 'exited'
}

export function noOwnedSessionDuringClose(): boolean {
	return !(state.closePhase === 'closingSession' && state.sessionOwned)
}

export function closeWaitsForOpen(): boolean {
	return state.closePhase !== 'done' || state.openPhase !== 'opening'
}

export function failedOpenClosesSession(): boolean {
	return state.openPhase !== 'failed' || state.sessionClosePhase !== 'none'
}

export function exitWaitsForOpen(): boolean {
	return state.exitState !== 'exited' || state.openPhase !== 'opening'
}

export function exitWaitsForSessionClose(): boolean {
	return state.exitState !== 'exited' || state.sessionClosePhase !== 'active'
}
