// One small store for the whole app, read through useStore(selector).
import { useSyncExternalStore } from "react";
import type {
	Approval,
	BackgroundProcess,
	ChatItem,
	DeckNotification,
	Dialog,
	ForgeId,
	ForgeStatus,
	IntegrationStatus,
	SessionSnapshot,
	SessionState,
	SessionSummary,
	Settings,
	StatusReport,
} from "../../shared/protocol.ts";

import type { CallState } from "./call.ts";

export interface SessionView {
	items: ChatItem[];
	state?: SessionState;
	approvals: Approval[];
	dialogs: Dialog[];
	/** Programs the agent left running in this session. */
	processes: BackgroundProcess[];
	loading: boolean;
	error?: string;
}

export type Route = { name: "list" } | { name: "session"; key: string } | { name: "agents" } | { name: "status" } | { name: "inbox" } | { name: "settings" } | { name: "quick" };

const PANELS_KEY = "pi-deck:panels";
/** At most four sessions side by side. */
export const MAX_PANELS = 4;

function loadPanels(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(PANELS_KEY) ?? "[]");
		return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string").slice(0, MAX_PANELS) : [];
	} catch {
		return [];
	}
}

/** Opens a session in a panel (the oldest one makes room), or closes it. Kept per device. */
export function setPanels(next: string[]): void {
	const panels = next.slice(-MAX_PANELS);
	setState({ panels });
	try {
		localStorage.setItem(PANELS_KEY, JSON.stringify(panels));
	} catch {
		/* private mode: panels last until reload */
	}
}

export interface AppState {
	auth: "checking" | "paired" | "unpaired";
	device?: { id: string; name: string };
	version?: string;
	vapidKey?: string;
	pushOn: boolean;
	conn: "connecting" | "open" | "closed";
	route: Route;
	sessions: Record<string, SessionSummary>;
	sessionsLoaded: boolean;
	recentCwds: string[];
	workspace: string;
	views: Record<string, SessionView>;
	notifications: DeckNotification[];
	unread: number;
	status?: StatusReport;
	integrations: IntegrationStatus[];
	settings?: Settings;
	forges: Partial<Record<ForgeId, ForgeStatus>>;
	/** Text another screen asks the composer of a session to add (a file path). */
	insert?: { key: string; text: string; replace?: boolean };
	/** The voice call, at most one. */
	call?: CallState;
	/** Sessions open side by side on the board (wide screens), oldest first. */
	panels: string[];
	toast?: { id: number; text: string; kind: "info" | "error"; action?: { label: string; run: () => void } };
}

let state: AppState = {
	auth: "checking",
	pushOn: false,
	conn: "connecting",
	route: { name: "list" },
	sessions: {},
	sessionsLoaded: false,
	recentCwds: [],
	forges: {},
	panels: loadPanels(),
	workspace: "",
	views: {},
	notifications: [],
	unread: 0,
	integrations: [],
};

const listeners = new Set<() => void>();

export function getState(): AppState {
	return state;
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
	const p = typeof patch === "function" ? patch(state) : patch;
	state = { ...state, ...p };
	for (const l of listeners) l();
}

export function subscribe(l: () => void): () => void {
	listeners.add(l);
	return () => listeners.delete(l);
}

export function useStore<T>(selector: (s: AppState) => T): T {
	return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

// ---------------------------------------------------------------- session view updates

export function updateView(key: string, fn: (v: SessionView) => Partial<SessionView>): void {
	setState((s) => {
		const v = s.views[key] ?? { items: [], approvals: [], dialogs: [], processes: [], loading: false };
		return { views: { ...s.views, [key]: { ...v, ...fn(v) } } };
	});
}

export function applySnapshot(key: string, snap: SessionSnapshot): void {
	setState((s) => ({
		sessions: { ...s.sessions, [key]: snap.summary },
		views: { ...s.views, [key]: { items: snap.items, state: snap.state, approvals: snap.approvals, dialogs: snap.dialogs, processes: snap.processes ?? [], loading: false } },
	}));
}

export function upsertItem(key: string, item: ChatItem): void {
	updateView(key, (v) => {
		const i = v.items.findIndex((x) => x.id === item.id);
		const items = v.items.slice();
		if (i >= 0) items[i] = item;
		else items.push(item);
		return { items };
	});
}

export function appendDelta(key: string, id: string, block: number, kind: "text" | "thinking", text: string): void {
	updateView(key, (v) => {
		const i = v.items.findIndex((x) => x.id === id);
		const cur = v.items[i];
		if (i < 0 || cur?.kind !== "assistant") return {};
		const blocks = cur.blocks.slice();
		const b = blocks[block];
		blocks[block] = b && b.type !== "toolCall" ? { ...b, text: b.text + text } : { type: kind, text };
		const items = v.items.slice();
		items[i] = { ...cur, blocks, streaming: true };
		return { items };
	});
}

/** A short message at the bottom; with an action (Undo) it stays longer. */
export function toast(text: string, kind: "info" | "error" = "info", action?: { label: string; run: () => void }): void {
	const id = Date.now();
	setState({ toast: { id, text, kind, action } });
	setTimeout(
		() => {
			if (getState().toast?.id === id) setState({ toast: undefined });
		},
		action ? 8000 : kind === "error" ? 6000 : 3000,
	);
}
