// Steps (tool calls in words), diffs, programs left running in the background, and the
// working tree's changes.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.PI_DECK_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-activity-"));

const tools = await import("../src/web/lib/tools.ts");
const processes = await import("../src/server/processes.ts");
const git = await import("../src/server/git.ts");

test("tool calls read as steps", () => {
	assert.deepEqual(tools.describe("read", { path: "src/a.ts" }, false), { kind: "read", verb: "Read", target: "src/a.ts" });
	assert.equal(tools.describe("bash", { command: "npm   test" }, true).verb, "Running");
	assert.equal(tools.describe("bash", { command: "npm   test" }, true).target, "npm test");
	const e = tools.describe("edit", { path: "x", edits: [{ oldText: "a\nb", newText: "a\nc\nd" }] }, false);
	assert.deepEqual([e.verb, e.added, e.removed], ["Edited", 2, 1], "counted from the diff: a stays");
	assert.equal(tools.describe("edit", { path: "x", edits: JSON.stringify([{ oldText: "a", newText: "b" }]) }, false).added, 1, "edits sent as a JSON string");
	assert.equal(tools.describe("subagent", { task: "Review the diff" }, false).kind, "agent");
	assert.equal(tools.describe("mcp_thing", { q: "hello" }, false).kind, "other");
	assert.equal(tools.summarize([tools.describe("read", {}, false), tools.describe("read", {}, false), tools.describe("bash", {}, false)]), "Read 2 files, ran 1 command");
	assert.equal(tools.summarize([tools.describe("bash", {}, false), tools.describe("x", {}, false), tools.describe("y", {}, false)]), "Ran 1 command and 2 more steps");
	assert.equal(tools.summarize([tools.describe("x", {}, false)]), "1 step");
});

test("line diffs keep unchanged lines and mark the rest", () => {
	const d = tools.diffLines("a\nb\nc\n", "a\nB\nc\nd\n");
	assert.deepEqual(
		d.map((l) => `${l.t[0]}${l.s}`),
		["sa", "db", "aB", "sc", "ad"],
	);
	assert.deepEqual(tools.diffLines("", "x").map((l) => l.t), ["add"]);
	assert.equal(tools.plain("\x1b[31mred\x1b[0m"), "red");
});

test("a program a finished tool call left running is listed and can be stopped", async (t) => {
	const key = "deck:bg-test";
	processes.toolStarted("call-1", key, "node server.js &");
	// What `cmd &` does: a shell that starts a long-running program and exits at once.
	const marker = `pi-deck-bg-${process.pid}`;
	const shell = spawn(process.execPath, ["-e", `require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000) // server.js ${marker}'], { detached: true, stdio: 'ignore' }).unref()`], { stdio: "ignore" });
	await new Promise((r) => shell.on("exit", r));
	processes.toolEnded("call-1");
	// Whatever happens below, the test program does not outlive the test.
	t.after(async () => {
		for (const p of await processes.processTable()) if (p.command.includes(marker)) process.kill(p.pid);
	});
	let list: ReturnType<typeof processes.list> = [];
	for (let i = 0; i < 40 && !list.length; i++) {
		await new Promise((r) => setTimeout(r, 250));
		list = processes.list(key);
	}
	assert.equal(list.length, 1, `the orphaned program, not its exited shell: ${JSON.stringify(list)}`);
	assert.match(list[0]!.command, /setInterval/);
	assert.equal(processes.list("deck:other").length, 0);
	assert.equal(await processes.stop("deck:other", list[0]!.pid), false, "another session cannot stop it");
	assert.equal(await processes.stop(key, list[0]!.pid), true);
	await new Promise((r) => setTimeout(r, 500));
	const alive = (await processes.processTable()).some((p) => p.pid === list[0]!.pid);
	assert.equal(alive, false);
});

test("changes list modified and new files with a diff", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-changes-"));
	const sh = (...a: string[]) => execFileSync("git", a, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@e" } });
	sh("init", "-q", "--initial-branch=master");
	fs.writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n");
	sh("add", "-A");
	sh("commit", "-qm", "init");
	fs.writeFileSync(path.join(dir, "a.txt"), "one\n2\n");
	fs.writeFileSync(path.join(dir, "new.txt"), "hello\n");
	const c = await git.changes(dir);
	assert.deepEqual(
		c.files.map((f) => [f.path, f.status, f.added, f.removed]),
		[
			["a.txt", "modified", 1, 1],
			["new.txt", "untracked", 1, undefined],
		],
	);
	assert.match(c.diff, /^-two$/m);
	assert.match(c.diff, /^\+2$/m);
	assert.match(c.diff, /^\+hello$/m);
	assert.equal(c.truncated, false);
});
