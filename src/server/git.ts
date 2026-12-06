// Git for the folder picker and the repo bar: what a folder is (branch, remote, changes), local
// repositories in the workspace, cloning GitLab projects, new local projects, publishing a folder
// as a new GitLab project, and the credential helper that lets the agent's own `git push` work.
// git always runs without a shell, with prompts off, and with user input only after `--`.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LocalRepo, RepoInfo } from "../shared/protocol.ts";
import * as gitlab from "./gitlab.ts";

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
	let gl = false;
	try {
		gl = host === new URL(gitlab.baseUrl()).hostname.toLowerCase() || host.includes("gitlab");
	} catch {
		/* no base */
	}
	return { url: clean, host, web: key ? `https://${key}` : undefined, gitlab: gl };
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
	const n = raw
		.trim()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^A-Za-z0-9._-]+/g, "-")
		.replace(/^[-.]+|[-.]+$/g, "")
		.slice(0, 80);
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

// ---------------------------------------------------------------- GitLab

function helperKey(): string {
	return `credential.${new URL(gitlab.baseUrl()).origin}.helper`;
}

/** `!"node" "cli.js" git-credential`; git runs it through sh, so forward slashes and quotes. */
export function helperCommand(): string {
	const q = (p: string) => `"${p.replace(/\\/g, "/")}"`;
	return `!${q(process.execPath)} ${q(CLI)} git-credential`;
}

/** The empty entry clears helpers from system and global config for this host (Git Credential
 *  Manager would otherwise pop up a login window), then pi-deck answers. */
export async function configureHelper(root: string): Promise<void> {
	const key = helperKey();
	await git(["config", "--local", "--unset-all", key], root).catch(() => {});
	await git(["config", "--local", "--add", key, ""], root);
	await git(["config", "--local", "--add", key, helperCommand()], root);
}

const helperArgs = () => ["-c", `${helperKey()}=`, "-c", `${helperKey()}=${helperCommand()}`];

/** Clone a GitLab project into the workspace, or reuse a clone that is already there. */
export async function cloneProject(workspace: string, projectId: number): Promise<string> {
	const p = await gitlab.project(projectId);
	const want = remoteKey(p.httpUrl);
	const existing = localRepos(workspace).find((r) => r.remote && remoteKey(r.remote) === want);
	if (existing) {
		await configureHelper(existing.path);
		return existing.path;
	}
	const namespace = p.pathWithNamespace.split("/").slice(0, -1).join("-");
	for (const name of [p.path, `${p.path}-${namespace}`]) {
		const dir = inside(workspace, folderName(name));
		if (fs.existsSync(dir) && fs.readdirSync(dir).length) continue;
		await git([...helperArgs(), "clone", "--", p.httpUrl, dir], workspace, 15 * 60_000);
		await configureHelper(dir);
		return dir;
	}
	throw new GitError(`Folders for ${p.pathWithNamespace} already exist in ${workspace} with other content.`, 409);
}

/** Create a GitLab project for a folder and push it. A folder without commits gets an initial commit. */
export async function publish(dir: string, o: { name: string; namespaceId?: number; visibility: "private" | "internal" | "public" }): Promise<{ webUrl: string; pathWithNamespace: string; branch: string }> {
	const name = o.name.trim();
	if (!name || name.length > 255) throw new GitError("Give the repository a name.");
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
	const p = await gitlab.createProject({ name, path: folderName(name).toLowerCase(), namespaceId: o.namespaceId, visibility: o.visibility, defaultBranch: branch });
	await git(["remote", "add", "origin", p.httpUrl], root);
	await configureHelper(root);
	await git(["push", "-u", "origin", "HEAD"], root, 15 * 60_000).catch((e: GitError) => {
		throw new GitError(`The repository ${p.pathWithNamespace} was created, but the push failed: ${e.message}`, 502);
	});
	return { webUrl: p.webUrl, pathWithNamespace: p.pathWithNamespace, branch };
}
