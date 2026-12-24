// Config (user-edited, ~/.pi-deck/config.json) and state (written by pi-deck, ~/.pi-deck/state.json).
// State holds secrets (device token hashes, VAPID keys), so it is written owner-only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type { SessionColor, Settings } from "../shared/protocol.ts";

export const HOME = path.resolve(process.env.PI_DECK_HOME || path.join(os.homedir(), ".pi-deck"));
const CONFIG_FILE = path.join(HOME, "config.json");
const STATE_FILE = path.join(HOME, "state.json");

export interface WatchSource {
	/** Folder with pi session .jsonl files (searched recursively, two levels). */
	dir: string;
	label: string;
	/** Optional relay: an HTTP endpoint of the program that owns these sessions, which accepts prompts. */
	relay?: { url: string; token?: string; tokenEnv?: string };
}

export interface ActionConfig {
	id: string;
	label: string;
	command: string;
	args?: string[];
	cwd?: string;
	confirm?: boolean;
	timeoutSec?: number;
}

export interface Config {
	port: number;
	host: string;
	/** Extra Host header values to accept, e.g. the Tailscale name "pc.tail1234.ts.net". */
	allowedHosts: string[];
	remote: { allowedLogins: string[] };
	workspace: string;
	watch: WatchSource[];
	liveWindowHours: number;
	integrations: {
		llamacpp: { url: string } | false;
		wattllama: { url: string } | false;
		gpu: boolean;
		/** "openai": multipart /v1/audio/transcriptions (Whisper servers). "raw": audio as the body, answer { text }. */
		stt: { url: string; format?: "openai" | "raw"; model?: string; apiKey?: string; apiKeyEnv?: string; language?: string } | null;
		/** OpenAI-compatible /v1/audio/speech. `language` ("sk") is sent along and is the one spoken answers are written in. */
		tts: { url: string; model?: string; voice?: string; apiKey?: string; apiKeyEnv?: string; language?: string } | null;
	};
	/** Shows a local dev server in pi-deck, on a port of its own. `port`: loopback, two above pi-deck's when
	 *  0. `httpsPort`: the one `pi-deck remote enable` published in the tailnet, 0 when it did not. */
	preview: { port: number; httpsPort: number } | false;
	actions: ActionConfig[];
	defaults: Settings;
}

export interface Device {
	id: string;
	name: string;
	/** sha256 of the token, base64url. The token itself is never stored. */
	hash: string;
	created: number;
	lastSeen: number;
	kind: "browser" | "cli";
}

export interface PushSubscriptionRecord {
	deviceId: string;
	endpoint: string;
	keys: { p256dh: string; auth: string };
	created: number;
}

export interface State {
	devices: Device[];
	push: PushSubscriptionRecord[];
	vapid?: { publicKey: string; privateKey: string };
	followed: string[];
	recentCwds: string[];
	/** Session files created in pi-deck (resolved paths), so they stay writable after a restart. */
	deckSessions: string[];
	settings?: Partial<Settings>;
	gitlab?: ForgeState;
	github?: ForgeState;
	/** Name, pin and color the user gave a session, by session id. */
	sessionMeta: Record<string, SessionMeta>;
	/** Worktrees pi-deck created, by folder. */
	worktrees: Record<string, { repo: string; base: string; branch: string; created: number }>;
	/** When someone last looked at a session, by key: a run that ended after it is "done". */
	seen: Record<string, number>;
	/** Runs that ended before pi-deck tracked this are not "done". */
	seenSince: number;
}

export interface SessionMeta {
	title?: string;
	pinned?: boolean;
	color?: SessionColor;
}

/** A GitLab or GitHub connection. Tokens and the client secret never leave the server; git gets the
 *  token through the credential helper. */
export interface ForgeState {
	base: string;
	clientId: string;
	clientSecret?: string;
	auth?: {
		accessToken: string;
		/** Missing for tokens that do not expire (GitHub OAuth Apps). */
		refreshToken?: string;
		expiresAt?: number;
		/** The redirect URI and PKCE verifier the login used; GitLab wants them again on refresh. */
		redirectUri: string;
		verifier: string;
		user: { id: number; username: string; name: string };
	};
	error?: string;
}

export const DEFAULT_SETTINGS: Settings = {
	approvals: false,
	approvalTools: ["bash", "write", "edit"],
	persona: "default",
	notify: { done: true, waiting: true, error: true, info: true, external: "followed" },
};

function defaultConfig(): Config {
	return {
		port: 4317,
		host: "127.0.0.1",
		allowedHosts: [],
		remote: { allowedLogins: [] },
		workspace: os.homedir(),
		watch: [],
		liveWindowHours: 72,
		integrations: {
			llamacpp: { url: "http://127.0.0.1:8080" },
			wattllama: { url: "http://127.0.0.1:8091" },
			gpu: true,
			stt: null,
			tts: null,
		},
		preview: { port: 0, httpsPort: 0 },
		actions: [],
		defaults: DEFAULT_SETTINGS,
	};
}

function readJson<T>(file: string): T | undefined {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8")) as T;
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw new Error(`${file} is not valid JSON: ${(e as Error).message}`);
	}
}

/** Write to a temp file and rename, so a crash never leaves half a file. */
export function writeJsonAtomic(file: string, data: unknown, secret = false): void {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: secret ? 0o600 : 0o644 });
	fs.renameSync(tmp, file);
}

function mergeConfig(base: Config, user: Partial<Config>): Config {
	return {
		...base,
		...user,
		remote: { ...base.remote, ...user.remote },
		integrations: { ...base.integrations, ...user.integrations },
		preview: user.preview === false ? false : { port: 0, httpsPort: 0, ...user.preview },
		defaults: {
			...base.defaults,
			...user.defaults,
			notify: { ...base.defaults.notify, ...user.defaults?.notify },
		},
	};
}

function validate(c: Config): Config {
	const errs: string[] = [];
	if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) errs.push("port must be 1-65535");
	// Binding anywhere but loopback would expose an agent with shell access to the network.
	// Remote access goes through `tailscale serve`, which connects to loopback.
	if (!["127.0.0.1", "::1", "localhost"].includes(c.host) && process.env.PI_DECK_ALLOW_NON_LOOPBACK !== "1") {
		errs.push(`host "${c.host}" is not loopback. Use Tailscale for remote access (see README), or set PI_DECK_ALLOW_NON_LOOPBACK=1 if you know why you need it`);
	}
	if (c.preview) for (const p of [c.preview.port, c.preview.httpsPort]) if (!Number.isInteger(p) || p < 0 || p > 65535 || (p && p === c.port)) errs.push("preview ports must be 0-65535 and differ from port");
	for (const w of c.watch) if (!w.dir || !w.label) errs.push("every watch entry needs dir and label");
	for (const a of c.actions) if (!/^[a-z0-9-]{1,40}$/.test(a.id) || !a.command) errs.push(`action "${a.id}" needs an id (a-z, 0-9, -) and a command`);
	if (errs.length) throw new Error(`config.json: ${errs.join("; ")}`);
	return c;
}

export function loadConfig(): Config {
	fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
	const user = readJson<Partial<Config>>(CONFIG_FILE);
	if (!user) {
		const fresh = defaultConfig();
		writeJsonAtomic(CONFIG_FILE, fresh, true); // may later hold relay tokens and API keys
		return fresh;
	}
	return validate(mergeConfig(defaultConfig(), user));
}

export function saveConfig(c: Config): void {
	writeJsonAtomic(CONFIG_FILE, c, true);
}

let stateCache: State | undefined;

export function loadState(): State {
	if (stateCache) return stateCache;
	const s = readJson<Partial<State>>(STATE_FILE) ?? {};
	stateCache = {
		devices: s.devices ?? [],
		push: s.push ?? [],
		vapid: s.vapid,
		followed: s.followed ?? [],
		recentCwds: s.recentCwds ?? [],
		deckSessions: s.deckSessions ?? [],
		settings: s.settings,
		gitlab: s.gitlab,
		github: s.github,
		sessionMeta: s.sessionMeta ?? {},
		worktrees: s.worktrees ?? {},
		seen: s.seen ?? {},
		seenSince: s.seenSince ?? Date.now(),
	};
	return stateCache;
}

let saveTimer: NodeJS.Timeout | undefined;

/** Debounced: many small changes (lastSeen) collapse into one write. */
export function saveState(now = false): void {
	if (!stateCache) return;
	clearTimeout(saveTimer);
	const write = () => writeJsonAtomic(STATE_FILE, stateCache, true);
	if (now) write();
	else saveTimer = setTimeout(write, 500);
}

export function flushState(): void {
	if (saveTimer) {
		clearTimeout(saveTimer);
		saveState(true);
	}
}

export function settings(config: Config): Settings {
	const s = loadState().settings ?? {};
	return { ...config.defaults, ...s, notify: { ...config.defaults.notify, ...s.notify } };
}

export const paths = { home: HOME, config: CONFIG_FILE, state: STATE_FILE };
