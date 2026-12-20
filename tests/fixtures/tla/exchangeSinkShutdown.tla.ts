// Model: StudyExchangeSink append, fault retention, write drain, and shutdown protocol
// Traces: src/server/stores/StudyExchangeSink.ts:77-152

interface ExchangeSinkShutdownState {
	phase: 'open' | 'draining' | 'done'
	writeActive: boolean
	fault: 'none' | 'open' | 'closed'
	closeOutcome: 'none' | 'ok' | 'open' | 'closed'
}

const state: ExchangeSinkShutdownState = {
	phase: 'open',
	writeActive: false,
	fault: 'none',
	closeOutcome: 'none',
}

export function appendRow(validity: 'valid' | 'invalid'): void {
	if (state.phase !== 'open') return
	if (validity === 'invalid' || state.writeActive) {
		// Records whether the refusal occurred while open or after close so the negative control catches post-close latching.
		if (state.fault === 'none') state.fault = state.phase === 'open' ? 'open' : 'closed'
		return
	}
	state.writeActive = true
}

export function finishWrite(): void {
	if (!state.writeActive) return
	state.writeActive = false
}

export function beginClose(): void {
	if (state.phase !== 'open') return
	state.phase = 'draining'
}

export function finishClose(): void {
	if (state.phase !== 'draining') return
	if (state.writeActive) return
	state.phase = 'done'
	state.closeOutcome = state.fault === 'none' ? 'ok' : state.fault
}

export function postCloseNeverLatchesFault(): boolean {
	return state.closeOutcome !== 'closed'
}

export function closeDrainsWrite(): boolean {
	return state.phase !== 'done' || !state.writeActive
}
