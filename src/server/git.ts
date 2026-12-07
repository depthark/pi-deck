// Git for the folder picker and the repo bar: what a folder is (branch, remote, changes), local
// repositories in the workspace, cloning GitLab and GitHub repositories, new local projects,
// publishing a folder as a new repository, and the credential helper that lets the agent's own
// `git push` work.
// git always runs without a shell, with prompts off, and with user input only after `--`.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ForgeId, LocalRepo, RepoInfo } from "../shared/protocol.ts";
import { type Forge, ForgeError, slug, type Visibility } from "./forge.ts";
import { github } from "./github.ts";
import { gitlab } from "./gitlab.ts";

export const FORGES: Record<ForgeId, Forge> = { gitlab, github };

export function forgeOf(id: unknown): Forge {
	if (typeof id !== "string" || !Object.hasOwn(FORGES, id)) throw new ForgeError(400, "Unknown provider. Use gitlab or github.");
	return FORGES[id as ForgeId];
}

export class GitError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.status = status;
	}
}

const HERE = fileURLToPath(import.meta.url);
/** The CLI next to this file (cli.js when built, cli.ts when run from source). */
const CLI = path.join(path.dirname(HERE), `cli${path.extname(HERE)}`);

export function git(args: string[], cwd: string, timeoutMs = 20_000): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn("git", args, {
			cwd,
			windowsHide: true,
			env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C" },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let out = "";
		let err = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (err += d));
		const timer = setTimeout(() => child.kill(), timeoutMs);
		child.on("error", (e) => {
			clearTimeout(timer);
			reject(new GitError((e as NodeJS.ErrnoException).code === "ENOENT" ? "git is not installed or not on PATH." : e.message, 500));
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) resolve(out);
			else reject(new GitError(redact(err.trim() || out.trim()).split("\n").slice(-4).join("\n") || `git ${args[0]} failed (${code}).`));
		});
	});
}

/** Never echo a token that ended up in a URL. */
const redact = (s: string) => s.replace(/(https?:\/\/)[^/\s@]+@/g, "$1");

// ---------------------------------------------------------------- remotes

/** host + path, lowercase, without .git: the same repository whatever the URL form. */
export function remoteKey(url: string): string | undefined {
	const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(url);
	try {
		if (scp && !/^[a-z]+:\/\//i.test(url)) return `${scp[1]}/${scp[2]}`.toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");
		const u = new URL(url);
		return `${u.hostname}${u.pathname}`.toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");
	} catch {
		return undefined;
	}
}

function describeRemote(url: string): RepoInfo["remote"] {
	const clean = redact(url);
	const key = remoteKey(clean);
	const host = key?.split("/")[0] ?? "";
	// With the port for http(s) remotes: two instances can share a host name.
	let web: string | undefined;
	try {
		web = /^https?:\/\//i.test(clean) ? new URL(clean).host.toLowerCase() : undefined;
	} catch {
		/* not a URL */
	}
	const forge = Object.values(FORGES).find((f) => {
		const b = new URL(f.client.baseUrl());
		return (web ? web === b.host.toLowerCase() : host === b.hostname.toLowerCase()) || host.includes(f.id);
	})?.id;
	return { url: clean, host, web: key ? `https://${key}` : undefined, forge };
}

function originFromConfig(dir: string): string | undefined {
	try {
		const text = fs.readFileSync(path.join(dir, ".git", "config"), "utf8");
		const m = /\[remote "origin"\]([^[]*)/.exec(text);
		const url = m && /^\s*url\s*=\s*(.+)$/m.exec(m[1]!);
		return url ? redact(url[1]!.trim()) : undefined;
	} catch {
		return undefined;
	}
}

// ---------------------------------------------------------------- folder state

export async function repoInfo(dir: string): Promise<RepoInfo> {
	const name = path.basename(dir);
	if (!fs.existsSync(dir)) return { git: false, root: dir, name };
	let root: string;
	try {
		root = path.resolve((await git(["rev-parse", "--show-toplevel"], dir, 5000)).trim());
	} catch {
		return { git: false, root: dir, name };
	}
	const info: RepoInfo = { git: true, root, name: path.basename(root) };
	try {
		const out = await git(["--no-optional-locks", "status", "--porcelain=v2", "--branch"], root, 10_000);
		let changes = 0;
		for (const line of out.split("\n")) {
			if (line.startsWith("# branch.head ")) {
				const b = line.slice(14).trim();
				if (b === "(detached)") info.detached = true;
				else info.branch = b;
			} else if (line.startsWith("# branch.upstream ")) info.upstream = line.slice(18).trim();
			else if (line.startsWith("# branch.ab ")) {
				const m = /\+(\d+) -(\d+)/.exec(line);
				if (m) {
					info.ahead = Number(m[1]);
					info.behind = Number(m[2]);
				}
			} else if (line && !line.startsWith("#")) changes++;
		}
		info.changes = changes;
	} catch {
		/* status is best effort (huge repo, lock) */
	}
	const url = await git(["config", "--get", "remote.origin.url"], root, 5000).catch(() => "");
	if (url.trim()) info.remote = describeRemote(url.trim());
	return info;
}

export async function branches(root: string): Promise<{ current?: string; local: string[]; remote: string[] }> {
	const out = await git(["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"], root);
	const local: string[] = [];
	const remote: string[] = [];
	for (const ref of out.split("\n").map((s) => s.trim()).filter(Boolean)) {
		if (ref.startsWith("refs/heads/")) local.push(ref.slice(11));
		else if (ref.startsWith("refs/remotes/origin/") && ref !== "refs/remotes/origin/HEAD") remote.push(ref.slice(20));
	}
	const current = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], root).catch(() => "")).trim() || undefined;
	return { current, local, remote: remote.filter((r) => !local.includes(r)) };
}

const MAX_DIFF_CHARS = 400_000;

type Change = { path: string; status: "modified" | "added" | "deleted" | "untracked"; added?: number; removed?: number };

/** What changed in the working tree against HEAD: files with line counts, and the unified diff
 *  (cut at 400 kB). New text files show in full; binary files only by name. */
export async function changes(root: string): Promise<{ files: Change[]; diff: string; truncated: boolean }> {
	const hasHead = await git(["rev-parse", "--verify", "--quiet", "HEAD"], root).then(
		() => true,
		() => false,
	);
	const against = hasHead ? ["HEAD"] : ["--cached"];
	const q = ["-c", "core.quotepath=off"];
	const [numstat, names, untracked] = await Promise.all([
		git([...q, "diff", "--numstat", "--no-renames", ...against], root, 30_000),
		git([...q, "diff", "--name-status", "--no-renames", ...against], root, 30_000),
		git([...q, "ls-files", "--others", "--exclude-standard"], root, 30_000),
	]);
	const rows = (s: string) => s.split("\n").filter(Boolean);
	const status = new Map(rows(names).map((l) => [l.slice(2), l[0] === "A" ? "added" : l[0] === "D" ? "deleted" : "modified"] as const));
	const files: Change[] = rows(numstat).map((l) => {
		const [a, r, ...p] = l.split("\t");
		const file = p.join("\t");
		return { path: file, status: status.get(file) ?? "modified", added: a === "-" ? undefined : Number(a), removed: r === "-" ? undefined : Number(r) };
	});
	for (const file of rows(untracked).slice(0, 500)) files.push({ path: file, status: "untracked" });
	let diff = await git([...q, "diff", "--no-color", "--no-ext-diff", "--no-renames", ...against], root, 30_000);
	// Untracked text files as "new file" diffs, so the agent's new files show up too.
	for (const f of files.filter((x) => x.status === "untracked").slice(0, 50)) {
		if (diff.length > MAX_DIFF_CHARS) break;
		try {
			const abs = path.join(root, f.path);
			// lstat: a symlink in the repository is not followed out of it.
			const st = fs.lstatSync(abs);
			if (!st.isFile() || st.size > 200_000) continue;
			const text = fs.readFileSync(abs, "utf8");
			if (text.includes("\0")) continue;
			const lines = text.replace(/\n$/, "").split("\n");
			f.added = lines.length;
			diff += `diff --git a/${f.path} b/${f.path}\nnew file\n--- /dev/null\n+++ b/${f.path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join("\n")}\n`;
		} catch {
			/* unreadable: listed by name only */
		}
	}
	return { files, diff: diff.slice(0, MAX_DIFF_CHARS), truncated: diff.length > MAX_DIFF_CHARS };
}

async function checkBranchName(root: string, name: string): Promise<string> {
	const n = name.trim();
	if (!n || n.length > 200 || n.startsWith("-")) throw new GitError("That is not a valid branch name.");
	await git(["check-ref-format", "--branch", n], root).catch(() => {
		throw new GitError(`"${n}" is not a valid branch name.`);
	});
	return n;
}

/** Switch to a branch (a remote-only one gets a tracking branch), or create a new one from HEAD. */
export async function switchBranch(root: string, name: string, create: boolean): Promise<void> {
	const n = await checkBranchName(root, name);
	await git(create ? ["switch", "-c", n] : ["switch", n], root, 60_000);
}

// ---------------------------------------------------------------- workspace

/** Git repositories directly in the workspace folder. */
export function localRepos(workspace: string): LocalRepo[] {
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(workspace, { withFileTypes: true });
	} catch {
		return [];
	}
	const out: LocalRepo[] = [];
	for (const e of entries.slice(0, 500)) {
		if (!e.isDirectory() || e.name.startsWith(".")) continue;
		const dir = path.join(workspace, e.name);
		if (!fs.existsSync(path.join(dir, ".git"))) continue;
		out.push({ name: e.name, path: dir, remote: originFromConfig(dir) });
	}
	return out.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true }));
}

/** Folder name from what the user typed: letters, digits, dot, dash, underscore. */
export function folderName(raw: string): string {
	const n = slug(raw);
	if (!n || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) throw new GitError("Choose a name with letters or digits.");
	return n;
}

function inside(workspace: string, name: string): string {
	const dir = path.resolve(workspace, name);
	if (path.dirname(dir) !== path.resolve(workspace)) throw new GitError("Choose a plain folder name.");
	return dir;
}

/** A new folder in the workspace with an empty repository on master. */
export async function newLocalProject(workspace: string, raw: string): Promise<string> {
	const dir = inside(workspace, folderName(raw));
	if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new GitError(`${dir} already exists. Pick it from the list instead.`, 409);
	fs.mkdirSync(dir, { recursive: true });
	await git(["init", "--initial-branch=master"], dir);
	return dir;
}

// ---------------------------------------------------------------- GitLab and GitHub

const helperKey = (f: Forge) => `credential.${f.client.gitOrigin()}.helper`;

/** `!"node" "cli.js" git-credential`; git runs it through sh, so forward slashes and quotes.
 *  In the desktop app the executable is Electron, which runs as plain Node with ELECTRON_RUN_AS_NODE. */
export function helperCommand(): string {
	const q = (p: string) => `"${p.replace(/\\/g, "/")}"`;
	const env = process.versions.electron ? "ELECTRON_RUN_AS_NODE=1 " : "";
	return `!${env}${q(process.execPath)} ${q(CLI)} git-credential`;
}

/** The empty entry clears helpers from system and global config for this host (Git Credential
 *  Manager or gh would otherwise answer, or pop up a login window), then pi-deck answers. */
export async function configureHelper(root: string, f: Forge): Promise<void> {
	const key = helperKey(f);
	await git(["config", "--local", "--unset-all", key], root).catch(() => {});
	await git(["config", "--local", "--add", key, ""], root);
	await git(["config", "--local", "--add", key, helperCommand()], root);
}

const helperArgs = (f: Forge) => ["-c", `${helperKey(f)}=`, "-c", `${helperKey(f)}=${helperCommand()}`];

/** Clone a repository into the workspace, or reuse a clone that is already there. */
export async function cloneProject(workspace: string, f: Forge, id: number): Promise<string> {
	const p = await f.project(id);
	const want = remoteKey(p.httpUrl);
	const existing = localRepos(workspace).find((r) => r.remote && remoteKey(r.remote) === want);
	if (existing) {
		await configureHelper(existing.path, f);
		return existing.path;
	}
	const namespace = p.pathWithNamespace.split("/").slice(0, -1).join("-");
	for (const name of [p.path, `${p.path}-${namespace}`]) {
		const dir = inside(workspace, folderName(name));
		if (fs.existsSync(dir) && fs.readdirSync(dir).length) continue;
		await git([...helperArgs(f), "clone", "--", p.httpUrl, dir], workspace, 15 * 60_000);
		await configureHelper(dir, f);
		return dir;
	}
	throw new GitError(`Folders for ${p.pathWithNamespace} already exist in ${workspace} with other content.`, 409);
}

/** Create a repository for a folder and push it. A folder without commits gets an initial commit. */
export async function publish(dir: string, f: Forge, o: { name: string; owner?: string; visibility: Visibility }): Promise<{ webUrl: string; pathWithNamespace: string; branch: string }> {
	const name = o.name.trim();
	if (!name || name.length > 255) throw new GitError("Give the repository a name.");
	if (!slug(name)) throw new GitError("Choose a name with letters or digits.");
	let info = await repoInfo(dir);
	if (info.remote) throw new GitError(`This folder already pushes to ${info.remote.url}.`, 409);
	if (!info.git) {
		await git(["init", "--initial-branch=master"], dir);
		info = await repoInfo(dir);
	}
	const root = info.root;
	const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], root).catch(() => "")).trim() || "master";
	const hasCommit = await git(["rev-parse", "--verify", "--quiet", "HEAD"], root).then(
		() => true,
		() => false,
	);
	if (!hasCommit) {
		await git(["add", "-A"], root, 120_000);
		await git(["commit", "--allow-empty", "-m", "Initial commit"], root, 120_000).catch((e: GitError) => {
			throw new GitError(/user\.(name|email)|identity/i.test(e.message) ? "git does not know who you are. Run git config --global user.name and user.email first." : e.message);
		});
	}
	const p = await f.createProject({ name, owner: o.owner, visibility: o.visibility, defaultBranch: branch });
	await git(["remote", "add", "origin", p.httpUrl], root);
	await configureHelper(root, f);
	await git(["push", "-u", "origin", "HEAD"], root, 15 * 60_000).catch(async (e: GitError) => {
		if (!(await landed(root, branch))) throw new GitError(`The repository ${p.pathWithNamespace} was created, but the push failed: ${e.message}`, 502);
		await git(["fetch", "origin", branch], root, 120_000).catch(() => {});
		await git(["branch", `--set-upstream-to=origin/${branch}`], root).catch(() => {});
	});
	return { webUrl: p.webUrl, pathWithNamespace: p.pathWithNamespace, branch };
}

/** Whether origin's branch is at our HEAD. git for Windows now and then exits 1 after a push that
 *  went through (the HTTP helper's exit status counts), so a failed push is checked before it is
 *  reported. */
async function landed(root: string, branch: string): Promise<boolean> {
	try {
		const [local, remote] = await Promise.all([git(["rev-parse", "HEAD"], root), git(["ls-remote", "origin", `refs/heads/${branch}`], root, 60_000)]);
		return remote.split(/\s/)[0] === local.trim();
	} catch {
		return false;
	}
}

/** Username and token for git from whichever connected forge owns the host. */
export async function gitCredential(protocol: string, host: string): Promise<{ username: string; password: string } | null> {
	for (const f of Object.values(FORGES)) {
		const c = await f.client.gitCredential(protocol, host);
		if (c) return c;
	}
	return null;
}
