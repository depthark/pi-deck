// Everything the UI does to the server, with the store updates that follow.
import type { DeckNotification, GitLabStatus, SessionSnapshot, SessionSummary, SessionTarget, Settings, StatusReport } from "../../shared/protocol.ts";
import { api, ApiError } from "./api.ts";
import { navigate } from "./router.ts";
import { applySnapshot, getState, setState, toast, updateView } from "./store.ts";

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

export async function sendPrompt(key: string, text: string, images: { data: string; mimeType: string }[], mode: "steer" | "followUp" = "followUp"): Promise<boolean> {
	try {
		const r = await api.post<{ relayed?: boolean }>(`/api/sessions/${key}/prompt`, { text, images, mode });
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

/** Start a session in a folder, a GitLab project (cloned when needed) or a new local folder.
 *  With `replace`, the empty session it comes from is dropped and the URL replaced. */
export async function createSession(target: SessionTarget, model?: string, replace?: string): Promise<void> {
	const r = await api.post<{ key: string }>("/api/sessions", { target, model, replace });
	await loadSessions();
	navigate({ name: "session", key: r.key }, !!replace);
}

export async function loadGitLab(): Promise<GitLabStatus> {
	const g = await api.get<GitLabStatus>("/api/git/gitlab");
	setState({ gitlab: g });
	return g;
}

/** Off to GitLab's consent page; it comes back to /settings. */
export async function connectGitLab(base: string, clientId: string): Promise<void> {
	const r = await api.post<{ url: string }>("/api/git/gitlab/authorize", { base, clientId });
	location.assign(r.url);
}

export async function disconnectGitLab(): Promise<void> {
	await api.post("/api/git/gitlab/disconnect");
	await loadGitLab();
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
