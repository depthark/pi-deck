// In-process fan-out from the session hub, watcher and notifier to the WebSocket clients.
import type { ServerEvent } from "../shared/protocol.ts";

type Listener = (e: ServerEvent) => void;
const listeners = new Set<Listener>();

export function emit(e: ServerEvent): void {
	for (const l of listeners) {
		try {
			l(e);
		} catch (err) {
			console.error("[bus] listener failed:", err);
		}
	}
}

export function onEvent(l: Listener): () => void {
	listeners.add(l);
	return () => listeners.delete(l);
}

/** Session key of an event, when it belongs to one session. Clients only get events of sessions they watch. */
export function keyOf(e: ServerEvent): string | undefined {
	switch (e.t) {
		case "state":
			return e.state.key;
		case "item":
		case "delta":
		case "tool_output":
		case "reset":
		case "processes":
			return e.key;
		case "approval":
			return e.approval.sessionKey;
		case "dialog":
			return e.dialog.sessionKey;
		case "approval_done":
		case "dialog_done":
			return e.sessionKey;
		default:
			return undefined;
	}
}
