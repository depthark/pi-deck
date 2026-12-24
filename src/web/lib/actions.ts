// Everything the UI does to the server, with the store updates that follow.
import type { DeckNotification, ForgeId, ForgeStatus, SessionColor, SessionSnapshot, SessionSummary, SessionTarget, Settings, StatusReport } from "../../shared/protocol.ts";
import { api, ApiError } from "./api.ts";
import { navigate } from "./router.ts";
import { applySnapshot, getState, setState, toast, updateView } from "./store.ts";

/** GitHub first: it is listed first wherever both appear. */
export const FORGE_IDS: ForgeId[] = ["github", "gitlab"];
export const FORGE_LABEL: Record<ForgeId, string> = { github: "GitHub", gitlab: "GitLab" };

export async function loadMe(): Promise<boolean> {
	try {
		const me = await api.get<{ device: { id: string; name: string }; version: string; push: boolean; vapidKey: string }>("/api/me");
		setState({ auth: "paired", device: me.device, version: me.version, pushOn: me.push, vapidKey: me.vapidKey });
		return true;
	} catch (e) {
		if (e instanceof ApiError && e.status === 401) {
			setState({ auth: "unpaired" });
			return false;
		}
		throw e;
	}
}

function deviceName(): string {
	const ua = navigator.userAgent;
	const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
	const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
	const standalone = matchMedia("(display-mode: standalone)").matches;
	return `${os} · ${standalone ? "app" : browser}`;
}

export async function pairWith(code: string): Promise<void> {
	await api.post("/api/pair", { code, name: deviceName() });
	await loadMe();
}

export async function loadSessions(q?: string): Promise<SessionSummary[]> {
	const r = await api.get<{ sessions: SessionSummary[]; recentCwds: string[]; workspace: string }>(`/api/sessions${q ? `?q=${encodeURIComponent(q)}` : ""}`);
	if (!q) {
		setState({ sessions: Object.fromEntries(r.sessions.map((s) => [s.key, s])), sessionsLoaded: true, recentCwds: r.recentCwds, workspace: r.workspace });
	}
	return r.sessions;
}

export async function loadSession(key: string, quiet = false): Promise<void> {
	if (!quiet) updateView(key, () => ({ loading: true, error: undefined }));
	try {
		applySnapshot(key, await api.get<SessionSnapshot>(`/api/sessions/${key}`));
	} catch (e) {
		updateView(key, () => ({ loading: false, error: (e as Error).message }));
	}
}

export async function sendPrompt(key: string, text: string, images: { data: string; mimeType: string }[], mode: "steer" | "followUp" = "followUp", voice = false): Promise<boolean> {
	try {
		const r = await api.post<{ relayed?: boolean }>(`/api/sessions/${key}/prompt`, { text, images, mode, voice });
		if (r.relayed) toast(`Sent to ${getState().sessions[key]?.source ?? "the session"}.`);
		return true;
	} catch (e) {
		toast((e as Error).message, "error");
		return false;
	}
}

export async function abortSession(key: string): Promise<void> {
	try {
		await api.post(`/api/sessions/${key}/abort`);
	} catch (e) {
		toast((e as Error).message, "error");
	}
}

/** Start a session in a folder, a GitLab or GitHub repository (cloned when needed) or a new local folder.
 *  With `replace`, the empty session it comes from is dropped and the URL replaced. */
export async function createSession(target: SessionTarget, model?: string, replace?: string): Promise<void> {
	const r = await api.post<{ key: string }>("/api/sessions", { target, model, replace });
	await loadSessions();
	navigate({ name: "session", key: r.key }, !!replace);
}

export async function loadForge(id: ForgeId): Promise<ForgeStatus> {
	const f = await api.get<ForgeStatus>(`/api/git/${id}`);
	setState({ forges: { ...getState().forges, [id]: f } });
	return f;
}

export const loadForges = () => Promise.all(FORGE_IDS.map(loadForge));

/** Off to the forge's consent page; it comes back to /settings. */
export async function connectForge(id: ForgeId, o: { base: string; clientId: string; clientSecret?: string }): Promise<void> {
	const r = await api.post<{ url: string }>(`/api/git/${id}/authorize`, o);
	location.assign(r.url);
}

export async function disconnectForge(id: ForgeId): Promise<void> {
	await api.post(`/api/git/${id}/disconnect`);
	await loadForge(id);
}

/** Name (empty: automatic), pin and color; the server echoes the summary to every client. */
export async function setSessionMeta(key: string, patch: { title?: string; pinned?: boolean; color?: SessionColor | null }): Promise<void> {
	const r = await api.post<{ summary: SessionSummary }>(`/api/sessions/${key}/meta`, patch);
	setState((s) => ({ sessions: { ...s.sessions, [key]: r.summary } }));
}

/** Moves a session to the trash, leaves it if it is open, and offers Undo. */
export async function deleteSession(key: string): Promise<void> {
	const r = await api.del<{ trashId: string }>(`/api/sessions/${key}`);
	setState((s) => {
		const { [key]: _, ...rest } = s.sessions;
		return { sessions: rest };
	});
	const st = getState().route;
	if (st.name === "session" && st.key === key) navigate({ name: "list" }, true);
	toast("Session deleted.", "info", {
		label: "Undo",
		run: () =>
			void api
				.post<{ key: string }>(`/api/trash/${r.trashId}/restore`)
				.then(() => {
					setState({ toast: undefined });
					return loadSessions();
				})
				.catch((e: Error) => toast(e.message, "error")),
	});
}

export async function resumeSession(key: string): Promise<void> {
	try {
		const r = await api.post<{ key: string }>(`/api/sessions/${key}/resume`);
		await loadSession(r.key);
		toast("This session now runs in pi-deck.");
	} catch (e) {
		toast((e as Error).message, "error");
	}
}

export async function setFollow(key: string, on: boolean): Promise<void> {
	await api.post(`/api/sessions/${key}/follow`, { on });
	setState((s) => ({ sessions: { ...s.sessions, [key]: { ...s.sessions[key]!, followed: on } } }));
}

export async function setSessionModel(key: string, model: string): Promise<void> {
	try {
		await api.post(`/api/sessions/${key}/model`, { model });
	} catch (e) {
		toast((e as Error).message, "error");
	}
}

export async function answerApproval(id: string, allow: boolean): Promise<void> {
	try {
		await api.post(`/api/approvals/${id}`, { allow });
	} catch (e) {
		toast((e as Error).message, "error");
	}
}

export async function answerDialog(id: string, value: unknown): Promise<void> {
	try {
		await api.post(`/api/dialogs/${id}`, { value });
	} catch (e) {
		toast((e as Error).message, "error");
	}
}

export async function loadStatus(): Promise<void> {
	const status = await api.get<StatusReport>("/api/status");
	setState({ status, integrations: status.integrations });
}

export async function loadSettings(): Promise<void> {
	setState({ settings: (await api.get<{ settings: Settings }>("/api/settings")).settings });
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
	try {
		setState({ settings: (await api.post<{ settings: Settings }>("/api/settings", patch)).settings });
	} catch (e) {
		toast((e as Error).message, "error");
	}
}

export async function loadNotifications(): Promise<void> {
	const r = await api.get<{ notifications: DeckNotification[] }>("/api/notifications");
	setState({ notifications: r.notifications });
}
