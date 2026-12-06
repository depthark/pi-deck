// What GitLab and GitHub share: OAuth 2 login (authorization code + PKCE, one-time state), token
// storage in state.json, serialized refresh, authenticated API calls, and the checks that keep a
// token on its own host. Each install registers its own OAuth application, because pi-deck answers
// on a different address for everyone. The browser only ever sees the user name.
import crypto from "node:crypto";
import type { ForgeId, ForgeStatus, RemoteOwner, RemoteProject } from "../shared/protocol.ts";
import { type ForgeState, loadState, saveState } from "./config.ts";

const PENDING_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 5 * 60_000;

export class ForgeError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export type Visibility = "private" | "internal" | "public";
export type Project = RemoteProject & { httpUrl: string };

/** What the routes and git.ts use, whichever forge it is. */
export interface Forge {
	id: ForgeId;
	label: string;
	client: OAuthClient;
	projects(q?: string): Promise<RemoteProject[]>;
	project(id: number): Promise<Project>;
	owners(): Promise<RemoteOwner[]>;
	createProject(o: { name: string; owner?: string; visibility: Visibility; defaultBranch: string }): Promise<Project>;
}

export interface OAuthSpec {
	id: ForgeId;
	label: string;
	defaultBase: string;
	scope: string;
	authorizePath: string;
	tokenPath: string;
	/** Accept header for API calls. */
	accept: string;
	/** GitHub needs a client secret for the code exchange; GitLab takes PKCE alone. */
	needsSecret: boolean;
	apiBase(base: string): string;
	/** Who logged in, from the API with a fresh token. */
	user(call: (pathname: string) => Promise<any>): Promise<{ id: number; username: string; name: string }>;
	/** Best effort: the token dies on the forge's side too. */
	revoke(s: ForgeState, token: string): Promise<unknown>;
	/** git's user name for HTTPS with the token as password. */
	gitUser(s: ForgeState): string;
	/** Message from an error answer of the API. */
	errorMessage(j: any): string | undefined;
}

/** https://host[:port][/prefix] without a trailing slash. Plain http only for loopback (tests, local instances). */
export function normalizeBase(raw: string, label: string): string {
	let u: URL;
	try {
		u = new URL(raw.trim());
	} catch {
		throw new ForgeError(400, `Enter the ${label} address, e.g. https://${label.toLowerCase()}.com.`);
	}
	const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
	if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new ForgeError(400, `${label} must be reached over https.`);
	if (u.username || u.password || u.search || u.hash) throw new ForgeError(400, `Enter only the ${label} address, without a login or query.`);
	return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** Letters, digits, dot, dash, underscore: for folder names and repository paths. */
export function slug(name: string): string {
	return name
		.trim()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^A-Za-z0-9._-]+/g, "-")
		.replace(/^[-.]+|[-.]+$/g, "")
		.slice(0, 80);
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("base64url");

interface TokenResponse {
	access_token: string;
	refresh_token?: string;
	expires_in?: number;
	created_at?: number;
}

interface Pending {
	verifier: string;
	redirectUri: string;
	base: string;
	clientId: string;
	clientSecret?: string;
	created: number;
}

export class OAuthClient {
	readonly spec: OAuthSpec;
	readonly callbackPath: string;
	private pending = new Map<string, Pending>();
	private refreshing: Promise<string> | undefined;

	constructor(spec: OAuthSpec) {
		this.spec = spec;
		this.callbackPath = `/api/git/${spec.id}/callback`;
	}

	private get state(): ForgeState | undefined {
		return loadState()[this.spec.id];
	}

	status(redirectUris: string[]): ForgeStatus {
		const g = this.state;
		return {
			forge: this.spec.id,
			base: g?.base ?? this.spec.defaultBase,
			clientId: g?.clientId,
			needsSecret: this.spec.needsSecret,
			hasSecret: !!g?.clientSecret,
			connected: !!g?.auth,
			user: g?.auth ? { username: g.auth.user.username, name: g.auth.user.name } : undefined,
			redirectUris: redirectUris.map((o) => `${o}${this.callbackPath}`),
			error: g?.error,
		};
	}

	connected = () => !!this.state?.auth;
	baseUrl = () => this.state?.base ?? this.spec.defaultBase;

	// ------------------------------------------------------------ login

	/** Start a login: remember state + PKCE verifier, return the URL to send the browser to.
	 *  Without a new secret, the stored one is used when the application stays the same. */
	authorizeUrl(o: { base: string; clientId: string; clientSecret?: string; redirectUri: string }): string {
		const { label } = this.spec;
		const base = normalizeBase(o.base, label);
		const clientId = o.clientId.trim();
		if (!/^[A-Za-z0-9._-]{8,128}$/.test(clientId)) throw new ForgeError(400, `The ${this.spec.needsSecret ? "Client ID" : "Application ID"} looks wrong. Copy it from the ${label} application page.`);
		const stored = this.state;
		let clientSecret = o.clientSecret?.trim() || undefined;
		if (!clientSecret && stored?.clientId === clientId && stored.base === base) clientSecret = stored.clientSecret;
		if (this.spec.needsSecret && !clientSecret) throw new ForgeError(400, `Paste the Client secret of the ${label} application.`);
		if (clientSecret && !/^[\x21-\x7e]{8,200}$/.test(clientSecret)) throw new ForgeError(400, "The Client secret looks wrong. Copy it again.");

		const now = Date.now();
		for (const [k, p] of this.pending) if (now - p.created > PENDING_TTL_MS) this.pending.delete(k);
		if (this.pending.size > 20) throw new ForgeError(429, "Too many logins in progress. Wait a few minutes.");
		const state = crypto.randomBytes(24).toString("base64url");
		const verifier = crypto.randomBytes(48).toString("base64url");
		this.pending.set(state, { verifier, redirectUri: o.redirectUri, base, clientId, clientSecret, created: now });

		const u = new URL(`${base}${this.spec.authorizePath}`);
		u.search = new URLSearchParams({
			client_id: clientId,
			redirect_uri: o.redirectUri,
			response_type: "code",
			scope: this.spec.scope,
			state,
			code_challenge: sha256(verifier),
			code_challenge_method: "S256",
		}).toString();
		return u.toString();
	}

	private async tokenRequest(base: string, params: Record<string, string | undefined>): Promise<TokenResponse> {
		const { label } = this.spec;
		const body = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined));
		let res: Response;
		try {
			res = await fetch(`${base}${this.spec.tokenPath}`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
				body,
				signal: AbortSignal.timeout(15_000),
			});
		} catch (e) {
			throw new ForgeError(502, `${label} is not reachable: ${(e as Error).message}`);
		}
		const j: any = await res.json().catch(() => ({}));
		// GitHub answers errors with 200 and an `error` field.
		if (!res.ok || j.error || typeof j.access_token !== "string") {
			const rejected = res.ok || res.status === 400 || res.status === 401;
			throw new ForgeError(rejected ? 401 : 502, j.error_description ?? j.error ?? `${label} answered ${res.status}.`);
		}
		return j;
	}

	private static expiry(t: TokenResponse): number | undefined {
		if (!t.expires_in) return undefined;
		return (t.created_at ? t.created_at * 1000 : Date.now()) + t.expires_in * 1000;
	}

	/** Finish a login from the callback. Throws with a message for the user on any problem. */
	async completeLogin(state: string, code: string): Promise<void> {
		const p = this.pending.get(state);
		this.pending.delete(state);
		if (!p || Date.now() - p.created > PENDING_TTL_MS) throw new ForgeError(400, "This login expired or was already used. Start it again from Settings.");
		const t = await this.tokenRequest(p.base, {
			client_id: p.clientId,
			client_secret: p.clientSecret,
			code,
			grant_type: "authorization_code",
			redirect_uri: p.redirectUri,
			code_verifier: p.verifier,
		});
		const user = await this.spec.user((pathname) => this.call(p.base, t.access_token, pathname));
		loadState()[this.spec.id] = {
			base: p.base,
			clientId: p.clientId,
			clientSecret: p.clientSecret,
			auth: { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: OAuthClient.expiry(t), redirectUri: p.redirectUri, verifier: p.verifier, user },
		};
		saveState(true);
	}

	/** Drop the login; the application (and its secret) stays for the next connect. */
	async disconnect(): Promise<void> {
		const g = this.state;
		if (!g?.auth) return;
		const { accessToken } = g.auth;
		g.auth = undefined;
		g.error = undefined;
		saveState(true);
		await this.spec.revoke(g, accessToken).catch(() => {});
	}

	// ------------------------------------------------------------ tokens

	/** A valid access token, refreshed when it is about to expire. Refreshes never run twice at once,
	 *  because refresh tokens rotate and a second refresh would use a dead one. */
	async accessToken(force = false): Promise<string> {
		const g = this.state;
		if (!g?.auth) throw new ForgeError(409, `${this.spec.label} is not connected. Connect it in Settings.`);
		const a = g.auth;
		const fresh = a.expiresAt === undefined || a.expiresAt - Date.now() > REFRESH_MARGIN_MS;
		if (!a.refreshToken || (!force && fresh)) return a.accessToken;
		this.refreshing ??= this.refresh(g).finally(() => (this.refreshing = undefined));
		return this.refreshing;
	}

	private async refresh(g: ForgeState): Promise<string> {
		const a = g.auth!;
		try {
			const t = await this.tokenRequest(g.base, {
				client_id: g.clientId,
				client_secret: g.clientSecret,
				refresh_token: a.refreshToken,
				grant_type: "refresh_token",
				redirect_uri: a.redirectUri,
				code_verifier: a.verifier,
			});
			a.accessToken = t.access_token;
			a.refreshToken = t.refresh_token ?? a.refreshToken;
			a.expiresAt = OAuthClient.expiry(t);
			g.error = undefined;
			saveState(true);
			return a.accessToken;
		} catch (e) {
			if (e instanceof ForgeError && e.status === 401) throw this.loginEnded(g);
			throw e;
		}
	}

	private loginEnded(g: ForgeState): ForgeError {
		g.auth = undefined;
		g.error = `${this.spec.label} ended the login (revoked or expired). Connect it again.`;
		saveState(true);
		return new ForgeError(409, g.error);
	}

	// ------------------------------------------------------------ API

	private async call(base: string, token: string, pathname: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
		const { label } = this.spec;
		let res: Response;
		try {
			res = await fetch(`${this.spec.apiBase(base)}${pathname}`, {
				method: init.method ?? "GET",
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: this.spec.accept,
					"User-Agent": "pi-deck",
					...(init.body ? { "Content-Type": "application/json" } : {}),
				},
				body: init.body ? JSON.stringify(init.body) : undefined,
				signal: AbortSignal.timeout(20_000),
			});
		} catch (e) {
			throw new ForgeError(502, `${label} is not reachable: ${(e as Error).message}`);
		}
		const j: any = await res.json().catch(() => ({}));
		if (!res.ok) throw new ForgeError(res.status, this.spec.errorMessage(j) ?? `${label} answered ${res.status}.`);
		return j;
	}

	/** Authenticated API call. A 401 forces one refresh and a retry; without a refresh token the
	 *  login is over. */
	async api(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
		const base = this.baseUrl();
		try {
			return await this.call(base, await this.accessToken(), pathname, init);
		} catch (e) {
			if (!(e instanceof ForgeError) || e.status !== 401) throw e;
			const g = this.state;
			if (g?.auth && !g.auth.refreshToken) throw this.loginEnded(g);
			return this.call(base, await this.accessToken(true), pathname, init);
		}
	}

	/** Clone URLs must point at the connected instance, so the token is never offered elsewhere. */
	cloneUrl(raw: unknown): string {
		const { label } = this.spec;
		const base = new URL(this.baseUrl());
		let u: URL;
		try {
			u = new URL(String(raw));
		} catch {
			throw new ForgeError(502, `${label} returned no clone URL.`);
		}
		if (u.origin !== base.origin) throw new ForgeError(502, `${label} returned a clone URL on another host (${u.host}).`);
		return u.toString();
	}

	/** The origin git sends credentials for: credential.<origin>.helper. */
	gitOrigin = () => new URL(this.baseUrl()).origin;

	/** Username and token for git, only for URLs on the connected instance. */
	async gitCredential(protocol: string, host: string): Promise<{ username: string; password: string } | null> {
		const g = this.state;
		if (!g?.auth) return null;
		const base = new URL(g.base);
		if (`${protocol}:` !== base.protocol || host.toLowerCase() !== base.host.toLowerCase()) return null;
		const password = await this.accessToken();
		return { username: this.spec.gitUser(g), password };
	}
}
