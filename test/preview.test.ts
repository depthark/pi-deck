// The preview proxy: who gets in, what the previewed app sees, and what it cannot do.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";

process.env.PI_DECK_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-preview-"));
const auth = await import("../src/server/auth.ts");
const { loadConfig } = await import("../src/server/config.ts");
const { cleanPath, createPreview, openPreview, previewOrigin } = await import("../src/server/preview.ts");
const ports = await import("../src/server/ports.ts");

const seen: http.IncomingHttpHeaders[] = [];
const app = http.createServer((req, res) => {
	seen.push(req.headers);
	if (req.url === "/away") return void res.writeHead(302, { Location: `http://localhost:${appPort}/login?x=1` }).end();
	res.writeHead(200, {
		"Content-Type": "text/plain",
		"X-Frame-Options": "DENY",
		"Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
		"Set-Cookie": ["theirs=1; Domain=localhost; Path=/", "pi_deck=evil; Path=/"],
	});
	res.end(`hello ${req.url}`);
});
const appWs = new WebSocketServer({ server: app });
appWs.on("connection", (ws, req) => (seen.push(req.headers), ws.on("message", (m) => ws.send(`echo ${m}`))));

const config = { ...loadConfig(), port: 4317, allowedHosts: ["pc.tail.ts.net"], remote: { allowedLogins: ["me@example.com"] } };
let appPort = 0;
let base = "";
let preview: http.Server;
let token = "";
let deviceId = "";
const newDevice = () => auth.pair(auth.newPairCode().code, "Phone", "browser")!;

before(async () => {
	await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
	appPort = (app.address() as AddressInfo).port;
	preview = createPreview(config);
	await new Promise<void>((r) => preview.listen(0, "127.0.0.1", r));
	const p = (preview.address() as AddressInfo).port;
	config.preview = { port: p, httpsPort: 8443 };
	base = `http://127.0.0.1:${p}`;
	const d = newDevice();
	token = d.token;
	deviceId = d.device.id;
});
after(() => {
	for (const c of appWs.clients) c.terminate();
	for (const s of [app, preview]) (s.closeAllConnections(), s.close());
});

const fromMain = (host = "127.0.0.1:4317") => ({ headers: { host }, socket: { remoteAddress: "127.0.0.1" } }) as any;
const get = (url: string, cookie: string, headers: Record<string, string> = {}) => fetch(url, { redirect: "manual", headers: { cookie, ...headers } });
async function open(at = "/"): Promise<string> {
	const { url } = await openPreview(fromMain(), config, deviceId, appPort, at);
	const r = await get(url, `pi_deck=${token}`);
	assert.equal(r.status, 302);
	assert.equal(r.headers.get("location"), at);
	return `pi_deck=${token}; ${r.headers.get("set-cookie")!.split(";")[0]}`;
}

test("a paired device sees the app; the app sees localhost and none of pi-deck's cookies", async () => {
	const cookie = await open("/a?b=1");
	const r = await get(`${base}/a?b=1`, `${cookie}; theirs=1`, { origin: base, referer: `${base}/x`, "tailscale-user-login": "me@example.com" });
	assert.equal(await r.text(), "hello /a?b=1");
	const h = seen.at(-1)!;
	assert.equal(h.host, `localhost:${appPort}`);
	assert.equal(h.origin, `http://localhost:${appPort}`);
	assert.equal(h.referer, `http://localhost:${appPort}/x`);
	assert.equal(h.cookie, "theirs=1");
	assert.equal(h["tailscale-user-login"], undefined);
	assert.equal(r.headers.get("x-frame-options"), null);
	assert.match(r.headers.get("content-security-policy")!, /default-src 'self'.*frame-ancestors http:\/\/127\.0\.0\.1:4317$/);
	assert.deepEqual(r.headers.getSetCookie(), ["theirs=1; Path=/"], "the app cannot replace pi-deck's sign-in");
	assert.equal((await get(`${base}/away`, cookie)).headers.get("location"), "/login?x=1");
});

test("nobody else gets in", async () => {
	const cookie = await open();
	const chosen = cookie.split("; ")[1]!;
	assert.equal((await get(base, "")).status, 403);
	assert.equal((await get(base, `pi_deck=${token}`)).status, 403, "no server chosen");
	assert.equal((await get(base, chosen)).status, 403, "not paired");
	assert.equal((await get(base, `pi_deck=${newDevice().token}; ${chosen}`)).status, 403, "another device's choice");
	const status = (headers: Record<string, string>) =>
		new Promise<number>((r) => http.get(base, { headers: { cookie, ...headers } }, (x) => (x.resume(), r(x.statusCode!))));
	assert.equal(await status({ host: "evil.example" }), 421, "DNS rebinding");
	assert.equal(await status({ host: "pc.tail.ts.net:8443" }), 403, "no Tailscale login");
	assert.equal(await status({ host: "pc.tail.ts.net:8443", "tailscale-user-login": "me@example.com" }), 200);
	assert.equal((await get(`${base}/sw.js`, cookie, { "service-worker": "script" })).status, 403, "a service worker would stay for the next app");
});

test("links to a preview work once and only for the device that asked", async () => {
	const { url } = await openPreview(fromMain(), config, deviceId, appPort, "/");
	assert.equal((await get(url, `pi_deck=${token}`)).status, 302);
	assert.equal((await get(url, `pi_deck=${token}`)).status, 403);
	const other = await openPreview(fromMain(), config, deviceId, appPort, "/");
	assert.equal((await get(other.url, `pi_deck=${newDevice().token}`)).status, 403);
});

test("pi-deck itself, silent ports and other sites cannot be opened", async () => {
	await assert.rejects(openPreview(fromMain(), config, deviceId, 4317, "/"), /pi-deck itself/);
	await assert.rejects(openPreview(fromMain(), config, deviceId, "80", "/"), /port between/);
	const free = http.createServer().listen(0, "127.0.0.1");
	await new Promise((r) => free.once("listening", r));
	const silent = (free.address() as AddressInfo).port;
	await new Promise((r) => free.close(r));
	await assert.rejects(openPreview(fromMain(), config, deviceId, silent, "/"), /Nothing answers/);
	assert.deepEqual(["//evil.example/x", "https://evil.example", "/\\evil.example", "/ok?a=1#b", undefined].map(cleanPath), ["/", "/", "/", "/ok?a=1#b", "/"]);
});

test("the preview's address follows the one pi-deck was opened on", () => {
	assert.equal(previewOrigin(fromMain("localhost:4317"), config), base.replace("127.0.0.1", "localhost"));
	assert.equal(previewOrigin(fromMain("pc.tail.ts.net"), config), "https://pc.tail.ts.net:8443");
	assert.equal(previewOrigin(fromMain("pc.tail.ts.net"), { ...config, preview: { port: 0, httpsPort: 0 } }), undefined);
});

test("WebSockets (hot reload) pass through, from the preview's own page only", async () => {
	const cookie = await open();
	const ws = new WebSocket(base.replace("http", "ws"), { headers: { cookie, origin: base } });
	const answer = await new Promise((resolve, reject) => {
		ws.on("open", () => ws.send("hi"));
		ws.on("message", (m) => resolve(String(m)));
		ws.on("error", reject);
	});
	ws.close();
	assert.equal(answer, "echo hi");
	assert.equal(seen.at(-1)!.origin, `http://localhost:${appPort}`);
	assert.equal(seen.at(-1)!.cookie, undefined);
	const bad = new WebSocket(base.replace("http", "ws"), { headers: { cookie, origin: "https://evil.example" } });
	assert.match(await new Promise((r) => bad.on("error", (e) => r(e.message))), /403/);
});

test("listening ports are read on every system", async () => {
	const win = "  TCP    127.0.0.1:5173    0.0.0.0:0    NASLOUCHÁNÍ    4242\r\n  TCP    [::1]:3000    [::]:0    LISTENING    7\r\n  TCP    127.0.0.1:5173    127.0.0.1:60000    ESTABLISHED    4242\r\n";
	assert.deepEqual([...ports.parseNetstat(win)], [[5173, 4242], [3000, 7]]);
	assert.deepEqual([...ports.parseLsof("p42\nf20\nn127.0.0.1:5173\nn[::1]:5174\np7\nn*:80\n")], [[5173, 42], [5174, 42], [80, 7]]);
	assert.deepEqual([...ports.parseSs('LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=42,fd=20))\nLISTEN 0 5 [::]:80 [::]:*\n')], [[5173, 42], [80, 0]]);
	assert.equal((await ports.listeners()).get(appPort), process.pid);
});

test("servers named in the conversation are offered while they run", async () => {
	const tool = { kind: "tool", id: "t", name: "bash", args: {}, status: "done", output: `Local: http://localhost:\u001b[1m${appPort}\u001b[22m/ and http://127.0.0.1:1`, truncated: false, images: [], ts: 0 } as any;
	assert.deepEqual(ports.mentionedPorts([tool]), [appPort, 1].filter((p) => p > 9));
	assert.deepEqual((await ports.sessionServers("s1", [tool], [])).map((s) => s.port), [appPort]);
	assert.deepEqual(await ports.sessionServers("s1", [tool], [appPort]), []);
});
