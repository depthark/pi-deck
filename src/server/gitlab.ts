// GitLab over OAuth 2 (authorization code + PKCE, no client secret). Each install registers its
// own GitLab application, because pi-deck answers on a different address for everyone.
// Tokens stay in state.json (owner-only); the browser only ever sees the user name.
import crypto from "node:crypto";
import type { GitLabNamespace, GitLabProject, GitLabStatus } from "../shared/protocol.ts";
import { type GitLabState, loadState, saveState } from "./config.ts";

export const DEFAULT_BASE = "https://gitlab.com";
export const CALLBACK_PATH = "/api/git/gitlab/callback";
const SCOPE = "api";
const PENDING_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 5 * 60_000;

export class GitLabError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/** https://host[:port][/prefix] without a trailing slash. Plain http only for loopback (tests, local instances). */
export function normalizeBase(raw: string): string {
	let u: URL;
	try {
		u = new URL(raw.trim());
	} catch {
		throw new GitLabError(400, "Enter the GitLab address, e.g. https://gitlab.com.");
	}
	const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
	if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new GitLabError(400, "GitLab must be reached over https.");
	if (u.username || u.password || u.search || u.hash) throw new GitLabError(400, "Enter only the GitLab address, without a login or query.");
	return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("base64url");

export function status(redirectUris: string[]): GitLabStatus {
	const g = loadState().gitlab;
	return {
		base: g?.base ?? DEFAULT_BASE,
		clientId: g?.clientId,
		connected: !!g?.auth,
		user: g?.auth ? { username: g.auth.user.username, name: g.auth.user.name } : undefined,
		redirectUris,
		error: g?.error,
	};
}

export const connected = () => !!loadState().gitlab?.auth;
export const baseUrl = () => loadState().gitlab?.base ?? DEFAULT_BASE;

// ---------------------------------------------------------------- login

interface Pending {
	verifier: string;
	redirectUri: string;
	base: string;
	clientId: string;
	created: number;
}
const pending = new Map<string, Pending>();

/** Start a login: remember state + PKCE verifier, return the GitLab URL to send the browser to. */
export function authorizeUrl(baseRaw: string, clientIdRaw: string, redirectUri: string): string {
	const base = normalizeBase(baseRaw);
	const clientId = clientIdRaw.trim();
	if (!/^[A-Za-z0-9_-]{8,128}$/.test(clientId)) throw new GitLabError(400, "The Application ID looks wrong. Copy it from the GitLab application page.");
	const now = Date.now();
	for (const [k, p] of pending) if (now - p.created > PENDING_TTL_MS) pending.delete(k);
	if (pending.size > 20) throw new GitLabError(429, "Too many logins in progress. Wait a few minutes.");

	const state = crypto.randomBytes(24).toString("base64url");
	const verifier = crypto.randomBytes(48).toString("base64url");
	pending.set(state, { verifier, redirectUri, base, clientId, created: now });

	const u = new URL(`${base}/oauth/authorize`);
	u.search = new URLSearchParams({
		client_id: clientId,
		redirect_uri: redirectUri,
		response_type: "code",
		scope: SCOPE,
		state,
		code_challenge: sha256(verifier),
		code_challenge_method: "S256",
	}).toString();
	return u.toString();
}

interface TokenResponse {
	access_token: string;
	refresh_token: string;
	expires_in?: number;
	created_at?: number;
}

async function tokenRequest(base: string, params: Record<string, string>): Promise<TokenResponse> {
	let res: Response;
	try {
		res = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
			body: new URLSearchParams(params),
			signal: AbortSignal.timeout(15_000),
		});
	} catch (e) {
		throw new GitLabError(502, `GitLab is not reachable: ${(e as Error).message}`);
	}
	const j: any = await res.json().catch(() => ({}));
	if (!res.ok || typeof j.access_token !== "string") {
		throw new GitLabError(res.status === 400 || res.status === 401 ? 401 : 502, j.error_description ?? j.error ?? `GitLab answered ${res.status}.`);
	}
	return j;
}

const expiry = (t: TokenResponse) => (t.created_at ? t.created_at * 1000 : Date.now()) + (t.expires_in ?? 7200) * 1000;

/** Finish a login from the callback. Throws with a message for the user on any problem. */
export async function completeLogin(state: string, code: string): Promise<void> {
	const p = pending.get(state);
	pending.delete(state);
	if (!p || Date.now() - p.created > PENDING_TTL_MS) throw new GitLabError(400, "This login expired or was already used. Start it again from Settings.");
	const t = await tokenRequest(p.base, {
		client_id: p.clientId,
		code,
		grant_type: "authorization_code",
		redirect_uri: p.redirectUri,
		code_verifier: p.verifier,
	});
	const user: any = await call(p.base, t.access_token, "/user");
	const st = loadState();
	st.gitlab = {
		base: p.base,
		clientId: p.clientId,
		auth: {
			accessToken: t.access_token,
			refreshToken: t.refresh_token,
			expiresAt: expiry(t),
			redirectUri: p.redirectUri,
			verifier: p.verifier,
			user: { id: Number(user.id), username: String(user.username), name: String(user.name ?? user.username) },
		},
	};
	saveState(true);
}

export async function disconnect(): Promise<void> {
	const g = loadState().gitlab;
	if (!g?.auth) return;
	const { accessToken } = g.auth;
	g.auth = undefined;
	g.error = undefined;
	saveState(true);
	// Best effort: the token dies on GitLab's side too.
	await fetch(`${g.base}/oauth/revoke`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ client_id: g.clientId, token: accessToken }),
		signal: AbortSignal.timeout(5000),
	}).catch(() => {});
}

// ---------------------------------------------------------------- tokens

let refreshing: Promise<string> | undefined;

/** A valid access token, refreshed when it is about to expire. Refreshes never run twice at once,
 *  because GitLab rotates the refresh token and a second refresh would use a dead one. */
export async function accessToken(force = false): Promise<string> {
	const g = loadState().gitlab;
	if (!g?.auth) throw new GitLabError(409, "GitLab is not connected. Connect it in Settings.");
	if (!force && g.auth.expiresAt - Date.now() > REFRESH_MARGIN_MS) return g.auth.accessToken;
	refreshing ??= refresh(g).finally(() => (refreshing = undefined));
	return refreshing;
}

async function refresh(g: GitLabState): Promise<string> {
	const a = g.auth!;
	try {
		const t = await tokenRequest(g.base, {
			client_id: g.clientId,
			refresh_token: a.refreshToken,
			grant_type: "refresh_token",
			redirect_uri: a.redirectUri,
			code_verifier: a.verifier,
		});
		a.accessToken = t.access_token;
		a.refreshToken = t.refresh_token ?? a.refreshToken;
		a.expiresAt = expiry(t);
		g.error = undefined;
		saveState(true);
		return a.accessToken;
	} catch (e) {
		if (e instanceof GitLabError && e.status === 401) {
			g.auth = undefined;
			g.error = "GitLab ended the login (revoked or expired). Connect it again.";
			saveState(true);
			throw new GitLabError(409, g.error);
		}
		throw e;
	}
}

// ---------------------------------------------------------------- API

async function call(base: string, token: string, pathname: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
	let res: Response;
	try {
		res = await fetch(`${base}/api/v4${pathname}`, {
			method: init.method ?? "GET",
			headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
			body: init.body ? JSON.stringify(init.body) : undefined,
			signal: AbortSignal.timeout(20_000),
		});
	} catch (e) {
		throw new GitLabError(502, `GitLab is not reachable: ${(e as Error).message}`);
	}
	const j: any = await res.json().catch(() => ({}));
	if (!res.ok) {
		const msg = typeof j.message === "string" ? j.message : j.message ? JSON.stringify(j.message) : j.error ?? `GitLab answered ${res.status}.`;
		throw new GitLabError(res.status, msg);
	}
	return j;
}

/** Authenticated API call; a 401 forces one refresh and a retry. */
export async function api(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
	const base = baseUrl();
	try {
		return await call(base, await accessToken(), pathname, init);
	} catch (e) {
		if (!(e instanceof GitLabError) || e.status !== 401) throw e;
		return call(base, await accessToken(true), pathname, init);
	}
}

const toProject = (p: any): GitLabProject => ({
	id: Number(p.id),
	name: String(p.name),
	path: String(p.path),
	pathWithNamespace: String(p.path_with_namespace),
	webUrl: String(p.web_url),
	visibility: String(p.visibility ?? "private"),
	lastActivity: String(p.last_activity_at ?? ""),
});

export async function projects(q?: string): Promise<GitLabProject[]> {
	const params = new URLSearchParams({ membership: "true", simple: "true", order_by: "last_activity_at", per_page: "40", archived: "false" });
	if (q) params.set("search", q.slice(0, 100));
	const list = await api(`/projects?${params}`);
	return Array.isArray(list) ? list.map(toProject) : [];
}

/** The project with its clone URL, checked to live on the connected instance. */
export async function project(id: number): Promise<GitLabProject & { httpUrl: string; defaultBranch?: string }> {
	if (!Number.isInteger(id) || id <= 0) throw new GitLabError(400, "Unknown project.");
	const p = await api(`/projects/${id}`);
	return { ...toProject(p), httpUrl: cloneUrl(p.http_url_to_repo), defaultBranch: p.default_branch ?? undefined };
}

/** Namespaces the user can create projects in: their own and their groups. */
export async function namespaces(): Promise<GitLabNamespace[]> {
	const list = await api("/namespaces?per_page=100");
	return (Array.isArray(list) ? list : []).map((n: any) => ({ id: Number(n.id), name: String(n.name), fullPath: String(n.full_path), kind: n.kind === "user" ? "user" : "group" }));
}

export async function createProject(o: { name: string; path: string; namespaceId?: number; visibility: "private" | "internal" | "public"; defaultBranch: string }) {
	const p = await api("/projects", {
		method: "POST",
		body: { name: o.name, path: o.path, namespace_id: o.namespaceId, visibility: o.visibility, initialize_with_readme: false, default_branch: o.defaultBranch },
	});
	return { ...toProject(p), httpUrl: cloneUrl(p.http_url_to_repo) };
}

/** Clone URLs must point at the connected instance, so the token is never offered elsewhere. */
function cloneUrl(raw: unknown): string {
	const base = new URL(baseUrl());
	let u: URL;
	try {
		u = new URL(String(raw));
	} catch {
		throw new GitLabError(502, "GitLab returned no clone URL.");
	}
	if (u.origin !== base.origin) throw new GitLabError(502, `GitLab returned a clone URL on another host (${u.host}).`);
	return u.toString();
}

/** Username and token for git, only for URLs on the connected instance. */
export async function gitCredential(protocol: string, host: string): Promise<{ username: string; password: string } | null> {
	const g = loadState().gitlab;
	if (!g?.auth) return null;
	const base = new URL(g.base);
	if (`${protocol}:` !== base.protocol || host.toLowerCase() !== base.host.toLowerCase()) return null;
	return { username: "oauth2", password: await accessToken() };
}
