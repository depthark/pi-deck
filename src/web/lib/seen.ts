// Which sessions changed since you last looked: per device, in this browser. The list shows a
// dot for those, like the unread marker of a mail app.
import { getState, setState } from "./store.ts";

const KEY = "pi-deck:seen";

export function loadSeen(): Record<string, number> {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, number>;
	} catch {
		return {};
	}
}

let timer: number | undefined;

/** Marks a session as seen up to `ts` (its last change). Writes are batched. */
export function markSeen(key: string, ts: number): void {
	const seen = getState().seen;
	if ((seen[key] ?? 0) >= ts) return;
	setState({ seen: { ...seen, [key]: ts } });
	clearTimeout(timer);
	timer = window.setTimeout(() => {
		try {
			// Keep the newest 500, so the map does not grow forever.
			const entries = Object.entries(getState().seen).sort((a, b) => b[1] - a[1]).slice(0, 500);
			localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
		} catch {
			/* storage full or blocked: dots come back after a reload, nothing breaks */
		}
	}, 500);
}
