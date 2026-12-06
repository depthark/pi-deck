// What the user sets on a session in pi-deck: a name of their own, a pin and a color. Kept in
// state.json by session id, so it follows a session from the file watcher into pi-deck and back.
import type { SessionColor, SessionSummary } from "../shared/protocol.ts";
import { SESSION_COLORS } from "../shared/protocol.ts";
import { loadState, type SessionMeta, saveState } from "./config.ts";

/** The summary with the user's name, pin and color applied. */
export function decorate(s: SessionSummary): SessionSummary {
	const m = loadState().sessionMeta[s.id];
	if (!m) return s;
	return { ...s, title: m.title ?? s.title, pinned: m.pinned, color: m.color };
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
