// Model: StudyOllamaTransport async admission, atomic send handoff, and shutdown drain
// Traces: src/server/ollama/StudyOllamaTransport.ts:376-469
// Traces: src/server/ollama/StudyOllamaTransport.ts:537-560

interface OllamaTransportAdmitCloseState {
	admitPhase: 'idle' | 'admitting' | 'settled'
	ticketState: 'none' | 'open' | 'failed' | 'finished'
	sendActive: boolean
	closePhase: 'open' | 'draining' | 'done'
}

const state: OllamaTransportAdmitCloseState = {
	admitPhase: 'idle',
	ticketState: 'none',
	sendActive: false,
	closePhase: 'open',
}

export function beginAdmit(): void {
	if (state.admitPhase !== 'idle' || state.closePhase !== 'open') return
	state.admitPhase = 'admitting'
}

export function resolveAdmit(): void {
	if (state.admitPhase !== 'admitting') return
	state.ticketState = 'open'
	if (state.closePhase !== 'open') {
		state.ticketState = 'failed'
		state.admitPhase = 'settled'
		return
	}
	state.admitPhase = 'settled'
	state.sendActive = true
}

export function finishSend(): void {
	if (!state.sendActive) return
	state.sendActive = false
	if (state.ticketState === 'open') state.ticketState = 'finished'
}

export function beginClose(): void {
	if (state.closePhase !== 'open') return
	state.closePhase = 'draining'
}

export function finishClose(): void {
	if (state.closePhase !== 'draining') return
	if (state.admitPhase === 'admitting') return
	if (state.sendActive) return
	state.closePhase = 'done'
}

export function closeDrainsAdmissions(): boolean {
	return state.closePhase !== 'done' || state.admitPhase !== 'admitting'
}

export function closeDrainsSends(): boolean {
	return state.closePhase !== 'done' || !state.sendActive
}

export function closeLeavesNoOpenTicket(): boolean {
	return state.closePhase !== 'done' || state.ticketState !== 'open'
}

export function failedTicketNeverSends(): boolean {
	return !(state.ticketState === 'failed' && state.sendActive)
}
