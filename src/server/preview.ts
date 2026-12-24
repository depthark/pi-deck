// The app the agent is building, seen from the phone or next to the chat. A second listener passes
// requests on to one dev server on this machine. It has an origin of its own (another port), because
// a page on pi-deck's origin could do everything pi-deck can. The page gets no pi-deck cookie, and
// only a paired device gets the page. Which port is shown is chosen in pi-deck with a one-time
// ticket, so a previewed page cannot point the preview at another program.
import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { authenticate, checkOrigin, COOKIE, isLoopbackHost, parseCookies, sameOrigin } from "./auth.ts";
import type { Config } from "./config.ts";

export const PREVIEW_COOKIE = "pi_deck_preview";
const OPEN = "/__pi-deck/open";
const TICKET_MS = 60_000;
const MAX_TARGETS = 100;

export class PreviewError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/** Loopback port of the preview: two above pi-deck's own unless set. */
export const previewPort = (c: Config): number => (c.preview && c.preview.port) || c.port + 2;

interface Target {
	deviceId: string;
	port: number;
}
const tickets = new Map<string, Target & { path: string; expires: number }>();
const targets = new Map<string, Target>();
let listening = false;
export const previewOn = () => listening;

/** The preview's origin for the address this browser uses, or undefined when it has none. */
export function previewOrigin(req: http.IncomingMessage, config: Config): string | undefined {
	if (!config.preview) return undefined;
	const host = String(req.headers.host ?? "");
	const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!;
	if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i.test(name)) return undefined;
	if (isLoopbackHost(req)) return `http://${name}:${previewPort(config)}`;
	return config.preview.httpsPort ? `https://${name}:${config.preview.httpsPort}` : undefined;
}

/** Where on loopback a port answers; dev servers often listen on ::1 only. */
export async function reachable(port: number): Promise<string | undefined> {
	for (const host of ["127.0.0.1", "::1"]) {
		const ok = await new Promise<boolean>((resolve) => {
			const s = net.connect({ host, port });
			const done = (v: boolean) => (s.destroy(), resolve(v));
			s.setTimeout(1000, () => done(false));
			s.once("connect", () => done(true));
			s.once("error", () => done(false));
		});
		if (ok) return host;
	}
	return undefined;
}

/** A one-time address that shows `port` in this device's preview. */
export async function openPreview(req: http.IncomingMessage, config: Config, deviceId: string, port: unknown, path: unknown): Promise<{ url: string; origin: string }> {
	if (!listening || !config.preview) throw new PreviewError(409, "The preview is off. See the pi-deck log, or preview in config.json.");
	if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535) throw new PreviewError(400, "Choose a port between 1 and 65535.");
	if (port === config.port || port === previewPort(config)) throw new PreviewError(400, "That is pi-deck itself.");
	const origin = previewOrigin(req, config);
	if (!origin) throw new PreviewError(409, 'The preview is not published to your phone yet. Run "pi-deck remote enable" on the computer once more.');
	if (!(await reachable(port as number))) throw new PreviewError(404, `Nothing answers on port ${port}. Is the server running?`);
	const now = Date.now();
	for (const [k, t] of tickets) if (t.expires < now) tickets.delete(k);
	const ticket = crypto.randomBytes(24).toString("base64url");
	tickets.set(ticket, { deviceId, port: port as number, path: cleanPath(path), expires: now + TICKET_MS });
	return { url: `${origin}${OPEN}?ticket=${ticket}`, origin };
}

/** A path on the previewed app; never another site. */
export function cleanPath(p: unknown): string {
	if (typeof p !== "string" || !p.startsWith("/") || p.length > 2000) return "/";
	try {
		const u = new URL(p, "http://preview.invalid");
		return u.host === "preview.invalid" ? u.pathname.replace(/^\/{2,}/, "/") + u.search + u.hash : "/";
	} catch {
		return "/";
	}
}

function page(res: http.ServerResponse, status: number, text: string): void {
	const safe = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
	res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
	res.end(`<!doctype html><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Preview</title><body style="font:16px system-ui;display:grid;place-items:center;min-height:90vh;margin:0 24px;text-align:center"><p>${safe}</p>`);
}

/** Request headers for the dev server: as if asked on localhost, without anything of pi-deck's. */
export function forwardHeaders(req: http.IncomingMessage, port: number): http.OutgoingHttpHeaders {
	const out: http.OutgoingHttpHeaders = {};
	for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith("tailscale-") && !k.startsWith("x-forwarded-") && k !== "forwarded") out[k] = v;
	const local = `localhost:${port}`;
	const host = String(req.headers.host);
	const cookies = String(req.headers.cookie ?? "")
		.split(";")
		.map((c) => c.trim())
		.filter((c) => c && !isOurs(c));
	if (cookies.length) out.cookie = cookies.join("; ");
	else delete out.cookie;
	out.host = local;
	for (const h of ["origin", "referer"] as const) {
		const v = req.headers[h];
		if (typeof v !== "string") continue;
		try {
			const u = new URL(v);
			if (u.host === host) out[h] = `http://${local}${h === "origin" ? "" : u.pathname + u.search}`;
			else if (h === "referer") delete out[h];
		} catch {
			delete out[h];
		}
	}
	return out;
}

const isOurs = (cookie: string) => [COOKIE, PREVIEW_COOKIE].includes(cookie.split("=")[0]!.trim());

/** Response headers for the browser: may be framed by pi-deck, and cannot touch its cookies. */
export function backHeaders(h: http.IncomingHttpHeaders, port: number, framers: string): http.OutgoingHttpHeaders {
	const out: http.OutgoingHttpHeaders = { ...h };
	// Hop-by-hop fields are Node's to set; HSTS would stick to the whole host name.
	for (const k of ["x-frame-options", "strict-transport-security", "clear-site-data", "connection", "keep-alive", "transfer-encoding"]) delete out[k];
	const csp = String(h["content-security-policy"] ?? "")
		.split(",")
		.map((p) => p.split(";").filter((d) => !/^\s*frame-ancestors\b/i.test(d)).join(";").trim())
		.filter(Boolean);
	out["content-security-policy"] = [...csp, `frame-ancestors ${framers}`] as unknown as string;
	if (h["set-cookie"]) out["set-cookie"] = h["set-cookie"].filter((c) => !isOurs(c)).map((c) => c.replace(/;\s*domain=[^;]*/gi, ""));
	if (h.location) out.location = h.location.replace(new RegExp(`^https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=/|$)`, "i"), "") || "/";
	return out;
}

/** The device's chosen target, once Host, Tailscale login and pairing are checked. */
function targetOf(req: http.IncomingMessage): Target | undefined {
	const t = targets.get(parseCookies(req.headers.cookie)[PREVIEW_COOKIE] ?? "");
	return t && authenticate(req)?.id === t.deviceId ? t : undefined;
}

export function createPreview(config: Config): http.Server {
	const mainOrigins = (req: http.IncomingMessage) => {
		const name = String(req.headers.host).replace(/:\d+$/, "");
		return isLoopbackHost(req) ? `http://${name}:${config.port}` : `https://${name}`;
	};

	const server = http.createServer(async (req, res) => {
		try {
			const rejected = checkOrigin(req, config);
			if (rejected) return page(res, rejected.status, rejected.reason);
			const url = new URL(req.url ?? "/", "http://preview.invalid");
			if (url.pathname === OPEN) {
				const id = url.searchParams.get("ticket") ?? "";
				const t = tickets.get(id);
				tickets.delete(id);
				const device = authenticate(req);
				if (!t || t.expires < Date.now() || device?.id !== t.deviceId) return page(res, 403, "This preview link was used or is too old. Open the preview again in pi-deck.");
				const before = targetOf(req);
				const key = crypto.randomBytes(24).toString("base64url");
				targets.delete(parseCookies(req.headers.cookie)[PREVIEW_COOKIE] ?? "");
				if (targets.size >= MAX_TARGETS) targets.delete(targets.keys().next().value!);
				targets.set(key, { deviceId: t.deviceId, port: t.port });
				res.writeHead(302, {
					Location: t.path,
					"Cache-Control": "no-store",
					"Set-Cookie": `${PREVIEW_COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict${isLoopbackHost(req) ? "" : "; Secure"}`,
					// Every app shares this origin: what the last one stored is not the next one's business.
					...(before?.port !== t.port ? { "Clear-Site-Data": '"storage"' } : {}),
				});
				return void res.end();
			}
			const t = targetOf(req);
			if (!t) return page(res, 403, "Open the preview from pi-deck.");
			// A service worker would outlive this app and answer for the next one shown here.
			if (req.headers["service-worker"]) return page(res, 403, "Service workers are off in the preview.");
			const host = await reachable(t.port);
			if (!host) return page(res, 502, `Nothing answers on port ${t.port}. Start the server again, then reload.`);
			const up = http.request({ host, port: t.port, method: req.method, path: req.url, headers: forwardHeaders(req, t.port) }, (r) => {
				res.writeHead(r.statusCode ?? 502, backHeaders(r.headers, t.port, mainOrigins(req)));
				r.pipe(res);
				r.on("error", () => res.destroy());
			});
			up.on("error", (e) => (res.headersSent ? res.destroy() : page(res, 502, `The server on port ${t.port} did not answer: ${e.message}`)));
			res.on("close", () => up.destroy());
			req.pipe(up);
		} catch (e) {
			console.error("[preview]", e);
			if (!res.headersSent) page(res, 500, "The preview failed. See the pi-deck log.");
		}
	});

	// Hot reload and the app's own sockets.
	server.on("upgrade", (req, socket: Duplex, head) => {
		socket.on("error", () => socket.destroy());
		const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
		const t = !checkOrigin(req, config) && sameOrigin(req) ? targetOf(req) : undefined;
		if (!t) return void refuse("403 Forbidden");
		void reachable(t.port).then((host) => {
			if (!host) return void refuse("502 Bad Gateway");
			const up = http.request({ host, port: t.port, path: req.url, headers: forwardHeaders(req, t.port) });
			up.on("upgrade", (r, s, h) => {
				const lines = [`HTTP/1.1 101 ${r.statusMessage ?? "Switching Protocols"}`];
				for (let i = 0; i < r.rawHeaders.length; i += 2) if (!/^set-cookie$/i.test(r.rawHeaders[i]!)) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}`);
				socket.write(`${lines.join("\r\n")}\r\n\r\n`);
				if (h.length) socket.write(h);
				if (head.length) s.write(head);
				s.on("error", () => socket.destroy());
				s.on("close", () => socket.destroy());
				socket.on("close", () => s.destroy());
				s.pipe(socket).pipe(s);
			});
			up.on("response", (r) => (r.resume(), refuse(`${r.statusCode} ${r.statusMessage}`)));
			up.on("error", () => refuse("502 Bad Gateway"));
			up.end();
		});
	});

	server.headersTimeout = 30_000;
	server.on("listening", () => (listening = true));
	server.on("close", () => (listening = false));
	return server;
}

/** Starts the preview next to the server. pi-deck works without it when its port is taken. */
export function startPreview(config: Config): http.Server | undefined {
	if (!config.preview) return undefined;
	const server = createPreview(config);
	server.on("error", (e: NodeJS.ErrnoException) => {
		if (!listening) console.error(`The preview is off: ${e.code === "EADDRINUSE" ? `port ${previewPort(config)} is in use (preview.port in config.json changes it)` : e.message}`);
	});
	server.listen(previewPort(config), config.host);
	return server;
}
