// Isolated worktrees: a session can work on its own branch (pi/<name>) in its own folder
// (~/.pi-deck/worktrees/<repo>-<name>), so several agents can change one repository at once.
// From the repo bar it merges back into the branch it started from, or goes away.
import fs from "node:fs";
import path from "node:path";
import { HOME, loadState, saveState } from "./config.ts";
import { folderName, git, GitError, repoInfo } from "./git.ts";

export const WORKTREES = path.join(HOME, "worktrees");

export interface WorktreeMeta {
	/** The main repository's folder. */
	repo: string;
	/** The branch it started from and merges back into. */
	base: string;
	branch: string;
	created: number;
}

/** One spelling per folder: real path (8.3 short names on Windows, /var → /private/var on macOS),
 *  case-insensitive on Windows. git reports long real paths; temp folders often are not. */
function key(p: string): string {
	let r = path.resolve(p);
	try {
		r = fs.realpathSync.native(r);
	} catch {
		/* gone: compare as given */
	}
	return process.platform === "win32" ? r.toLowerCase() : r;
}

export function worktreeOf(dir: string): WorktreeMeta | undefined {
	const all = loadState().worktrees;
	const k = key(dir);
	for (const [p, m] of Object.entries(all)) if (k === key(p) || k.startsWith(`${key(p)}${path.sep}`)) return m;
	return undefined;
}

const exists = (root: string, ref: string) =>
	git(["rev-parse", "--verify", "--quiet", ref], root).then(
		() => true,
		() => false,
	);

/** The main repository of a folder, also when the folder is itself a worktree. */
async function mainRoot(dir: string): Promise<string> {
	const common = (await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], dir)).trim();
	return path.basename(common) === ".git" ? path.dirname(common) : (await repoInfo(dir)).root;
}

/** A new worktree on a new branch from the folder's current commit. Returns its folder. */
export async function createWorktree(dir: string, rawName?: string): Promise<string> {
	const info = await repoInfo(dir);
	if (!info.git) throw new GitError("A worktree needs a git repository. Pick a repository, or create one first.");
	const hasHead = await exists(info.root, "HEAD");
	if (!hasHead) throw new GitError("The repository has no commit yet; a worktree starts from one.");
	const repo = await mainRoot(info.root);
	const stamp = new Date().toISOString().slice(5, 16).replace(/[-T:]/g, "");
	const slug = folderName(rawName?.trim() || `session-${stamp}`).toLowerCase();
	let branch = `pi/${slug}`;
	for (let i = 2; await exists(repo, `refs/heads/${branch}`); i++) branch = `pi/${slug}-${i}`;
	let target = path.join(WORKTREES, `${path.basename(repo)}-${branch.slice(3)}`);
	for (let i = 2; fs.existsSync(target); i++) target = path.join(WORKTREES, `${path.basename(repo)}-${branch.slice(3)}-${i}`);
	fs.mkdirSync(WORKTREES, { recursive: true });
	const base = info.branch ?? (await git(["rev-parse", "HEAD"], info.root)).trim();
	await git(["worktree", "add", "-b", branch, "--", target, "HEAD"], info.root, 120_000);
	const real = fs.realpathSync.native(target);
	loadState().worktrees[real] = { repo: fs.realpathSync.native(repo), base, branch, created: Date.now() };
	saveState(true);
	return real;
}

/** Merges the worktree's branch into its base in the main repository (a merge commit). */
export async function mergeWorktree(dir: string): Promise<string> {
	const w = worktreeOf(dir);
	if (!w) throw new GitError("This folder is not a pi-deck worktree.");
	if ((await git(["status", "--porcelain"], dir)).trim()) throw new GitError("The worktree has uncommitted changes. Commit or discard them first.");
	const current = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], w.repo).catch(() => "")).trim();
	if (current !== w.base) throw new GitError(`The main repository is on ${current || "a detached commit"}, not ${w.base}. Switch it to ${w.base} first.`);
	const ahead = Number((await git(["rev-list", "--count", `${w.base}..${w.branch}`], w.repo)).trim());
	if (!ahead) return `Nothing to merge: ${w.branch} has no commits that ${w.base} lacks.`;
	try {
		await git(["merge", "--no-ff", "--no-edit", "-m", `Merge ${w.branch}`, "--", w.branch], w.repo, 120_000);
	} catch (e) {
		await git(["merge", "--abort"], w.repo).catch(() => {});
		throw new GitError(`The merge has conflicts and was undone. Merge ${w.base} into the worktree, resolve them there, then merge again. (${(e as Error).message.split("\n")[0]})`, 409);
	}
	return `Merged ${ahead} commit${ahead === 1 ? "" : "s"} from ${w.branch} into ${w.base}.`;
}

/** Removes the worktree folder and its branch. Unmerged work needs `force`. */
export async function removeWorktree(dir: string, force: boolean): Promise<void> {
	const w = worktreeOf(dir);
	if (!w) throw new GitError("This folder is not a pi-deck worktree.");
	const root = Object.keys(loadState().worktrees).find((p) => key(p) === key(dir) || key(dir).startsWith(`${key(p)}${path.sep}`))!;
	const dirty = fs.existsSync(root) && (await git(["status", "--porcelain"], root).catch(() => "")).trim();
	const unmerged = Number((await git(["rev-list", "--count", `${w.base}..${w.branch}`], w.repo).catch(() => "0")).trim());
	if (!force && (dirty || unmerged)) {
		throw new GitError(`${dirty ? "It has uncommitted changes" : `${w.branch} has ${unmerged} commit${unmerged === 1 ? "" : "s"} not in ${w.base}`}. Remove anyway to lose them.`, 409);
	}
	await git(["worktree", "remove", ...(force ? ["--force"] : []), "--", root], w.repo, 60_000).catch(async (e: GitError) => {
		if (fs.existsSync(root)) throw e;
		await git(["worktree", "prune"], w.repo).catch(() => {});
	});
	await git(["branch", force ? "-D" : "-d", "--", w.branch], w.repo).catch(() => {});
	delete loadState().worktrees[root];
	saveState(true);
}
