// What the user sets on a session in pi-deck: a name of their own, a pin and a color. Kept in
// state.json by session id, so it follows a session from the file watcher into pi-deck and back.
import type { SessionColor, SessionSummary } from "../shared/protocol.ts";
import { SESSION_COLORS } from "../shared/protocol.ts";
import { loadState, type SessionMeta, saveState } from "./config.ts";
import { isViewed } from "./notify.ts";

/** The summary with the user's name, pin and color applied, and `done` when a finished run (the
 *  caller sets done: true for one) ended after anyone last looked and nobody looks now. */
export function decorate(s: SessionSummary): SessionSummary {
	const st = loadState();
	const m = st.sessionMeta[s.id];
	const done = !!s.done && s.status === "idle" && !isViewed(s.key) && s.modified > Math.max(st.seen[s.key] ?? 0, st.seenSince);
	if (!m) return { ...s, done };
	return { ...s, done, title: m.title ?? s.title, pinned: m.pinned, color: m.color };
}

/** Someone looked at these sessions now. */
export function markSeen(keys: string[], now = Date.now()): void {
	if (!keys.length) return;
	const st = loadState();
	for (const k of keys) st.seen[k] = now;
	// Keep the newest 2000.
	const all = Object.entries(st.seen);
	if (all.length > 2000) st.seen = Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, 2000));
	saveState();
}

/** Changes what is given: an empty title goes back to the automatic one, color null removes it. */
export function setMeta(id: string, patch: { title?: unknown; pinned?: unknown; color?: unknown }): void {
	const st = loadState();
	const m: SessionMeta = { ...st.sessionMeta[id] };
	if (patch.title !== undefined) {
		const t = typeof patch.title === "string" ? patch.title.replace(/\s+/g, " ").trim().slice(0, 120) : "";
		m.title = t || undefined;
	}
	if (patch.pinned !== undefined) m.pinned = patch.pinned === true || undefined;
	if (patch.color !== undefined) m.color = SESSION_COLORS.includes(patch.color as SessionColor) ? (patch.color as SessionColor) : undefined;
	if (m.title || m.pinned || m.color) st.sessionMeta[id] = m;
	else delete st.sessionMeta[id];
	saveState();
}
