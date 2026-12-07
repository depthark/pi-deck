// Unit tests for the parts that guard access and shape data. Run: npm test
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.PI_DECK_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-test-"));

const auth = await import("../src/server/auth.ts");
const config = await import("../src/server/config.ts");
const wire = await import("../src/server/wire.ts");
const notify = await import("../src/server/notify.ts");

const req = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: "127.0.0.1" } }) as any;
const cfg = () => config.loadConfig();

test("pairing code works once", () => {
	const { code } = auth.newPairCode();
	const first = auth.pair(code, "Phone", "browser");
	assert.ok(first);
	assert.equal(auth.deviceForToken(first.token)?.name, "Phone");
	assert.equal(auth.pair(code, "Again", "browser"), null);
});

test("pairing code is case and dash insensitive", () => {
	const { code } = auth.newPairCode();
	assert.ok(auth.pair(`${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`, "x", "browser"));
});

test("wrong tokens are rejected", () => {
	assert.equal(auth.deviceForToken("nope"), undefined);
	assert.equal(auth.deviceForToken(undefined), undefined);
	assert.equal(auth.deviceForToken("a".repeat(500)), undefined);
});

test("revoked devices lose access", () => {
	const { code } = auth.newPairCode();
	const p = auth.pair(code, "Old", "browser")!;
	assert.ok(auth.revokeDevice(p.device.id));
	assert.equal(auth.deviceForToken(p.token), undefined);
});

test("unknown Host headers are refused (DNS rebinding)", () => {
	assert.equal(auth.checkOrigin(req({ host: "127.0.0.1:4317" }), cfg()), null);
	assert.equal(auth.checkOrigin(req({ host: "localhost:4317" }), cfg()), null);
	assert.equal(auth.checkOrigin(req({ host: "evil.example:4317" }), cfg())?.status, 421);
});

test("tailnet requests need an allowed Tailscale login", () => {
	const c = { ...cfg(), allowedHosts: ["pc.tail.ts.net"], remote: { allowedLogins: ["me@example.com"] } };
	assert.equal(auth.checkOrigin(req({ host: "pc.tail.ts.net", "tailscale-user-login": "me@example.com" }), c), null);
	assert.equal(auth.checkOrigin(req({ host: "pc.tail.ts.net", "tailscale-user-login": "other@example.com" }), c)?.status, 403);
	assert.equal(auth.checkOrigin(req({ host: "pc.tail.ts.net" }), c)?.status, 403);
});

test("cross-origin requests are detected", () => {
	assert.equal(auth.sameOrigin(req({ host: "localhost:4317", origin: "http://localhost:4317" })), true);
	assert.equal(auth.sameOrigin(req({ host: "localhost:4317", origin: "https://evil.example" })), false);
	assert.equal(auth.sameOrigin(req({ host: "localhost:4317", "sec-fetch-site": "cross-site" })), false);
	assert.equal(auth.sameOrigin(req({ host: "localhost:4317" })), true); // CLI: no Origin header
});

test("pairing attempts are rate limited", () => {
	let allowed = 0;
	for (let i = 0; i < 20; i++) if (auth.pairAllowed("10.0.0.9")) allowed++;
	assert.equal(allowed, 8);
});

test("config refuses a non-loopback bind", () => {
	fs.writeFileSync(config.paths.config, JSON.stringify({ host: "0.0.0.0" }));
	assert.throws(() => config.loadConfig(), /not loopback/);
	fs.writeFileSync(config.paths.config, JSON.stringify({}));
	assert.equal(config.loadConfig().host, "127.0.0.1");
});

test("tool results update the tool call item", () => {
	const list = new wire.ItemList();
	list.apply({ role: "assistant", content: [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } }], stopReason: "toolUse", timestamp: 1 }, "a1");
	assert.equal(list.get("t1")?.kind, "tool");
	list.apply({ role: "toolResult", toolCallId: "t1", toolName: "bash", content: [{ type: "text", text: "file.txt" }], isError: false, timestamp: 2 }, "r1");
	const t = list.get("t1");
	assert.ok(t?.kind === "tool");
	assert.equal(t.status, "done");
	assert.equal(t.output, "file.txt");
	assert.deepEqual(t.args, { command: "ls" });
	assert.equal(list.items.length, 2);
});

test("denied tool calls are marked blocked", () => {
	const list = new wire.ItemList();
	list.apply({ role: "toolResult", toolCallId: "t9", toolName: "bash", content: [{ type: "text", text: wire.DENIED }], isError: true, timestamp: 1 }, "r");
	const t = list.get("t9");
	assert.ok(t?.kind === "tool" && t.status === "blocked");
});

test("long tool output is clipped with head and tail", () => {
	const out = wire.clip("a".repeat(30_000) + "END", 1000);
	assert.ok(out.truncated);
	assert.ok(out.text.endsWith("END"));
	assert.ok(out.text.length < 1200);
});

test("push subscriptions only go to known push services", () => {
	const keys = { p256dh: "x", auth: "y" };
	assert.match(notify.addSubscription("d", { endpoint: "https://evil.example/hook", keys }) ?? "", /Unknown push service/);
	assert.match(notify.addSubscription("d", { endpoint: "http://web.push.apple.com/x", keys }) ?? "", /https/);
	assert.equal(notify.addSubscription("d", { endpoint: "https://web.push.apple.com/abc", keys }), null);
	assert.equal(notify.addSubscription("d", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys }), null);
});

test("pictures in tool output become chat images; base64 is taken out of the text", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-img-"));
	const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b80000000049454e44ae426082", "hex");
	fs.writeFileSync(path.join(dir, "shot.png"), png);
	fs.writeFileSync(path.join(dir, "notes.txt"), "x");

	const abs = wire.mediaOf(undefined, undefined, `Saved to ${path.join(dir, "shot.png")}. Also missing.png and ${path.join(dir, "notes.txt")}`);
	assert.equal(abs.images.length, 1);
	assert.match(abs.images[0]!, /^\/api\/img\//);
	const rel = wire.mediaOf(undefined, dir, `{"path":"shot.png"}`);
	assert.deepEqual(rel.images, abs.images, "relative to the session folder, same file same URL");
	const json = wire.mediaOf(undefined, undefined, JSON.stringify({ path: path.join(dir, "shot.png") }));
	assert.equal(json.images.length, 1, "Windows paths escaped inside JSON");

	const b64 = png.toString("base64").padEnd(1200, "A");
	const inline = wire.mediaOf(undefined, undefined, `{"ok":true,"data":"${b64}"}`);
	assert.equal(inline.images.length, 1);
	assert.equal(inline.text.includes(b64.slice(0, 50)), false);
	assert.match(inline.text, /\[image\]/);
	assert.deepEqual(wire.mediaOf(undefined, undefined, "a.png is not here, nor C:\nope\b.jpg").images, []);
});

test("a reply that names a picture shows it; a streaming one does not yet", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-img-"));
	fs.writeFileSync(path.join(dir, "cat.png"), Buffer.from("89504e470d0a1a0a", "hex"));
	const list = new wire.ItemList(dir);
	const msg = (stopReason: string) => ({ role: "assistant", content: [{ type: "text", text: "Here it is:\ncat.png" }], stopReason, timestamp: 1 });
	const [streaming] = list.apply(msg("pending"), "a1");
	assert.deepEqual(streaming?.kind === "assistant" && streaming.images, []);
	const [done] = list.apply(msg("stop"), "a1");
	assert.equal(done?.kind === "assistant" && done.images?.length, 1);
});

test("session names, pins and colors are kept by session id", async () => {
	const meta = await import("../src/server/meta.ts");
	const base = { key: "file:x", id: "s-1", kind: "external", source: "pi", title: "Fix the build", cwd: "", modified: 1, messageCount: 2, status: "idle", followed: false, writable: false, archived: false } as const;
	meta.setMeta("s-1", { title: "  Release   notes ", pinned: true, color: "blue" });
	assert.deepEqual([meta.decorate(base).title, meta.decorate(base).pinned, meta.decorate(base).color], ["Release notes", true, "blue"]);
	meta.setMeta("s-1", { color: "chartreuse" });
	assert.equal(meta.decorate(base).color, undefined, "unknown colors are dropped");
	meta.setMeta("s-1", { title: "", pinned: false });
	assert.equal(meta.decorate(base).title, "Fix the build");
	assert.equal(config.loadState().sessionMeta["s-1"], undefined, "nothing left: the entry goes");
});

test("no notification for a session someone is looking at", async () => {
	notify.setViewing([], ["deck:a"]);
	notify.setViewing([], ["deck:a"]);
	assert.equal(await notify.notify(cfg(), "done", "Done", "x", "deck:a"), null);
	notify.setViewing(["deck:a"], []);
	assert.equal(await notify.notify(cfg(), "done", "Done", "x", "deck:a"), null, "a second window still shows it");
	notify.setViewing(["deck:a"], ["deck:b", "deck:c"]);
	assert.ok(await notify.notify(cfg(), "done", "Done", "x", "deck:a"));
	assert.equal(await notify.notify(cfg(), "waiting", "Approve?", "x", "deck:b"), null);
	assert.equal(await notify.notify(cfg(), "waiting", "Approve?", "x", "deck:c"), null, "panels side by side are all on screen");
	notify.setViewing(["deck:b", "deck:c"], []);
});

test("a finished run is done until someone looks, on any device", async () => {
	const meta = await import("../src/server/meta.ts");
	const st = config.loadState();
	const base = { key: "file:done", id: "s-done", kind: "external", source: "pi", title: "Tests", cwd: "", modified: st.seenSince + 1000, messageCount: 2, status: "idle", followed: false, writable: false, archived: false, done: true } as const;
	assert.equal(meta.decorate(base).done, true);
	assert.equal(meta.decorate({ ...base, status: "thinking" }).done, false, "working is not done");
	assert.equal(meta.decorate({ ...base, modified: st.seenSince - 1000 }).done, false, "runs from before tracking are not done");
	notify.setViewing([], [base.key]);
	assert.equal(meta.decorate(base).done, false, "on screen now");
	notify.setViewing([base.key], []);
	meta.markSeen([base.key], base.modified + 1);
	assert.equal(meta.decorate(base).done, false, "seen after it finished");
	assert.equal(meta.decorate({ ...base, modified: base.modified + 5000 }).done, true, "a later run is done again");
});
