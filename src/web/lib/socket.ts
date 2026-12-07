// The live connection. Reconnects with backoff; after a reconnect it reloads the open session
// and the list, because events sent while offline are gone.
import type { ClientEvent, ServerEvent } from "../../shared/protocol.ts";
import { loadSession, loadSessions } from "./actions.ts";
import { desktopNotify } from "./desktop.ts";
import { play } from "./sound.ts";
import { appendDelta, getState, setState, subscribe, updateView, upsertItem } from "./store.ts";

let ws: WebSocket | undefined;
let retry = 0;
let watched: string[] = [];
const watchers = new Map<string, number>();
let statusOn = false;
let timer: number | undefined;
let everOpened = false;

function sendNow(e: ClientEvent): void {
	if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(e));
}

/** A view that shows a session's events (a chat, a panel) holds it while mounted; returns the release. */
export function watch(key: string): () => void {
	watchers.set(key, (watchers.get(key) ?? 0) + 1);
	syncWatch();
	return () => {
		const n = (watchers.get(key) ?? 1) - 1;
		if (n > 0) watchers.set(key, n);
		else watchers.delete(key);
		syncWatch();
	};
}

function syncWatch(): void {
	const keys = [...watchers.keys()];
	if (keys.join() === watched.join()) return;
	watched = keys;
	sendNow({ t: "watch", keys });
}

export function watchStatus(on: boolean): void {
	statusOn = on;
	sendNow({ t: "status", on });
}

// The sessions on screen, so the server sends no notification for what you are looking at and
// marks them seen. A chat, or the board's panels on a wide screen.
let viewing = "";
function syncViewing(force = false): void {
	const { route, panels } = getState();
	const visible = document.visibilityState === "visible";
	const keys = !visible ? [] : route.name === "session" ? [route.key] : route.name === "agents" && matchMedia("(min-width: 768px)").matches ? panels : [];
	if (keys.join() === viewing && !force) return;
	viewing = keys.join();
	sendNow({ t: "viewing", keys });
}
subscribe(() => syncViewing());
document.addEventListener("visibilitychange", () => syncViewing());

export function connect(): void {
	clearTimeout(timer);
	const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
	setState({ conn: "connecting" });
	const sock = new WebSocket(url);
	ws = sock;
	sock.onopen = () => {
		retry = 0;
		setState({ conn: "open" });
		sendNow({ t: "watch", keys: watched });
		if (statusOn) sendNow({ t: "status", on: true });
		syncViewing(true);
		if (everOpened) {
			void loadSessions();
			for (const k of watched) void loadSession(k, true);
		}
		everOpened = true;
	};
	sock.onmessage = (m) => {
		try {
			handle(JSON.parse(m.data as string) as ServerEvent);
		} catch (e) {
			console.error("[ws]", e);
		}
	};
	sock.onclose = () => {
		if (ws !== sock) return;
		setState({ conn: "closed" });
		const delay = Math.min(15_000, 800 * 2 ** retry++);
		timer = window.setTimeout(connect, delay);
	};
}

// Phones freeze background tabs; reconnect at once when the app comes back.
document.addEventListener("visibilitychange", () => {
	if (document.visibilityState === "visible" && ws?.readyState !== WebSocket.OPEN && getState().auth === "paired") {
		retry = 0;
		connect();
	}
});

function handle(e: ServerEvent): void {
	switch (e.t) {
		case "hello":
			break;
		case "session":
			setState((s) => ({ sessions: { ...s.sessions, [e.summary.key]: e.summary } }));
			break;
		case "session_removed":
			setState((s) => {
				const { [e.key]: _, ...rest } = s.sessions;
				return { sessions: rest };
			});
			break;
		case "state":
			updateView(e.state.key, () => ({ state: e.state }));
			break;
		case "item":
			upsertItem(e.key, e.item);
			break;
		case "delta":
			appendDelta(e.key, e.id, e.block, e.kind, e.text);
			break;
		case "tool_output":
			updateView(e.key, (v) => ({
				items: v.items.map((i) => (i.id === e.id && i.kind === "tool" ? { ...i, output: e.output, truncated: e.truncated } : i)),
			}));
			break;
		case "approval":
			updateView(e.approval.sessionKey, (v) => ({ approvals: [...v.approvals.filter((a) => a.id !== e.approval.id), e.approval] }));
			break;
		case "approval_done":
			updateView(e.sessionKey, (v) => ({ approvals: v.approvals.filter((a) => a.id !== e.id) }));
			break;
		case "dialog":
			updateView(e.dialog.sessionKey, (v) => ({ dialogs: [...v.dialogs.filter((d) => d.id !== e.dialog.id), e.dialog] }));
			break;
		case "dialog_done":
			updateView(e.sessionKey, (v) => ({ dialogs: v.dialogs.filter((d) => d.id !== e.id) }));
			break;
		case "notification": {
			const s = getState();
			const viewing = document.visibilityState === "visible";
			setState({ notifications: [e.notification, ...s.notifications].slice(0, 100), unread: s.route.name === "inbox" && viewing ? 0 : s.unread + 1 });
			// In the desktop app a window in the background shows a native notification instead.
			if (!desktopNotify(e.notification) && viewing && s.route.name !== "quick") play(e.notification.kind);
			break;
		}
		case "integrations":
			setState({ integrations: e.integrations });
			break;
		case "reset":
			void loadSession(e.key, true);
			break;
		case "processes":
			updateView(e.key, () => ({ processes: e.processes }));
			break;
	}
}
