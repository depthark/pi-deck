// Review: hunks staged and unstaged, per-hunk and per-file stage / unstage / revert, commit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-review-"));
process.env.PI_DECK_HOME = path.join(tmp, "home");
const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@e" };
Object.assign(process.env, env);
const sh = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", ...a], { cwd, env, encoding: "utf8" }).trim();

const review = await import("../src/server/review.ts");

const lines = (n: number, change?: Record<number, string>) => Array.from({ length: n }, (_, i) => change?.[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";

function repo(): string {
	const dir = fs.mkdtempSync(path.join(tmp, "r-"));
	sh(dir, "init", "-q", "--initial-branch=main");
	fs.writeFileSync(path.join(dir, "a.txt"), lines(30));
	sh(dir, "add", "-A");
	sh(dir, "commit", "-qm", "init");
	return dir;
}

test("hunks are listed apart and can be staged, unstaged and reverted one by one", async () => {
	const dir = repo();
	// Two changes far apart: two hunks.
	fs.writeFileSync(path.join(dir, "a.txt"), lines(30, { 2: "TWO", 28: "TWENTY-EIGHT" }));
	fs.writeFileSync(path.join(dir, "new.txt"), "hello\n");
	let files = await review.review(dir);
	const a = files.find((f) => f.path === "a.txt")!;
	assert.equal(a.unstaged.length, 2);
	assert.equal(a.staged.length, 0);
	const added = a.unstaged[0]!.lines.find((l) => l.t === "add")!;
	assert.deepEqual([added.s, added.new], ["TWO", 2], "line numbers on the new side");
	assert.equal(files.find((f) => f.path === "new.txt")?.status, "untracked");

	await review.hunkAction(dir, "a.txt", a.unstaged[0]!.id, "stage");
	files = await review.review(dir);
	const a2 = files.find((f) => f.path === "a.txt")!;
	assert.equal(a2.staged.length, 1);
	assert.equal(a2.unstaged.length, 1);
	assert.match(sh(dir, "diff", "--cached"), /\+TWO/);
	assert.doesNotMatch(sh(dir, "diff", "--cached"), /TWENTY-EIGHT/);

	await review.hunkAction(dir, "a.txt", a2.unstaged[0]!.id, "revert");
	assert.doesNotMatch(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), /TWENTY-EIGHT/, "reverted in the file");
	assert.match(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), /TWO/, "the staged change stays");

	await review.hunkAction(dir, "a.txt", a2.staged[0]!.id, "unstage");
	assert.equal(sh(dir, "diff", "--cached"), "");
	await assert.rejects(review.hunkAction(dir, "a.txt", "0000000000000000", "stage"), /not there any more/, "a hunk id from an old list is refused");
});

test("files can be staged, unstaged, reverted and deleted; commits need staged changes", async () => {
	const dir = repo();
	fs.writeFileSync(path.join(dir, "a.txt"), lines(30, { 5: "FIVE" }));
	fs.writeFileSync(path.join(dir, "new.txt"), "hello\n");
	await assert.rejects(review.commit(dir, "x", false), /Nothing is staged/);
	await review.fileAction(dir, "new.txt", "stage");
	assert.equal((await review.review(dir)).find((f) => f.path === "new.txt")?.status, "added");
	await review.fileAction(dir, "new.txt", "unstage");
	assert.equal((await review.review(dir)).find((f) => f.path === "new.txt")?.status, "untracked");
	await review.fileAction(dir, "new.txt", "revert");
	assert.equal(fs.existsSync(path.join(dir, "new.txt")), false, "revert of a new file deletes it");

	await review.stageAll(dir);
	await assert.rejects(review.commit(dir, "  ", false), /commit message/);
	const r = await review.commit(dir, "Change five", false);
	assert.match(r.hash, /^[0-9a-f]{7,}$/);
	assert.equal(sh(dir, "log", "-1", "--format=%s"), "Change five");
	assert.deepEqual(await review.review(dir), []);

	fs.writeFileSync(path.join(dir, "a.txt"), lines(30));
	await review.fileAction(dir, "a.txt", "revert");
	assert.match(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), /FIVE/, "revert goes back to the last commit");
	assert.match(await review.diffForMessage(dir), /^$|a\.txt/);
	await assert.rejects(review.createPullRequest(dir, { title: "x" }), /not on a connected GitHub or GitLab/);
});
