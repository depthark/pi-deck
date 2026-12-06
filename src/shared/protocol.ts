// Types shared by the server and the web app. Everything that crosses the wire is here.

export type SessionStatus = "idle" | "thinking" | "tool" | "waiting" | "error";

export interface SessionSummary {
	/** Stable key: "deck:<session id>" for sessions pi-deck runs, "file:<hash>" for watched files. */
	key: string;
	id: string;
	/** Who runs it: pi-deck itself, or another program whose session file is watched. */
	kind: "deck" | "external";
	/** Display group, e.g. "pi-deck", "pi", or a watched folder's label such as "Discord". */
	source: string;
	title: string;
	cwd: string;
	path?: string;
	modified: number;
	messageCount: number;
	status: SessionStatus;
	model?: string;
	followed: boolean;
	/** Whether a prompt can be sent: always for deck sessions, for external ones only through a relay. */
	writable: boolean;
	/** Archived sessions are older than the live window; read-only. */
	archived: boolean;
}

export interface Usage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
}

export type Block =
	| { type: "text"; text: string }
	| { type: "thinking"; text: string }
	| { type: "toolCall"; id: string; name: string };

export type ChatItem =
	| { kind: "user"; id: string; text: string; images: string[]; ts: number }
	| {
			kind: "assistant";
			id: string;
			blocks: Block[];
			model?: string;
			usage?: Usage;
			/** Generation speed, wall time, energy; filled when the message ends. */
			stats?: { tps?: number; ms?: number; wh?: number };
			ts: number;
			streaming: boolean;
			error?: string;
	  }
	| {
			kind: "tool";
			id: string;
			name: string;
			args: unknown;
			status: "running" | "done" | "error" | "blocked";
			output: string;
			truncated: boolean;
			images: string[];
			durationMs?: number;
			ts: number;
	  }
	| { kind: "notice"; id: string; text: string; level: "info" | "warning" | "error"; ts: number };

export interface Approval {
	id: string;
	sessionKey: string;
	tool: string;
	args: unknown;
	created: number;
}

export interface Dialog {
	id: string;
	sessionKey: string;
	type: "select" | "confirm" | "input";
	title: string;
	message?: string;
	options?: string[];
	placeholder?: string;
	created: number;
}

export interface SessionState {
	key: string;
	status: SessionStatus;
	model?: string;
	context?: { tokens: number | null; window: number; percent: number | null };
	totals?: { input: number; output: number; cost: number };
	queued: number;
}

export interface SessionSnapshot {
	summary: SessionSummary;
	state: SessionState;
	items: ChatItem[];
	approvals: Approval[];
	dialogs: Dialog[];
}

export type NotificationKind = "done" | "waiting" | "error" | "info";

export interface DeckNotification {
	id: string;
	kind: NotificationKind;
	title: string;
	body: string;
	sessionKey?: string;
	ts: number;
}

export interface Command {
	name: string;
	description: string;
	source: "skill" | "prompt" | "extension";
	argumentHint?: string;
}

export interface StatusReport {
	version: string;
	pi: {
		version: string;
		agentDir: string;
		defaultModel?: string;
		models: { provider: string; id: string; name: string; available: boolean }[];
		skills: { name: string; description: string; path: string }[];
		extensions: { name: string; path: string }[];
		prompts: { name: string; description: string }[];
		mcp: { name: string; detail: string }[];
		errors: string[];
	};
	integrations: IntegrationStatus[];
	actions: { id: string; label: string; confirm: boolean }[];
	features: Features;
}

export interface IntegrationStatus {
	id: "llamacpp" | "gpu" | "wattllama" | "stt";
	name: string;
	ok: boolean;
	detail: string;
	data?: unknown;
}

export interface Features {
	push: boolean;
	stt: boolean;
	approvals: boolean;
	relays: string[];
}

export interface Settings {
	approvals: boolean;
	approvalTools: string[];
	persona: string;
	notify: { done: boolean; waiting: boolean; error: boolean; info: boolean; external: "followed" | "all" | "none" };
}

/** Git state of a session's folder. Read from the working tree, never from the network. */
export interface RepoInfo {
	git: boolean;
	/** Top of the working tree (or the folder itself when it is not a repository). */
	root: string;
	name: string;
	branch?: string;
	detached?: boolean;
	upstream?: string;
	ahead?: number;
	behind?: number;
	/** Changed and untracked files. */
	changes?: number;
	remote?: { url: string; host: string; web?: string; gitlab: boolean };
}

export interface GitLabStatus {
	/** Instance URL, e.g. https://gitlab.com. */
	base: string;
	clientId?: string;
	connected: boolean;
	user?: { username: string; name: string };
	/** Redirect URIs to register in the GitLab application, one per address pi-deck answers on. */
	redirectUris: string[];
	/** Set when the stored login stopped working (revoked or expired refresh token). */
	error?: string;
}

export interface GitLabProject {
	id: number;
	name: string;
	path: string;
	pathWithNamespace: string;
	webUrl: string;
	visibility: string;
	lastActivity: string;
	/** Already cloned into the workspace. */
	local?: string;
}

export interface GitLabNamespace {
	id: number;
	name: string;
	fullPath: string;
	kind: "user" | "group";
}

export interface LocalRepo {
	name: string;
	path: string;
	remote?: string;
}

/** Where a new session runs: an existing folder, a GitLab project (cloned on demand) or a new local folder. */
export type SessionTarget = { kind: "folder"; path: string } | { kind: "gitlab"; projectId: number } | { kind: "new"; name: string };

/** Server → client over the WebSocket. */
export type ServerEvent =
	| { t: "hello"; version: string; device: string }
	| { t: "session"; summary: SessionSummary }
	| { t: "session_removed"; key: string }
	| { t: "state"; state: SessionState }
	| { t: "item"; key: string; item: ChatItem }
	| { t: "delta"; key: string; id: string; block: number; kind: "text" | "thinking"; text: string }
	| { t: "tool_output"; key: string; id: string; output: string; truncated: boolean }
	| { t: "approval"; approval: Approval }
	| { t: "approval_done"; id: string; sessionKey: string }
	| { t: "dialog"; dialog: Dialog }
	| { t: "dialog_done"; id: string; sessionKey: string }
	| { t: "notification"; notification: DeckNotification }
	| { t: "integrations"; integrations: IntegrationStatus[] }
	| { t: "reset"; key: string };

/** Client → server over the WebSocket. Everything that changes state goes through REST instead. */
export type ClientEvent =
	| { t: "watch"; keys: string[] }
	| { t: "status"; on: boolean }
	| { t: "ping" };

export const LIMITS = {
	promptChars: 100_000,
	images: 6,
	imageBytes: 6 * 1024 * 1024,
	toolOutputChars: 40_000,
	audioBytes: 25 * 1024 * 1024,
} as const;
