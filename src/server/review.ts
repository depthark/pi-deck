// Review: the working tree as staged and unstaged hunks, with per-hunk and per-file stage,
// unstage and revert, commit and push, and pull / merge requests on the connected forge.
// The client names a hunk by its id; the patch is always rebuilt here from git's own diff, so
// a client can never make pi-deck apply a patch it wrote.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ReviewFile, ReviewHunk } from "../shared/protocol.ts";
import type { Forge } from "./forge.ts";
import { FORGES, git, GitError } from "./git.ts";

const MAX_PATCH = 2_000_000;
const q = ["-c", "core.quotepath=off"];

interface ParsedFile {
	path: string;
	header: string;
	hunks: { header: string; body: string; oldStart: number; newStart: number }[];
	binary: boolean;
}

/** Splits `git diff` output into files and hunks (no renames: --no-renames). */
function parse(diff: string): ParsedFile[] {
	const out: ParsedFile[] = [];
	let file: ParsedFile | undefined;
	let hunk: ParsedFile["hunks"][number] | undefined;
	for (const line of diff.split("\n")) {
		const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
		if (head) {
			file = { path: head[2]!, header: `${line}\n`, hunks: [], binary: false };
			hunk = undefined;
			out.push(file);
			continue;
		}
		if (!file) continue;
		const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
		if (h) {
			hunk = { header: line, body: "", oldStart: Number(h[1]), newStart: Number(h[2]) };
			file.hunks.push(hunk);
		} else if (hunk) hunk.body += `${line}\n`;
		else {
			if (line.startsWith("Binary files")) file.binary = true;
			file.header += `${line}\n`;
		}
	}
	// The trailing newline of the diff leaves an empty context line on the last hunk.
	for (const f of out) for (const h of f.hunks) h.body = h.body.replace(/\n\n$/, "\n").replace(/^$/, "");
	return out;
}

const hunkId = (file: string, header: string, body: string) => crypto.createHash("sha1").update(`${file}\0${header}\0${body}`).digest("hex").slice(0, 16);

function toHunk(f: ParsedFile, h: ParsedFile["hunks"][number]): ReviewHunk {
	const lines: ReviewHunk["lines"] = [];
	let o = h.oldStart;
	let n = h.newStart;
	for (const raw of h.body.split("\n")) {
		if (raw === "" || raw.startsWith("\\")) continue;
		const t = raw[0] === "+" ? "add" : raw[0] === "-" ? "del" : "same";
		lines.push({ t, s: raw.slice(1), old: t === "add" ? undefined : o, new: t === "del" ? undefined : n });
		if (t !== "add") o++;
		if (t !== "del") n++;
	}
	return { id: hunkId(f.path, h.header, h.body), header: h.header, lines };
}

async function hasHead(root: string): Promise<boolean> {
	return git(["rev-parse", "--verify", "--quiet", "HEAD"], root).then(
		() => true,
		() => false,
	);
}

async function diffs(root: string) {
	const [unstaged, staged, untracked] = await Promise.all([
		git([...q, "diff", "--no-color", "--no-ext-diff", "--no-renames", "-U3"], root, 30_000),
		git([...q, "diff", "--cached", "--no-color", "--no-ext-diff", "--no-renames", "-U3"], root, 30_000),
		git([...q, "ls-files", "--others", "--exclude-standard"], root, 30_000),
	]);
	if (unstaged.length + staged.length > MAX_PATCH) throw new GitError("The changes are too large to review here (over 2 MB of diff). Use the terminal.", 413);
	return { unstaged: parse(unstaged), staged: parse(staged), untracked: untracked.split("\n").filter(Boolean).slice(0, 500) };
}

/** Every changed file with its staged and unstaged hunks; new files as text when small. */
export async function review(root: string): Promise<ReviewFile[]> {
	const d = await diffs(root);
	const files = new Map<string, ReviewFile>();
	const get = (p: string) => files.get(p) ?? (files.set(p, { path: p, staged: [], unstaged: [] }), files.get(p)!);
	for (const f of d.staged) {
		const r = get(f.path);
		r.staged = f.hunks.map((h) => toHunk(f, h));
		r.binary ||= f.binary;
		r.status = /^new file/m.test(f.header) ? "added" : /^deleted file/m.test(f.header) ? "deleted" : "modified";
	}
	for (const f of d.unstaged) {
		const r = get(f.path);
		r.unstaged = f.hunks.map((h) => toHunk(f, h));
		r.binary ||= f.binary;
		r.status ??= /^deleted file/m.test(f.header) ? "deleted" : "modified";
	}
	for (const p of d.untracked) {
		const r = get(p);
		r.status = "untracked";
		try {
			const abs = path.join(root, p);
			const st = fs.lstatSync(abs);
			if (st.isFile() && st.size <= 200_000) {
				const text = fs.readFileSync(abs, "utf8");
				if (!text.includes("\0")) {
					const lines = text.replace(/\n$/, "").split("\n");
					r.unstaged = [{ id: hunkId(p, "new", text), header: `@@ -0,0 +1,${lines.length} @@`, lines: lines.map((s, i) => ({ t: "add" as const, s, new: i + 1 })) }];
				} else r.binary = true;
			}
		} catch {
			/* unreadable: listed by name only */
		}
	}
	return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** Applies one hunk, found again by id in git's current diff. */
export async function hunkAction(root: string, file: string, id: string, action: "stage" | "unstage" | "revert"): Promise<void> {
	const d = await diffs(root);
	const list = action === "unstage" ? d.staged : d.unstaged;
	const f = list.find((x) => x.path === file);
	const h = f?.hunks.find((x) => hunkId(f.path, x.header, x.body) === id);
	if (!f || !h) throw new GitError("That change is not there any more. The list was refreshed.", 409);
	const patch = `${f.header}${h.header}\n${h.body}`;
	const args = action === "stage" ? ["apply", "--cached", "--recount", "-"] : action === "unstage" ? ["apply", "--cached", "-R", "--recount", "-"] : ["apply", "-R", "--recount", "-"];
	await gitStdin(args, root, patch);
}

/** Whole-file actions. Revert of an untracked file deletes it. */
export async function fileAction(root: string, file: string, action: "stage" | "unstage" | "revert"): Promise<void> {
	const files = await review(root);
	const f = files.find((x) => x.path === file);
	if (!f) throw new GitError("That file has no changes any more.", 409);
	if (action === "stage") return void (await git(["add", "-A", "--", file], root));
	if (action === "unstage") {
		if (await hasHead(root)) await git(["restore", "--staged", "--", file], root);
		else await git(["rm", "--cached", "-q", "--", file], root);
		return;
	}
	if (f.status === "untracked") {
		fs.rmSync(path.join(root, file), { force: true });
		return;
	}
	await git(["restore", "--worktree", ...(f.staged.length ? ["--staged"] : []), "--source=HEAD", "--", file], root);
}

export async function stageAll(root: string): Promise<void> {
	await git(["add", "-A"], root, 120_000);
}

/** git with a patch on stdin (git apply). */
function gitStdin(args: string[], cwd: string, input: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn("git", args, { cwd, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }, stdio: ["pipe", "ignore", "pipe"] });
		let err = "";
		child.stderr.on("data", (d) => (err += d));
		child.on("error", (e) => reject(new GitError(e.message, 500)));
		child.on("close", (code) => (code === 0 ? resolve() : reject(new GitError(err.trim().split("\n").slice(-3).join("\n") || `git apply failed (${code}).`, 409))));
		child.stdin.end(input);
	});
}

/** Commits what is staged; with `push`, pushes the branch too (setting its upstream). */
export async function commit(root: string, message: string, push: boolean): Promise<{ hash: string; pushed: boolean }> {
	const msg = message.trim();
	if (!msg) throw new GitError("Write a commit message.");
	const staged = (await git(["diff", "--cached", "--name-only"], root)).trim();
	if (!staged) throw new GitError("Nothing is staged. Stage changes first, or use Stage all.");
	await git(["commit", "-m", msg], root, 120_000).catch((e: GitError) => {
		throw new GitError(/user\.(name|email)|identity/i.test(e.message) ? "git does not know who you are. Run git config --global user.name and user.email first." : e.message);
	});
	const hash = (await git(["rev-parse", "--short", "HEAD"], root)).trim();
	if (push) await pushBranch(root);
	return { hash, pushed: push };
}

export async function pushBranch(root: string): Promise<void> {
	const upstream = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], root).then(
		() => true,
		() => false,
	);
	await git(upstream ? ["push"] : ["push", "-u", "origin", "HEAD"], root, 15 * 60_000);
}

/** The diff a commit message should describe: what is staged, else everything. */
export async function diffForMessage(root: string): Promise<string> {
	const staged = await git([...q, "diff", "--cached", "--no-color", "--stat", "-p", "--no-ext-diff"], root, 30_000);
	return (staged.trim() ? staged : await git([...q, "diff", "--no-color", "--stat", "-p", "--no-ext-diff"], root, 30_000)).slice(0, 24_000);
}

// ---------------------------------------------------------------- pull and merge requests

/** The connected forge and project for the folder's origin, if any. */
async function forgeFor(root: string): Promise<{ forge: Forge; path: string } | undefined> {
	const url = (await git(["config", "--get", "remote.origin.url"], root).catch(() => "")).trim();
	if (!url) return undefined;
	// https://host[:port]/owner/repo(.git), or git@host:owner/repo(.git). The path keeps its case.
	let host: string;
	let project: string;
	try {
		const u = new URL(url);
		host = u.host.toLowerCase();
		project = u.pathname;
	} catch {
		const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(url);
		if (!scp) return undefined;
		host = scp[1]!.toLowerCase();
		project = scp[2]!;
	}
	project = project.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
	for (const f of Object.values(FORGES)) {
		if (!f.client.connected()) continue;
		const base = new URL(f.client.baseUrl());
		if (host === base.host.toLowerCase() || host === base.hostname.toLowerCase()) return { forge: f, path: project };
	}
	return undefined;
}

export interface PullRequest {
	url: string;
	number: number;
	title: string;
	state: string;
}

/** The open pull / merge request of the current branch. */
export async function findPullRequest(root: string): Promise<PullRequest | undefined> {
	const target = await forgeFor(root);
	const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], root).catch(() => "")).trim();
	if (!target || !branch) return undefined;
	const { forge, path: project } = target;
	if (forge.id === "github") {
		const [owner] = project.split("/");
		const list = await forge.client.api(`/repos/${project}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
		const p = Array.isArray(list) ? list[0] : undefined;
		return p && { url: String(p.html_url), number: Number(p.number), title: String(p.title), state: String(p.state) };
	}
	const list = await forge.client.api(`/projects/${encodeURIComponent(project)}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}`);
	const m = Array.isArray(list) ? list[0] : undefined;
	return m && { url: String(m.web_url), number: Number(m.iid), title: String(m.title), state: String(m.state) };
}

/** Pushes the branch and opens a pull / merge request into `base` (default: the project's default branch). */
export async function createPullRequest(root: string, o: { title: string; body?: string; base?: string }): Promise<PullRequest> {
	const target = await forgeFor(root);
	if (!target) throw new GitError("The origin is not on a connected GitHub or GitLab. Connect it in Settings, or push and open the request on the website.", 409);
	const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], root).catch(() => "")).trim();
	if (!branch) throw new GitError("Check out a branch first (HEAD is detached).");
	const title = o.title.trim().slice(0, 250);
	if (!title) throw new GitError("Give the request a title.");
	await pushBranch(root);
	const { forge, path: project } = target;
	if (forge.id === "github") {
		const repo = await forge.client.api(`/repos/${project}`);
		const base = o.base?.trim() || String(repo.default_branch);
		if (base === branch) throw new GitError(`You are on ${base}, the target branch. Create a branch (or a worktree) for the change first.`);
		const p = await forge.client.api(`/repos/${project}/pulls`, { method: "POST", body: { title, body: o.body ?? "", head: branch, base } });
		return { url: String(p.html_url), number: Number(p.number), title: String(p.title), state: String(p.state) };
	}
	const proj = await forge.client.api(`/projects/${encodeURIComponent(project)}`);
	const base = o.base?.trim() || String(proj.default_branch);
	if (base === branch) throw new GitError(`You are on ${base}, the target branch. Create a branch (or a worktree) for the change first.`);
	const m = await forge.client.api(`/projects/${proj.id}/merge_requests`, { method: "POST", body: { title, description: o.body ?? "", source_branch: branch, target_branch: base } });
	return { url: String(m.web_url), number: Number(m.iid), title: String(m.title), state: String(m.state) };
}
