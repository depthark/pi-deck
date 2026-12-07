// Worktrees (create, merge back, remove with and without unmerged work) and terminals (a real
// PTY: output reaches an attached client, input reaches the shell, scrollback for late clients).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-ws-"));
process.env.PI_DECK_HOME = path.join(tmp, "home");

const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@e" };
Object.assign(process.env, env);
const sh = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", ...a], { cwd, env, encoding: "utf8" }).trim();

const wt = await import("../src/server/worktrees.ts");
const terminal = await import("../src/server/terminal.ts");

function repo(): string {
	const dir = fs.mkdtempSync(path.join(tmp, "repo-"));
	sh(dir, "init", "-q", "--initial-branch=main");
	fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
	sh(dir, "add", "-A");
	sh(dir, "commit", "-qm", "init");
	return dir;
}

test("a worktree gets its own branch and folder, and merges back into its base", async () => {
	const main = repo();
	const dir = await wt.createWorktree(main, "Fix Login");
	assert.ok(dir.startsWith(fs.realpathSync.native(path.dirname(wt.WORKTREES))));
	assert.equal(sh(dir, "branch", "--show-current"), "pi/fix-login");
	assert.deepEqual(wt.worktreeOf(dir), { ...wt.worktreeOf(dir)!, base: "main", branch: "pi/fix-login" });
	assert.equal(wt.worktreeOf(path.join(dir, "sub"))!.repo, fs.realpathSync.native(main), "folders inside the worktree belong to it");
	assert.ok(wt.worktreeOf(fs.realpathSync.native(dir)), "found by its real path too");

	const again = await wt.createWorktree(main, "Fix Login");
	assert.equal(sh(again, "branch", "--show-current"), "pi/fix-login-2", "names do not collide");

	fs.writeFileSync(path.join(dir, "b.txt"), "two\n");
	await assert.rejects(wt.mergeWorktree(dir), /uncommitted/);
	sh(dir, "add", "-A");
	sh(dir, "commit", "-qm", "Add b");
	assert.match(await wt.mergeWorktree(dir), /Merged 1 commit/);
	assert.ok(fs.existsSync(path.join(main, "b.txt")));
	await wt.removeWorktree(dir, false);
	assert.equal(fs.existsSync(dir), false);
	assert.equal(sh(main, "branch", "--list", "pi/fix-login"), "", "the merged branch goes too");
});

test("removing unmerged work needs force; merging needs the base checked out", async () => {
	const main = repo();
	const dir = await wt.createWorktree(main);
	assert.match(sh(dir, "branch", "--show-current"), /^pi\/session-\d{8}$/);
	fs.writeFileSync(path.join(dir, "c.txt"), "x\n");
	sh(dir, "add", "-A");
	sh(dir, "commit", "-qm", "Add c");
	await assert.rejects(wt.removeWorktree(dir, false), /1 commit not in main/);

	sh(main, "switch", "-qc", "other");
	await assert.rejects(wt.mergeWorktree(dir), /is on other, not main/);
	sh(main, "switch", "-q", "main");

	await wt.removeWorktree(dir, true);
	assert.equal(fs.existsSync(dir), false);
	await assert.rejects(wt.createWorktree(tmp), /needs a git repository/);
});

/** A stand-in for a WebSocket: enough for terminal.attach. */
class FakeSocket extends EventEmitter {
	readyState = 1;
	out = "";
	send(d: string) {
		this.out += d;
	}
	close() {
		this.readyState = 3;
	}
}

test("a terminal runs a real shell: input in, output out, scrollback for late clients", async () => {
	const shells = terminal.shells();
	assert.ok(shells.length >= 1);
	const shell = process.platform === "win32" ? "powershell" : undefined;
	const t = await terminal.create("deck:t", tmp, shell, { cols: 120, rows: 30 });
	const a = new FakeSocket();
	terminal.attach(t.id, a as never);
	await new Promise((r) => setTimeout(r, 1500));
	a.emit("message", Buffer.from(JSON.stringify({ t: "in", d: `echo pi-deck-term-${7 * 6}\r` })));
	for (let i = 0; i < 40 && !a.out.includes("pi-deck-term-42"); i++) await new Promise((r) => setTimeout(r, 250));
	assert.ok(a.out.includes("pi-deck-term-42"), "the shell ran the command");

	const late = new FakeSocket();
	terminal.attach(t.id, late as never);
	assert.ok(late.out.includes("pi-deck-term-42"), "a client attaching later gets the scrollback");
	assert.deepEqual(
		terminal.list("deck:t").map((x) => x.id),
		[t.id],
	);
	assert.equal(terminal.kill(t.id, "deck:other"), false, "another session cannot close it");
	assert.equal(terminal.kill(t.id, "deck:t"), true);
	assert.equal(terminal.list("deck:t").length, 0);
});
