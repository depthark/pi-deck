// Files of a session's folder: the project index for `@` mentions, directory listings, reading
// (text, images, binaries) and saving with a check against overwriting someone else's change.
// Every path stays inside the session folder, symlinks included.
import fs from "node:fs";
import path from "node:path";
import type { FileEntry, FileView } from "../shared/protocol.ts";
import { git } from "./git.ts";
import { storeImage } from "./wire.ts";

const MAX_TEXT = 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;
const INDEX_TTL = 15_000;
const SKIP = new Set([".git", "node_modules", "dist", "build", ".next", ".turbo", ".cache", "coverage", "target", ".venv", "__pycache__"]);
const IMAGE: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

export class FileError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.status = status;
	}
}

/** The absolute path of `rel` inside `root`, refusing anything that leaves it (.., absolute, symlinks). */
export function inside(root: string, rel: string): string {
	if (typeof rel !== "string" || rel.length > 2000 || rel.includes("\0")) throw new FileError("Bad path.");
	const base = fs.realpathSync.native(root);
	const abs = path.resolve(base, rel.replace(/^[\\/]+/, ""));
	const within = (p: string) => p === base || p.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
	if (!within(abs)) throw new FileError("That path is outside the session folder.", 403);
	// The real path too, so a symlink in the folder cannot point out of it. For a path that does not
	// exist yet (a new file in new folders), the nearest existing ancestor decides: otherwise
	// `link/new/file` would be created through a symlink to anywhere.
	let probe = abs;
	while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
	if (!within(fs.realpathSync.native(probe))) throw new FileError("That path is outside the session folder.", 403);
	return abs;
}

const index = new Map<string, { at: number; files: Promise<string[]> }>();

/** Every file of the project (git's view when it is a repository: tracked and untracked, not ignored). */
export function projectFiles(root: string): Promise<string[]> {
	const hit = index.get(root);
	if (hit && Date.now() - hit.at < INDEX_TTL) return hit.files;
	const files = (async () => {
		try {
			const out = await git(["-c", "core.quotepath=off", "ls-files", "--cached", "--others", "--exclude-standard"], root, 20_000);
			return [...new Set(out.split("\n").filter(Boolean))].slice(0, 50_000);
		} catch {
			return walk(root);
		}
	})();
	index.set(root, { at: Date.now(), files });
	if (index.size > 50) index.delete(index.keys().next().value!);
	return files;
}

function walk(root: string): string[] {
	const out: string[] = [];
	const stack = [""];
	while (stack.length && out.length < 20_000) {
		const rel = stack.pop()!;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
		} catch {
			continue;
		}
		for (const e of entries) {
			if (SKIP.has(e.name)) continue;
			const p = rel ? `${rel}/${e.name}` : e.name;
			if (e.isDirectory()) stack.push(p);
			else if (e.isFile()) out.push(p);
		}
	}
	return out;
}

/** Best matches for `q`: name starts with it, then name contains it, then path contains it, then
 *  the letters in order (fuzzy). Shorter paths first within a rank. */
export function search(files: string[], q: string, limit = 30): string[] {
	const needle = q.trim().toLowerCase().replace(/\\/g, "/");
	if (!needle) return files.slice(0, limit);
	const scored: [number, string][] = [];
	for (const f of files) {
		const lower = f.toLowerCase();
		const name = lower.slice(lower.lastIndexOf("/") + 1);
		let rank = -1;
		if (name.startsWith(needle)) rank = 0;
		else if (name.includes(needle)) rank = 1;
		else if (lower.includes(needle)) rank = 2;
		else {
			let i = 0;
			for (const ch of lower) if (ch === needle[i]) i++;
			if (i === needle.length) rank = 3;
		}
		if (rank >= 0) scored.push([rank * 10_000 + f.length, f]);
	}
	return scored
		.sort((a, b) => a[0] - b[0])
		.slice(0, limit)
		.map(([, f]) => f);
}

export function listDir(root: string, rel: string): FileEntry[] {
	const dir = inside(root, rel || ".");
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch (e) {
		throw new FileError((e as NodeJS.ErrnoException).code === "ENOTDIR" ? "That is a file." : "That folder does not exist.", 404);
	}
	return entries
		.filter((e) => e.name !== ".git")
		.slice(0, 3000)
		.map((e) => {
			let size: number | undefined;
			if (e.isFile()) {
				try {
					size = fs.statSync(path.join(dir, e.name)).size;
				} catch {
					/* unreadable */
				}
			}
			return { name: e.name, dir: e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(dir, e.name))), size };
		})
		.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}

function isDir(p: string): boolean {
	try {
		return fs.statSync(p).isDirectory();
	} catch {
		return false;
	}
}

export function readFile(root: string, rel: string): FileView {
	const abs = inside(root, rel);
	let st: fs.Stats;
	try {
		st = fs.statSync(abs);
	} catch {
		throw new FileError("That file does not exist.", 404);
	}
	if (!st.isFile()) throw new FileError("That is not a file.");
	const mime = IMAGE[path.extname(abs).toLowerCase()];
	if (mime) {
		if (st.size > MAX_IMAGE) return { kind: "binary", size: st.size, mtime: st.mtimeMs };
		return { kind: "image", url: storeImage(fs.readFileSync(abs).toString("base64"), mime), size: st.size, mtime: st.mtimeMs };
	}
	if (st.size > MAX_TEXT) return { kind: "binary", size: st.size, mtime: st.mtimeMs, tooLarge: true };
	const buf = fs.readFileSync(abs);
	if (buf.subarray(0, 8000).includes(0)) return { kind: "binary", size: st.size, mtime: st.mtimeMs };
	return { kind: "text", text: buf.toString("utf8"), size: st.size, mtime: st.mtimeMs };
}

/** Saves text. With `mtime`, refuses when the file changed since it was read (the agent edited it). */
export function writeFile(root: string, rel: string, text: string, mtime?: number): { mtime: number } {
	const abs = inside(root, rel);
	if (text.length > MAX_TEXT) throw new FileError("Files over 1 MB are not edited here.", 413);
	if (mtime !== undefined && fs.existsSync(abs) && Math.abs(fs.statSync(abs).mtimeMs - mtime) > 1) {
		throw new FileError("The file changed since you opened it (the agent may have edited it). Reload it, then edit again.", 409);
	}
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, text);
	index.delete(root);
	return { mtime: fs.statSync(abs).mtimeMs };
}
