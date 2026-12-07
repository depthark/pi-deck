// Deleted sessions go to pi-deck's trash first: the file moves to ~/.pi-deck/trash, the app offers
// Undo, and the trash empties itself after 30 days. Only sessions of pi itself (pi-deck's and the
// terminal's) can be deleted; a folder another program owns, such as a Discord bridge, is its own.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { emit } from "./bus.ts";
import { HOME, loadState, saveState } from "./config.ts";
import { isDeckSession, keyForPath, liveSummary, release } from "./hub.ts";
import { killFor } from "./terminal.ts";
import { fileInfo, forget, rescan } from "./watcher.ts";

/** A refusal with the HTTP status that fits it. */
export class TrashError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

const DIR = path.join(HOME, "trash");
const INDEX = path.join(DIR, "index.json");
const KEEP_MS = 30 * 24 * 3600_000;
const BUSY_MS = 2 * 60_000;

interface Entry {
	id: string;
	from: string;
	sessionId: string;
	deck: boolean;
	followed: boolean;
	at: number;
}

function load(): Entry[] {
	try {
		const v = JSON.parse(fs.readFileSync(INDEX, "utf8"));
		return Array.isArray(v) ? v : [];
	} catch {
		return [];
	}
}

function save(list: Entry[]): void {
	fs.mkdirSync(DIR, { recursive: true });
	fs.writeFileSync(INDEX, JSON.stringify(list, null, 1));
}

const fileOf = (id: string) => path.join(DIR, `${id}.jsonl`);

/** rename, or copy and remove when the trash is on another drive. */
function move(from: string, to: string): void {
	try {
		fs.renameSync(from, to);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
		fs.copyFileSync(from, to);
		fs.unlinkSync(from);
	}
}

/** Moves a session to the trash; returns the id that restores it. */
export function trashSession(key: string): string {
	const live = liveSummary(key);
	const f = fileInfo(key);
	const file = live?.path ?? f?.path;
	if (!file) throw new TrashError(404, "Session not found.");
	const deck = isDeckSession(file);
	if (!deck && f && !f.source.default) throw new TrashError(409, `This session belongs to ${f.source.label}; delete it there.`);
	if (!deck && f && Date.now() - f.modified < BUSY_MS) throw new TrashError(409, "This session changed in the last two minutes; another program may still be using it.");
	try {
		release(key);
	} catch (e) {
		throw new TrashError(409, (e as Error).message);
	}
	killFor(key);

	const st = loadState();
	const entry: Entry = { id: crypto.randomBytes(8).toString("hex"), from: path.resolve(file), sessionId: live?.id ?? f?.id ?? "", deck, followed: st.followed.includes(key), at: Date.now() };
	if (fs.existsSync(file)) {
		fs.mkdirSync(DIR, { recursive: true });
		move(file, fileOf(entry.id));
		save([...load(), entry]);
	}
	st.deckSessions = st.deckSessions.filter((p) => p !== entry.from);
	st.followed = st.followed.filter((k) => k !== key);
	saveState();
	forget(key);
	emit({ t: "session_removed", key });
	return entry.id;
}

/** Puts a trashed session back where it was; returns its key. */
export async function restoreSession(id: string): Promise<string> {
	const list = load();
	const e = list.find((x) => x.id === id);
	if (!e || !fs.existsSync(fileOf(id))) throw new TrashError(404, "That session is no longer in the trash.");
	if (fs.existsSync(e.from)) throw new TrashError(409, "A session file with that name is back already.");
	fs.mkdirSync(path.dirname(e.from), { recursive: true });
	move(fileOf(id), e.from);
	save(list.filter((x) => x.id !== id));
	const key = keyForPath(e.from);
	const st = loadState();
	if (e.deck && !st.deckSessions.includes(e.from)) st.deckSessions.push(e.from);
	if (e.followed && !st.followed.includes(key)) st.followed.push(key);
	saveState();
	await rescan();
	return key;
}

/** Removes what has been in the trash longer than 30 days, with its name, pin and color. */
export function emptyOld(now = Date.now()): void {
	const list = load();
	const old = list.filter((e) => now - e.at > KEEP_MS);
	if (!old.length) return;
	const st = loadState();
	for (const e of old) {
		fs.rmSync(fileOf(e.id), { force: true });
		if (e.sessionId) delete st.sessionMeta[e.sessionId];
	}
	saveState();
	save(list.filter((e) => now - e.at <= KEEP_MS));
}
