// Model: StudyResultStore custody operations, lock ownership, and close drain
// Traces: src/server/stores/StudyResultStore.ts:86-535

interface ResultStoreCustodyState {
	phase: 'new' | 'creating' | 'ready' | 'sealing' | 'sealed' | 'failed'
	closed: boolean
	lockHeld: boolean
	op: 'none' | 'create' | 'start' | 'seal'
	shutdown: 'open' | 'draining' | 'done'
}

const state: ResultStoreCustodyState = {
	phase: 'new',
	closed: false,
	lockHeld: false,
	op: 'none',
	shutdown: 'open',
}

export function beginCreate(): void {
	if (state.closed || state.phase !== 'new' || state.lockHeld) return
	state.lockHeld = true
	state.phase = 'creating'
	state.op = 'create'
}

export function finishCreate(): void {
	if (state.phase !== 'creating' || state.op !== 'create') return
	if (state.closed) {
		state.phase = 'failed'
		state.lockHeld = false
		state.op = 'none'
		return
	}
	state.phase = 'ready'
	state.op = 'none'
}

export function beginStart(): void {
	if (state.closed || state.phase !== 'ready' || state.op !== 'none') return
	state.op = 'start'
}

export function finishStart(): void {
	if (state.phase !== 'ready' || state.op !== 'start') return
	state.op = 'none'
}

export function beginSeal(): void {
	if (state.closed || state.phase !== 'ready' || state.op !== 'none') return
	state.phase = 'sealing'
	state.op = 'seal'
}

export function finishSeal(): void {
	if (state.phase !== 'sealing' || state.op !== 'seal') return
	state.phase = 'sealed'
	state.op = 'none'
}

export function beginClose(): void {
	if (state.shutdown !== 'open') return
	state.closed = true
	state.shutdown = 'draining'
}

export function finishClose(): void {
	if (state.shutdown !== 'draining') return
	if (state.op !== 'none') return
	state.lockHeld = false
	state.shutdown = 'done'
}

export function activeOpHoldsLock(): boolean {
	return state.op === 'none' || state.lockHeld
}

export function closedStoreNeverStarts(): boolean {
	return !(state.shutdown === 'done' && state.op === 'start')
}

export function closedStoreNeverSeals(): boolean {
	return !(state.shutdown === 'done' && state.op === 'seal')
}
