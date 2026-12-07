// Usage across every pi session on this computer: tokens and cost from the session files (pi
// writes them on each answer), energy from pi-deck's own ledger (WattLlama's power reading during
// the answers pi-deck ran). Files are read incrementally: only what was appended since last time.
import fs from "node:fs";
import path from "node:path";
import type { UsageReport, UsageTotals } from "../shared/protocol.ts";
import { HOME, loadConfig } from "./config.ts";
import { agentDir, settingsFor } from "./pi.ts";

type Bucket = Record<string, Record<string, UsageTotals>>; // day → model → totals

/** One answer. `k` is its identity: a forked session copies earlier answers into its own file with
 *  the same entry id and time, and they must count once. */
interface Answer extends Partial<UsageTotals> {
	k: string;
	day: string;
	model: string;
}

interface FileState {
	mtime: number;
	/** Bytes read up to the last complete line. */
	offset: number;
	answers: Answer[];
	/** The session's working folder, from its header. */
	cwd?: string;
}

const files = new Map<string, FileState>();
const LEDGER = () => path.join(HOME, "energy.jsonl");
const MAX_FILES = 20_000;
const CHUNK = 1024 * 1024;

const zero = (): UsageTotals => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, wh: 0, messages: 0 });
const dayOf = (ts: number) => {
	const d = new Date(ts);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function add(into: UsageTotals, u: Partial<UsageTotals>): void {
	into.input += u.input ?? 0;
	into.output += u.output ?? 0;
	into.cacheRead += u.cacheRead ?? 0;
	into.cacheWrite += u.cacheWrite ?? 0;
	into.cost += u.cost ?? 0;
	into.wh += u.wh ?? 0;
	into.messages += u.messages ?? 0;
}

function slot(b: Bucket, day: string, model: string): UsageTotals {
	return ((b[day] ??= {})[model] ??= zero());
}

/** Appends one answer's energy. Called by the hub when an answer with a power reading ends. */
export function recordEnergy(ts: number, model: string | undefined, wh: number): void {
	try {
		fs.mkdirSync(HOME, { recursive: true });
		fs.appendFileSync(LEDGER(), `${JSON.stringify({ ts, model: model ?? "unknown", wh })}\n`);
	} catch {
		/* energy is best effort */
	}
}

function sessionDirs(): string[] {
	const dirs = new Set<string>();
	try {
		dirs.add(path.resolve(settingsFor(loadConfig().workspace).getSessionDir() ?? path.join(agentDir(), "sessions")));
	} catch {
		dirs.add(path.join(agentDir(), "sessions"));
	}
	return [...dirs];
}

function listJsonl(dir: string, out: string[]): void {
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		if (out.length >= MAX_FILES) return;
		const p = path.join(dir, e.name);
		if (e.isDirectory()) listJsonl(p, out);
		else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(p);
	}
}

/** Reads the lines appended to `file` since `st.offset` and hands each complete line to `onLine`. */
async function readNew(file: string, st: { offset: number }, size: number, onLine: (line: string) => void): Promise<void> {
	const fh = await fs.promises.open(file, "r");
	try {
		let rest = "";
		let pos = st.offset;
		const buf = Buffer.alloc(CHUNK);
		while (pos < size) {
			const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, size - pos), pos);
			if (!bytesRead) break;
			pos += bytesRead;
			const text = rest + buf.toString("utf8", 0, bytesRead);
			const lines = text.split("\n");
			rest = lines.pop()!;
			for (const l of lines) onLine(l);
		}
		// A line still being written stays for next time.
		st.offset = pos - Buffer.byteLength(rest);
	} finally {
		await fh.close();
	}
}

async function scanSession(file: string): Promise<FileState | undefined> {
	let stat: fs.Stats;
	try {
		stat = await fs.promises.stat(file);
	} catch {
		files.delete(file);
		return undefined;
	}
	let st = files.get(file);
	if (st && st.mtime === stat.mtimeMs && st.offset <= stat.size) return st;
	if (!st || stat.size < st.offset) st = { mtime: 0, offset: 0, answers: [] };
	await readNew(file, st, stat.size, (line) => {
		if (!st!.cwd && line.startsWith('{"type":"session"')) {
			try {
				st!.cwd = String(JSON.parse(line).cwd ?? "");
			} catch {
				/* a broken header */
			}
			return;
		}
		// Cheap filter first: most lines are tool output, not answers with usage.
		if (!line.includes('"usage"') || !line.includes('"assistant"')) return;
		try {
			const e = JSON.parse(line);
			const m = e?.message;
			if (e?.type !== "message" || m?.role !== "assistant" || !m.usage) return;
			const u = m.usage;
			const ts = typeof m.timestamp === "number" ? m.timestamp : Date.parse(e.timestamp) || stat.mtimeMs;
			st!.answers.push({
				k: `${e.id}:${ts}`,
				day: dayOf(ts),
				model: m.model ? String(m.model).slice(0, 120) : "unknown",
				input: u.input,
				output: u.output,
				cacheRead: u.cacheRead,
				cacheWrite: u.cacheWrite,
				cost: typeof u.cost === "number" ? u.cost : u.cost?.total,
				messages: 1,
			});
		} catch {
			/* a broken line */
		}
	});
	st.mtime = stat.mtimeMs;
	files.set(file, st);
	return st;
}

const ledgerState = { mtime: 0, offset: 0, days: {} as Bucket };

async function scanLedger(): Promise<Bucket> {
	let stat: fs.Stats;
	try {
		stat = await fs.promises.stat(LEDGER());
	} catch {
		return {};
	}
	if (stat.mtimeMs !== ledgerState.mtime) {
		if (stat.size < ledgerState.offset) Object.assign(ledgerState, { offset: 0, days: {} });
		await readNew(LEDGER(), ledgerState, stat.size, (line) => {
			try {
				const e = JSON.parse(line);
				if (typeof e.wh === "number" && typeof e.ts === "number") add(slot(ledgerState.days, dayOf(e.ts), String(e.model ?? "unknown").slice(0, 120)), { wh: e.wh });
			} catch {
				/* a broken line */
			}
		});
		ledgerState.mtime = stat.mtimeMs;
	}
	return ledgerState.days;
}

let running: Promise<UsageReport> | undefined;

/** Totals per day and per model over the last `days` days, today included. */
export function report(days: number): Promise<UsageReport> {
	// One scan at a time; a second request while it runs gets the same answer.
	running ??= build(days).finally(() => (running = undefined));
	return running;
}

async function build(days: number): Promise<UsageReport> {
	const all: string[] = [];
	for (const d of sessionDirs()) listJsonl(d, all);
	const seen = new Set(all);
	for (const f of files.keys()) if (!seen.has(f)) files.delete(f);

	const since = dayOf(Date.now() - (days - 1) * 86_400_000);
	const byDay = new Map<string, UsageTotals>();
	const byModel = new Map<string, UsageTotals>();
	const byProject = new Map<string, UsageTotals>();
	const totals = zero();
	let sessions = 0;
	const merge = (b: Bucket) => {
		let any = false;
		for (const [day, models] of Object.entries(b)) {
			if (day < since) continue;
			for (const [model, t] of Object.entries(models)) {
				any ||= t.messages > 0;
				const d = byDay.get(day) ?? zero();
				add(d, t);
				byDay.set(day, d);
				// The ledger names models by id only; sessions may write the same id.
				const m = byModel.get(model) ?? zero();
				add(m, t);
				byModel.set(model, m);
				add(totals, t);
			}
		}
		return any;
	};
	const counted = new Set<string>();
	for (const f of all) {
		const st = await scanSession(f);
		if (!st) continue;
		const b: Bucket = {};
		let active = false;
		for (const a of st.answers) {
			if (a.day < since) continue;
			active = true;
			if (counted.has(a.k)) continue;
			counted.add(a.k);
			add(slot(b, a.day, a.model), a);
		}
		merge(b);
		if (active) sessions++;
		const project = st.cwd || "unknown";
		for (const models of Object.values(b))
			for (const t of Object.values(models)) {
				const p = byProject.get(project) ?? zero();
				add(p, t);
				byProject.set(project, p);
			}
	}
	merge(await scanLedger());

	const out: UsageReport["days"] = [];
	for (let i = days - 1; i >= 0; i--) {
		const day = dayOf(Date.now() - i * 86_400_000);
		out.push({ day, ...(byDay.get(day) ?? zero()) });
	}
	return {
		days: out,
		models: [...byModel].map(([model, t]) => ({ model, ...t })).sort((a, b) => b.input + b.output - (a.input + a.output)),
		projects: [...byProject]
			.map(([dir, t]) => ({ project: path.basename(dir) || dir, dir, ...t }))
			.sort((a, b) => b.input + b.output - (a.input + a.output))
			.slice(0, 50),
		totals,
		sessions,
	};
}
