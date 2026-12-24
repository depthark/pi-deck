// Every pi session file pi-deck can see: the default pi session folder plus the folders in
// config.watch (for example a Discord bridge's sessions). Files are polled, read incrementally,
// and turned into chat items for whoever watches them. Sessions owned by another program are
// read-only unless that program offers a relay.
import fs from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ChatItem, SessionSnapshot, SessionStatus, SessionSummary } from "../shared/protocol.ts";
import { emit } from "./bus.ts";
import { type Config, loadState, saveState, settings, type WatchSource } from "./config.ts";
import { isDeckSession, isLive, keyForPath, liveSummaries } from "./hub.ts";
import { decorate } from "./meta.ts";
import { notify } from "./notify.ts";
import { settingsFor } from "./pi.ts";
import { firstLine, toolSummary } from "../shared/steps.ts";
import { ItemList, textOf, titleOf } from "./wire.ts";

const SCAN_MS = 4000;
const RUNNING_WINDOW_MS = 3 * 60_000;
const MAX_FILE_BYTES = 200 * 1024 * 1024;

interface Source extends WatchSource {
	dir: string;
	default: boolean;
}

interface FileInfo {
	path: string;
	key: string;
	source: Source;
	id: string;
	cwd: string;
	name?: string;
	firstUser: string;
	messages: number;
	model?: string;
	modified: number;
	size: number;
	offset: number;
	rest: string;
	lastRole?: string;
	lastStop?: string;
	activity?: string;
	/** Built only while someone watches the session. */
	list?: ItemList;
	/** Entries of the file, for rebuilding the active branch on open. */
	indexed: boolean;
	text?: string;
}

const files = new Map<string, FileInfo>(); // by key
let sources: Source[] = [];
let config: Config;
const watched = new Map<string, number>();
let scanning = false;

export function initWatcher(c: Config): void {
	config = c;
	const piDir = path.resolve(settingsFor(c.workspace).getSessionDir() ?? path.join(getAgentDir(), "sessions"));
	sources = [{ dir: piDir, label: "pi", default: true }, ...c.watch.map((w) => ({ ...w, dir: path.resolve(w.dir), default: false }))];
	void scan(true);
	setInterval(() => void scan(false), SCAN_MS).unref();
}

export const relaySources = () => sources.filter((s) => s.relay).map((s) => s.label);

function* walk(dir: string, depth = 0): Generator<string> {
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		const p = path.join(dir, e.name);
		if (e.isFile() && e.name.endsWith(".jsonl")) yield p;
		else if (e.isDirectory() && depth < 2) yield* walk(p, depth + 1);
	}
}

async function scan(initial: boolean): Promise<void> {
	if (scanning) return;
	scanning = true;
	try {
		const seen = new Set<string>();
		for (const src of sources) {
			for (const p of walk(src.dir)) {
				const key = keyForPath(p);
				seen.add(key);
				let st: fs.Stats;
				try {
					st = fs.statSync(p);
				} catch {
					continue;
				}
				if (st.size > MAX_FILE_BYTES) continue;
				let f = files.get(key);
				if (!f) {
					f = { path: path.resolve(p), key, source: src, id: "", cwd: "", firstUser: "", messages: 0, modified: st.mtimeMs, size: 0, offset: 0, rest: "", indexed: false };
					files.set(key, f);
				}
				if (st.size !== f.size || st.mtimeMs !== f.modified) {
					if (st.size < f.offset) resetFile(f); // rewritten (migration or compaction rewrite)
					f.size = st.size;
					f.modified = st.mtimeMs;
					readAppended(f, !initial);
					if (!initial && !isLive(key)) emit({ t: "session", summary: summarize(f) });
				}
			}
		}
		for (const key of [...files.keys()]) {
			if (!seen.has(key)) {
				files.delete(key);
				emit({ t: "session_removed", key });
			}
		}
	} finally {
		scanning = false;
	}
}

function resetFile(f: FileInfo): void {
	f.offset = 0;
	f.rest = "";
	f.messages = 0;
	f.firstUser = "";
	f.list?.clear();
	f.text = undefined;
	emit({ t: "reset", key: f.key });
}

function readAppended(f: FileInfo, live: boolean): void {
	let fd: number;
	try {
		fd = fs.openSync(f.path, "r");
	} catch {
		return;
	}
	try {
		const len = f.size - f.offset;
		if (len <= 0) return;
		const buf = Buffer.alloc(len);
		fs.readSync(fd, buf, 0, len, f.offset);
		f.offset = f.size;
		const chunk = f.rest + buf.toString("utf8");
		const lines = chunk.split("\n");
		f.rest = lines.pop() ?? "";
		for (const raw of lines) {
			const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
			if (!line) continue;
			let e: any;
			try {
				e = JSON.parse(line);
			} catch {
				continue;
			}
			ingest(f, e, live);
		}
	} finally {
		fs.closeSync(fd);
	}
}

function ingest(f: FileInfo, e: any, live: boolean): void {
	if (e.type === "session") {
		f.id = e.id ?? f.id;
		f.cwd = e.cwd ?? f.cwd;
		return;
	}
	if (e.type === "session_info") {
		f.name = e.name;
		return;
	}
	if (e.type !== "message" || !e.message) return;
	const m = e.message;
	if (m.role === "system") return;
	f.lastRole = m.role;
	if (m.role === "user") {
		f.messages++;
		if (!f.firstUser) f.firstUser = textOf(m.content).slice(0, 200);
	}
	if (m.role === "assistant") {
		f.messages++;
		f.model = m.provider && m.model ? `${m.provider}/${m.model}` : m.model;
		const call = Array.isArray(m.content) ? m.content.findLast((c: any) => c?.type === "toolCall") : undefined;
		const said = firstLine(textOf(m.content));
		if (call) f.activity = `${call.name}: ${toolSummary(call.name, call.arguments)}`;
		else if (said) f.activity = said;
		f.lastStop = m.stopReason;
	}
	// The hub reports the messages of a session it runs, under ids of its own: repeated from the
	// file, every message would show twice until the next reload.
	if (isLive(f.key)) f.list = undefined;
	if (f.list) {
		for (const item of f.list.apply(m, e.id)) emit({ t: "item", key: f.key, item });
	}
	if (f.text !== undefined && (m.role === "user" || m.role === "assistant")) f.text += "\n" + textOf(m.content).toLowerCase();
	if (live && m.role === "assistant" && (m.stopReason === "stop" || m.stopReason === "error" || m.stopReason === "length")) maybeNotify(f, m);
}

function maybeNotify(f: FileInfo, m: any): void {
	if (isLive(f.key)) return; // the hub notifies for sessions it runs
	const policy = settings(config).notify.external;
	if (policy === "none") return;
	if (policy === "followed" && !loadState().followed.includes(f.key)) return;
	const title = `${f.source.label}: ${summarize(f).title}`;
	if (m.stopReason === "error") void notify(config, "error", title, m.errorMessage ?? "The run failed.", f.key);
	else void notify(config, "done", title, textOf(m.content).slice(0, 300) || "Finished.", f.key);
}

function statusOf(f: FileInfo): SessionStatus {
	const recent = Date.now() - f.modified < RUNNING_WINDOW_MS;
	// An error stays visible for the live window; a months-old failure is just history.
	if (f.lastRole === "assistant" && f.lastStop === "error") return Date.now() - f.modified < config.liveWindowHours * 3600_000 ? "error" : "idle";
	if (!recent) return "idle";
	if (f.lastRole === "user") return "thinking";
	if (f.lastRole === "toolResult" || (f.lastRole === "assistant" && f.lastStop === "toolUse")) return "tool";
	return "idle";
}

function summarize(f: FileInfo): SessionSummary {
	const deck = isDeckSession(f.path);
	const archived = Date.now() - f.modified > config.liveWindowHours * 3600_000;
	return decorate({
		key: f.key,
		id: f.id,
		kind: deck ? "deck" : "external",
		source: deck ? "pi-deck" : f.source.label,
		title: titleOf(f.name, f.firstUser),
		cwd: f.cwd,
		path: f.path,
		modified: f.modified,
		messageCount: f.messages,
		status: statusOf(f),
		model: f.model,
		followed: loadState().followed.includes(f.key),
		writable: deck || !!f.source.relay,
		archived,
		done: f.lastRole === "assistant" && f.lastStop === "stop",
		activity: f.activity,
	});
}

export function fileSummary(key: string): SessionSummary | undefined {
	const f = files.get(key);
	return f && summarize(f);
}

export function listSessions(opts: { archived?: boolean; q?: string; limit?: number } = {}): SessionSummary[] {
	const liveOnes = new Map(liveSummaries().map((s) => [s.key, s]));
	const out: SessionSummary[] = [...liveOnes.values()];
	const terms = (opts.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	for (const f of files.values()) {
		if (liveOnes.has(f.key) || !f.messages) continue;
		const s = summarize(f);
		if (opts.archived !== undefined && s.archived !== opts.archived && !terms.length) continue;
		if (terms.length && !matches(f, terms)) continue;
		out.push(s);
	}
	out.sort((a, b) => b.modified - a.modified);
	return out.slice(0, opts.limit ?? 300);
}

function matches(f: FileInfo, terms: string[]): boolean {
	if (f.text === undefined) {
		// First search: index the file's user and assistant text once; appends keep it current.
		const text: string[] = [f.name ?? "", f.cwd];
		try {
			for (const line of fs.readFileSync(f.path, "utf8").split("\n")) {
				if (!line.includes('"message"')) continue;
				try {
					const e = JSON.parse(line);
					const r = e.message?.role;
					if (r === "user" || r === "assistant") text.push(textOf(e.message.content));
				} catch {
					/* skip broken line */
				}
			}
		} catch {
			return false;
		}
		f.text = text.join("\n").toLowerCase().slice(0, 2_000_000);
	}
	return terms.every((t) => f.text!.includes(t));
}

export const fileInfo = (key: string) => files.get(key);

/** Drops a file that was moved away, so it leaves the list now instead of at the next scan. */
export function forget(key: string): void {
	files.delete(key);
	watched.delete(key);
}

/** Looks at the folders now, for a file that was just put back. */
export async function rescan(): Promise<void> {
	while (scanning) await new Promise((r) => setTimeout(r, 50));
	await scan(false);
}

/** Full snapshot of a file-backed session, built from its active branch. */
export function fileSnapshot(key: string): SessionSnapshot | undefined {
	const f = files.get(key);
	if (!f) return undefined;
	if (!f.list) {
		f.list = new ItemList(f.cwd);
		for (const m of activeBranch(f.path)) f.list.apply(m.message, m.id);
	}
	const s = summarize(f);
	return { summary: s, state: { key, status: s.status, model: f.model, queued: 0 }, items: f.list.items as ChatItem[], approvals: [], dialogs: [] };
}

function activeBranch(file: string): { id: string; message: any }[] {
	const byId = new Map<string, any>();
	let leaf: any;
	try {
		for (const line of fs.readFileSync(file, "utf8").split("\n")) {
			if (!line.trim()) continue;
			try {
				const e = JSON.parse(line);
				if (e.id) {
					byId.set(e.id, e);
					leaf = e;
				}
			} catch {
				/* skip broken line */
			}
		}
	} catch {
		return [];
	}
	const chain: any[] = [];
	for (let e = leaf; e; e = e.parentId ? byId.get(e.parentId) : undefined) {
		chain.push(e);
		if (chain.length > 100_000) break;
	}
	return chain.reverse().filter((e) => e.type === "message" && e.message?.role !== "system").map((e) => ({ id: e.id, message: e.message }));
}

export function watchFile(key: string, delta: 1 | -1): void {
	const n = Math.max(0, (watched.get(key) ?? 0) + delta);
	if (n) watched.set(key, n);
	else {
		watched.delete(key);
		const f = files.get(key);
		// Drop the item list when nobody looks, unless it is needed for nothing else.
		if (f) f.list = undefined;
	}
}

export function setFollowed(key: string, on: boolean): void {
	const st = loadState();
	st.followed = st.followed.filter((k) => k !== key);
	if (on) st.followed.push(key);
	saveState();
	const f = files.get(key);
	if (f) emit({ t: "session", summary: summarize(f) });
}

// ---------------------------------------------------------------- relay

export async function relayPrompt(key: string, text: string, images: { data: string; mimeType: string }[]): Promise<void> {
	const f = files.get(key);
	const relay = f?.source.relay;
	if (!f || !relay) throw new Error("This session belongs to another program and cannot take prompts from pi-deck.");
	const token = relay.token ?? (relay.tokenEnv ? process.env[relay.tokenEnv] : undefined);
	const res = await fetch(relay.url, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		body: JSON.stringify({ sessionFile: f.path, sessionId: f.id, text, images }),
		signal: AbortSignal.timeout(15_000),
	});
	if (!res.ok) throw new Error(`${f.source.label} refused the prompt (${res.status}): ${(await res.text()).slice(0, 200)}`);
}
