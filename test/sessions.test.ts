// Session tree (rewind, branches, fork), and usage summed from session files and the energy ledger.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-sessions-"));
process.env.PI_DECK_HOME = path.join(tmp, "deck");
process.env.PI_CODING_AGENT_DIR = path.join(tmp, "agent");
const work = path.join(tmp, "work");
fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(path.join(tmp, "agent"), { recursive: true });

const { loadConfig } = await import("../src/server/config.ts");
const hub = await import("../src/server/hub.ts");
const usage = await import("../src/server/usage.ts");
hub.initHub({ ...loadConfig(), workspace: work });
after(() => hub.disposeAll());

const now = Date.now();
const iso = (i: number) => new Date(now - 60_000 + i * 1000).toISOString();
const user = (id: string, parentId: string | null, text: string, i: number) => ({ type: "message", id, parentId, timestamp: iso(i), message: { role: "user", content: [{ type: "text", text }], timestamp: now - 60_000 + i * 1000 } });
const reply = (id: string, parentId: string, text: string, i: number) => ({
	type: "message",
	id,
	parentId,
	timestamp: iso(i),
	message: {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "openai-completions",
		provider: "local",
		model: "test-model",
		usage: { input: 100, output: 20, cacheRead: 5, cacheWrite: 0, totalTokens: 125, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 } },
		stopReason: "stop",
		timestamp: now - 60_000 + i * 1000,
	},
});

const dir = path.join(tmp, "agent", "sessions", "--work--");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, "2026-01-01T00-00-00-000Z_test.jsonl");
const lines = [
	{ type: "session", version: 3, id: "s-test", timestamp: iso(0), cwd: work },
	user("u1", null, "First question", 1),
	reply("a1", "u1", "First answer", 2),
	user("u2", "a1", "Second question", 3),
	reply("a2", "u2", "Second answer", 4),
];
fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

const texts = (key: string) => hub.snapshot(key)!.items.map((i) => (i.kind === "user" ? `u:${i.text}` : i.kind === "assistant" ? `a:${i.blocks.map((b) => ("text" in b ? b.text : "")).join("")}` : i.kind));

test("rewind goes back before a message, the old path stays a branch to switch to", async () => {
	const key = await hub.openSession(file);
	assert.deepEqual(texts(key), ["u:First question", "a:First answer", "u:Second question", "a:Second answer"]);

	const r = await hub.rewind(key, 1);
	assert.equal(r.text, "Second question", "the message comes back for the composer");
	assert.deepEqual(texts(key), ["u:First question", "a:First answer"]);
	await assert.rejects(hub.rewind(key, 5), /not in this conversation/);

	const nodes = hub.tree(key);
	assert.deepEqual(
		nodes.map((n) => [n.text, n.current]),
		[
			["First question", true],
			["Second question", false],
		],
	);
	await hub.switchBranch(key, "u2");
	assert.equal(texts(key).length, 4, "back on the branch, at its newest message");
});

test("fork makes a new session with the conversation before the message", async () => {
	const key = await hub.openSession(file);
	const f = await hub.fork(key, 1);
	assert.notEqual(f.key, key);
	assert.equal(f.text, "Second question");
	assert.deepEqual(texts(f.key), ["u:First question", "a:First answer"]);
	assert.equal(texts(key).length, 4, "the original is untouched");
});

test("usage sums tokens and cost from session files and energy from the ledger", async () => {
	usage.recordEnergy(Date.now(), "test-model", 0.5);
	const r = await usage.report(7);
	const today = r.days.at(-1)!;
	assert.equal(r.days.length, 7);
	// The forked file repeats the first answer; it counts once.
	assert.equal(r.totals.input, 200);
	assert.equal(r.sessions, 2, "the original and the fork");
	assert.equal(r.totals.wh, 0.5);
	assert.equal(r.projects[0]!.project, "work");
	assert.equal(r.projects[0]!.input, 200);
	assert.ok(Math.abs(r.models.find((m) => m.model === "test-model")!.cost - r.totals.cost) < 1e-9);
	assert.ok(today.messages >= 2 || r.days.at(-2)!.messages >= 2, "counted on the day of the answers");

	// Appending is read incrementally.
	fs.appendFileSync(file, JSON.stringify(reply("a3", "a2", "More", 5)) + "\n");
	const r2 = await usage.report(7);
	assert.equal(r2.totals.input, r.totals.input + 100);
});

test("deleting moves a session to the trash; Undo puts it back; old trash empties", async () => {
	const watcher = await import("../src/server/watcher.ts");
	const trash = await import("../src/server/trash.ts");
	watcher.initWatcher({ ...loadConfig(), workspace: work });
	const old = path.join(dir, "2026-01-02T00-00-00-000Z_old.jsonl");
	const fresh = path.join(dir, "2026-01-03T00-00-00-000Z_fresh.jsonl");
	for (const f of [old, fresh]) fs.writeFileSync(f, [{ type: "session", version: 3, id: path.basename(f), timestamp: iso(0), cwd: work }, user("u1", null, "Hello", 1), reply("a1", "u1", "Hi", 2)].map((l) => JSON.stringify(l)).join("\n") + "\n");
	const hourAgo = new Date(Date.now() - 3600_000);
	fs.utimesSync(old, hourAgo, hourAgo);
	await watcher.rescan();
	const key = hub.keyForPath(old);
	assert.ok(watcher.fileInfo(key), "the watcher sees it");

	assert.throws(() => trash.trashSession(hub.keyForPath(fresh)), /last two minutes/, "a terminal session in use is refused");
	assert.throws(() => trash.trashSession("s0000000000000000"), /not found/);

	const id = trash.trashSession(key);
	assert.ok(!fs.existsSync(old), "the file left the sessions folder");
	assert.equal(watcher.fileInfo(key), undefined);
	assert.equal(await trash.restoreSession(id), key, "the same key comes back");
	assert.ok(fs.existsSync(old));
	assert.ok(watcher.fileInfo(key), "listed again");
	await assert.rejects(trash.restoreSession(id), /no longer in the trash/);

	const again = trash.trashSession(key);
	trash.emptyOld(Date.now() + 31 * 24 * 3600_000);
	await assert.rejects(trash.restoreSession(again), /no longer in the trash/, "emptied after 30 days");
});

test("the board's line: the last answer of a session opened from its file", async () => {
	const key = await hub.openSession(file);
	const s = hub.liveSummary(key)!;
	assert.ok(s.activity && s.activity.length <= 160, "a short line");
	assert.match(s.activity!, /answer|More/);
	assert.equal(s.ask, undefined, "nothing waits for Allow / Deny");
});

test("a message sent to a session opened from its file appears once", async () => {
	const { onEvent } = await import("../src/server/bus.ts");
	const watcher = await import("../src/server/watcher.ts");
	const p = path.join(dir, "2026-01-02T00-00-00-000Z_once.jsonl");
	const write = (...l: unknown[]) => fs.appendFileSync(p, l.map((x) => `${JSON.stringify(x)}\n`).join(""));
	write({ type: "session", version: 3, id: "s-once", timestamp: iso(0), cwd: work }, user("o1", null, "Hello", 1), reply("o2", "o1", "Hi", 2));
	watcher.initWatcher({ ...loadConfig(), workspace: work });
	await watcher.rescan();
	const key = hub.keyForPath(p);
	const items: string[] = [];
	const off = onEvent((e) => {
		if (e.t === "item" && e.key === key) items.push(e.item.id);
	});
	try {
		// The chat is on screen, read from the file; another program's messages arrive through it.
		assert.equal(watcher.fileSnapshot(key)?.items.length, 2);
		write(user("o3", "o2", "From a terminal", 3));
		await watcher.rescan();
		assert.deepEqual(items, ["o3"]);

		// Once pi-deck runs the session, the run itself reports its messages; the file only repeats them.
		await hub.openSession(p);
		write(reply("o4", "o3", "Answer", 4), user("o5", "o4", "Sent from pi-deck", 5));
		await watcher.rescan();
		assert.deepEqual(items, ["o3"], "the file must not report messages of a session pi-deck runs");
	} finally {
		off();
	}
});
