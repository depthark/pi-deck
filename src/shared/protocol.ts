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
	/** Set by the user in pi-deck. */
	pinned?: boolean;
	color?: SessionColor;
	/** Finished a run nobody has looked at since, on any device. Idle once someone opens it. */
	done?: boolean;
	/** The latest step in one line: the running tool, or the start of the last answer. */
	activity?: string;
	/** The first tool call waiting for Allow / Deny, so the board can answer it. */
	ask?: { approvalId: string; tool: string; detail: string };
}

export const SESSION_COLORS = ["red", "orange", "yellow", "green", "blue", "purple"] as const;
export type SessionColor = (typeof SESSION_COLORS)[number];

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
			/** Pictures the reply points to (files it names). */
			images?: string[];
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
	/** Reasoning effort of the model, when it has levels to pick from. */
	thinking?: { level: string; levels: string[] };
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
	/** Programs the agent left running (pi-deck sessions only). */
	processes?: BackgroundProcess[];
}

/** A program a finished tool call left running: a dev server, a watcher, `nohup … &`. */
export interface BackgroundProcess {
	pid: number;
	command: string;
	started: number;
}

/** A server on the computer that a session's preview can show. */
export interface PreviewServer {
	port: number;
	command: string;
}

export type NotificationKind = "done" | "waiting" | "error" | "info";

export interface DeckNotification {
	id: string;
	kind: NotificationKind;
	title: string;
	body: string;
	sessionKey?: string;
	/** For "Approve …?": answer it from the notification (desktop app). */
	approvalId?: string;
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
	id: "llamacpp" | "gpu" | "wattllama" | "stt" | "tts";
	name: string;
	ok: boolean;
	detail: string;
	data?: unknown;
}

export interface Features {
	push: boolean;
	stt: boolean;
	/** Answers can be read aloud; with `stt` this makes a voice call. */
	tts: boolean;
	/** The preview of local servers runs. */
	preview: boolean;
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
	remote?: { url: string; host: string; web?: string; forge?: ForgeId };
	/** Set when the folder is a pi-deck worktree: its branch and the branch it merges into. */
	worktree?: { branch: string; base: string; repo: string };
}

/** One hunk of a diff, with line numbers on both sides. */
export interface ReviewHunk {
	id: string;
	header: string;
	lines: { t: "same" | "add" | "del"; s: string; old?: number; new?: number }[];
}

/** A changed file in Review: what is staged and what is not. */
export interface ReviewFile {
	path: string;
	status?: "modified" | "added" | "deleted" | "untracked";
	staged: ReviewHunk[];
	unstaged: ReviewHunk[];
	binary?: boolean;
}

/** A user message in the session tree. `depth` grows at every branch point. */
export interface TreeNode {
	id: string;
	text: string;
	depth: number;
	/** On the branch the conversation is on now. */
	current: boolean;
	ts: number;
}

/** Tokens, cost and energy, summed. */
export interface UsageTotals {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	/** Watt-hours of answers pi-deck ran while the power reading was available. */
	wh: number;
	messages: number;
}

export interface UsageReport {
	days: (UsageTotals & { day: string })[];
	models: (UsageTotals & { model: string })[];
	/** By the session's working folder (energy is not in here: the ledger has no folder). */
	projects: (UsageTotals & { project: string; dir: string })[];
	totals: UsageTotals;
	sessions: number;
}

/** An entry of a folder listing. */
export interface FileEntry {
	name: string;
	dir: boolean;
	size?: number;
}

/** A file opened in the browser: text to show or edit, an image, or a binary to describe. */
export type FileView =
	| { kind: "text"; text: string; size: number; mtime: number }
	| { kind: "image"; url: string; size: number; mtime: number }
	| { kind: "binary"; size: number; mtime: number; tooLarge?: boolean };

/** A terminal tab of a session. */
export interface TerminalInfo {
	id: string;
	sessionKey: string;
	cwd: string;
	shell: string;
	title: string;
	created: number;
	/** Exit code once the shell has ended. */
	exited?: number;
}

export type ForgeId = "gitlab" | "github";

export interface ForgeStatus {
	forge: ForgeId;
	/** Instance URL, e.g. https://gitlab.com or https://github.com. */
	base: string;
	clientId?: string;
	/** GitHub wants the client secret too; it stays on the server once given. */
	needsSecret: boolean;
	hasSecret: boolean;
	connected: boolean;
	user?: { username: string; name: string };
	/** Callback URLs to register in the OAuth application, one per address pi-deck answers on
	 *  (the one the browser uses first). */
	redirectUris: string[];
	/** Set when the stored login stopped working (revoked or expired). */
	error?: string;
}

/** A GitLab project or GitHub repository. */
export interface RemoteProject {
	forge: ForgeId;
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

/** Where a new repository can go: the user, a GitLab group or a GitHub organization. */
export interface RemoteOwner {
	id: string;
	fullPath: string;
	kind: "user" | "group";
}

export interface LocalRepo {
	name: string;
	path: string;
	remote?: string;
}

/** Where a new session runs: an existing folder, a GitLab or GitHub repository (cloned on demand)
 *  or a new local folder. */
export type SessionTarget = ({ kind: "folder"; path: string } | { kind: "remote"; forge: ForgeId; id: number } | { kind: "new"; name: string }) & {
	/** Work in an isolated worktree on a new branch (git repositories only). */
	worktree?: { name?: string };
};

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
	| { t: "reset"; key: string }
	| { t: "processes"; key: string; processes: BackgroundProcess[] };

/** Client → server over the WebSocket. Everything that changes state goes through REST instead. */
export type ClientEvent =
	| { t: "watch"; keys: string[] }
	| { t: "status"; on: boolean }
	/** The session open in a visible window, or null: it gets no notifications while you look at it. */
	| { t: "viewing"; key?: string | null; keys?: string[] }
	| { t: "ping" };

export const LIMITS = {
	promptChars: 100_000,
	speechChars: 1000,
	images: 6,
	imageBytes: 6 * 1024 * 1024,
	toolOutputChars: 40_000,
	audioBytes: 25 * 1024 * 1024,
} as const;
