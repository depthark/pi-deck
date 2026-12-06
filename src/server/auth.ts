// Who may talk to pi-deck. Three checks on every request:
//  1. Host header is loopback or an allowed name (blocks DNS rebinding).
//  2. Tailscale identity, when the request came through `tailscale serve`, is an allowed login.
//  3. A device token (cookie for browsers, bearer for the CLI) that was paired once.
// State-changing requests additionally need a same-origin Origin and the X-Pi-Deck header (CSRF).
import crypto from "node:crypto";
import type http from "node:http";
import { type Config, type Device, loadState, saveState } from "./config.ts";

export const COOKIE = "pi_deck";
const PAIR_TTL_MS = 10 * 60_000;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("base64url");

function safeEqual(a: string, b: string): boolean {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------------------------------------------------------------- pairing codes

interface PairCode {
	hash: string;
	expires: number;
}
const codes: PairCode[] = [];

/** One-time code, valid 10 minutes. Returned once, kept only as a hash. */
export function newPairCode(): { code: string; expires: number } {
	const bytes = crypto.randomBytes(10);
	let code = "";
	for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
	const expires = Date.now() + PAIR_TTL_MS;
	codes.push({ hash: sha(code), expires });
	return { code, expires };
}

function takePairCode(code: string): boolean {
	const now = Date.now();
	for (let i = codes.length - 1; i >= 0; i--) if (codes[i]!.expires < now) codes.splice(i, 1);
	const h = sha(code.trim().toUpperCase().replace(/[^A-Z0-9]/g, ""));
	const i = codes.findIndex((c) => safeEqual(c.hash, h));
	if (i < 0) return false;
	codes.splice(i, 1);
	return true;
}

// ---------------------------------------------------------------- rate limit (pairing only)

const attempts = new Map<string, number[]>();
export function pairAllowed(ip: string): boolean {
	const now = Date.now();
	const list = (attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
	list.push(now);
	attempts.set(ip, list);
	const total = [...attempts.values()].reduce((n, l) => n + l.filter((t) => now - t < 60_000).length, 0);
	return list.length <= 8 && total <= 30;
}

// ---------------------------------------------------------------- devices

export function pair(code: string, name: string, kind: Device["kind"]): { token: string; device: Device } | null {
	if (!takePairCode(code)) return null;
	const token = crypto.randomBytes(32).toString("base64url");
	const device: Device = {
		id: crypto.randomBytes(8).toString("hex"),
		name: name.slice(0, 60) || "Device",
		hash: sha(token),
		created: Date.now(),
		lastSeen: Date.now(),
		kind,
	};
	loadState().devices.push(device);
	saveState(true);
	return { token, device };
}

/** A token for the local CLI (`pi-deck notify`), created on first start and kept in the state file's directory. */
export function ensureCliToken(read: () => string | undefined, write: (t: string) => void): void {
	const st = loadState();
	const existing = read();
	if (existing && st.devices.some((d) => d.kind === "cli" && safeEqual(d.hash, sha(existing)))) return;
	st.devices = st.devices.filter((d) => d.kind !== "cli");
	const token = crypto.randomBytes(32).toString("base64url");
	st.devices.push({ id: crypto.randomBytes(8).toString("hex"), name: "pi-deck CLI", hash: sha(token), created: Date.now(), lastSeen: Date.now(), kind: "cli" });
	saveState(true);
	write(token);
}

export function deviceForToken(token: string | undefined): Device | undefined {
	if (!token || token.length > 100) return undefined;
	const h = sha(token);
	const d = loadState().devices.find((x) => safeEqual(x.hash, h));
	if (d && Date.now() - d.lastSeen > 60_000) {
		d.lastSeen = Date.now();
		saveState();
	}
	return d;
}

export function revokeDevice(id: string): boolean {
	const st = loadState();
	const before = st.devices.length;
	st.devices = st.devices.filter((d) => d.id !== id);
	st.push = st.push.filter((p) => p.deviceId !== id);
	saveState(true);
	return st.devices.length < before;
}

// ---------------------------------------------------------------- request checks

export function parseCookies(header: string | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	for (const part of (header ?? "").split(";")) {
		const i = part.indexOf("=");
		if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
	}
	return out;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostName(host: string | undefined): string {
	if (!host) return "";
	return host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!.toLowerCase();
}

export function isLoopbackHost(req: http.IncomingMessage): boolean {
	return LOOPBACK.has(hostName(req.headers.host));
}

export type Rejection = { status: number; reason: string };

/** Host and Tailscale identity. Runs before anything else, including static files. */
export function checkOrigin(req: http.IncomingMessage, config: Config): Rejection | null {
	const host = hostName(req.headers.host);
	if (!LOOPBACK.has(host) && !config.allowedHosts.map((h) => h.toLowerCase()).includes(host)) {
		return { status: 421, reason: `Host ${host || "(none)"} is not allowed. Add it to allowedHosts in config.json.` };
	}
	const login = req.headers["tailscale-user-login"];
	const viaTailnet = !LOOPBACK.has(host);
	if (viaTailnet && config.remote.allowedLogins.length) {
		if (typeof login !== "string" || !config.remote.allowedLogins.includes(login.toLowerCase())) {
			return { status: 403, reason: "This Tailscale account is not allowed. Add it to remote.allowedLogins." };
		}
	}
	return null;
}

/** Same-origin check for state changes and the WebSocket upgrade. */
export function sameOrigin(req: http.IncomingMessage): boolean {
	const origin = req.headers.origin;
	if (!origin) return req.headers["sec-fetch-site"] === undefined || req.headers["sec-fetch-site"] === "same-origin";
	try {
		return new URL(origin).host.toLowerCase() === String(req.headers.host).toLowerCase();
	} catch {
		return false;
	}
}

export function authenticate(req: http.IncomingMessage): Device | undefined {
	const auth = req.headers.authorization;
	if (auth?.startsWith("Bearer ")) return deviceForToken(auth.slice(7).trim());
	return deviceForToken(parseCookies(req.headers.cookie)[COOKIE]);
}

export function sessionCookie(token: string, secure: boolean): string {
	const parts = [`${COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${400 * 86400}`];
	if (secure) parts.push("Secure");
	return parts.join("; ");
}
