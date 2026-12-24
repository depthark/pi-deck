// Programs the agent leaves running: a dev server, a watcher, `nohup … &`, `Start-Process`. They
// are children (or orphaned grandchildren) of pi-deck's own process, started by a tool call that
// has finished. While a tool runs, the process table is sampled so that a shell which exits
// right after starting something in the background is still seen as that something's parent.
// Sampling runs only while tools run or background processes are alive.
import { execFile } from "node:child_process";
import type { BackgroundProcess } from "../shared/protocol.ts";

interface Proc {
	pid: number;
	ppid: number;
	/** Start time, ms since epoch (approximate on POSIX: from elapsed seconds). */
	started: number;
	command: string;
}

interface Tracked extends Proc {
	sessionKey: string;
	/** The tool call that started it, and when that call ended (undefined while it runs). */
	toolId: string;
	toolEnded?: number;
}

/** First look right after a tool call starts: a shell that runs `cmd &` lives well under a second. */
const FIRST_SAMPLE_MS = 300;
const SAMPLE_MS = 2500;
const LONG_SAMPLE_MS = 10_000;
const IDLE_SAMPLE_MS = 5000;
const MAX_TRACKED = 200;

/** pids in pi-deck's process tree, alive or not, so orphans can be traced to a dead shell. */
const family = new Set<number>([process.pid]);
const tracked = new Map<number, Tracked>();
/** Tool calls running now: id → session, start time. */
const running = new Map<string, { sessionKey: string; started: number; command: string }>();
let timer: NodeJS.Timeout | undefined;
let onChange: (sessionKey: string, list: BackgroundProcess[]) => void = () => {};

export function initProcesses(cb: typeof onChange): void {
	onChange = cb;
}

// ---------------------------------------------------------------- process table

/** pids of the commands this module runs itself (ps, PowerShell, taskkill): never listed. */
const own = new Set<number>();

function run(cmd: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = execFile(cmd, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 15_000 }, (err, out) => {
			// Kept for a minute: `ps` lists itself, and the table is read after it has exited.
			const pid = child.pid;
			if (pid) setTimeout(() => own.delete(pid), 60_000).unref();
			if (err) reject(err);
			else resolve(out);
		});
		if (child.pid) own.add(child.pid);
	});
}

/** [[d-]hh:]mm:ss → seconds */
function etimeSeconds(s: string): number {
	const [days, rest] = s.includes("-") ? [Number(s.split("-")[0]), s.split("-")[1]!] : [0, s];
	const parts = rest.split(":").map(Number);
	while (parts.length < 3) parts.unshift(0);
	return days * 86400 + parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
}

export async function processTable(): Promise<Proc[]> {
	if (process.platform === "win32") {
		const script =
			// "`t" (a tab) needs double quotes in PowerShell; single quotes keep it literal.
			"Get-CimInstance Win32_Process | ForEach-Object { \"{0}`t{1}`t{2}`t{3}\" -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), ($_.CommandLine -replace '\\s+', ' ') }";
		const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
		return out
			.split(/\r?\n/)
			.map((l) => l.split("\t"))
			.filter((p) => p.length >= 4 && p[0])
			.map(([pid, ppid, started, ...cmd]) => ({ pid: Number(pid), ppid: Number(ppid), started: Number(started), command: cmd.join("\t").trim() }));
	}
	const out = await run("ps", ["-A", "-o", "pid=,ppid=,etime=,args="]);
	const now = Date.now();
	return out
		.split("\n")
		.map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l))
		.filter((m): m is RegExpExecArray => !!m)
		.map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), started: now - etimeSeconds(m[3]!) * 1000, command: m[4]!.trim() }));
}

// ---------------------------------------------------------------- tracking

/** A tool call started (hub). Sampling runs while any call runs. `command` is what it runs, if
 *  anything: it identifies a program whose shell exited before a sample saw it. */
export function toolStarted(toolId: string, sessionKey: string, command = ""): void {
	running.set(toolId, { sessionKey, started: Date.now(), command: command.toLowerCase() });
	if (timer && running.size === 1) {
		clearTimeout(timer);
		timer = undefined;
	}
	schedule(FIRST_SAMPLE_MS);
}

/** A tool call ended: what it left running becomes background. Sampled at once, so a quick
 *  `cmd &` is caught while its shell may still be in the table. */
export function toolEnded(toolId: string): void {
	const r = running.get(toolId);
	if (!r) return;
	void sample().finally(() => {
		running.delete(toolId);
		const now = Date.now();
		for (const t of tracked.values()) if (t.toolId === toolId) t.toolEnded = now;
		emitAll();
		schedule(running.size ? sampleEvery() : IDLE_SAMPLE_MS);
	});
}

/** How often to read the process table while tools run: often at first (a shell that starts
 *  something in the background lives briefly), rarely once a call has been running for a while
 *  (a long build). Reading the table costs a PowerShell start on Windows. */
function sampleEvery(): number {
	const oldest = Math.min(...[...running.values()].map((r) => r.started));
	return Date.now() - oldest < 30_000 ? SAMPLE_MS : LONG_SAMPLE_MS;
}

function schedule(ms: number): void {
	if (timer || (!running.size && !tracked.size)) return;
	timer = setTimeout(() => {
		timer = undefined;
		// With no tool running only liveness matters: a signal-0 check per pid, no process table.
		const work = running.size ? sample() : Promise.resolve(checkAlive());
		void work.finally(() => schedule(running.size ? sampleEvery() : IDLE_SAMPLE_MS));
	}, ms);
	timer.unref();
}

function checkAlive(): void {
	for (const pid of tracked.keys()) {
		try {
			process.kill(pid, 0);
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "EPERM") tracked.delete(pid);
		}
	}
	emitAll();
}

let last = new Map<string, string>();

function emitAll(): void {
	const by = new Map<string, BackgroundProcess[]>();
	for (const key of new Set([...last.keys(), ...[...tracked.values()].map((t) => t.sessionKey)])) by.set(key, list(key));
	for (const [key, l] of by) {
		const sig = JSON.stringify(l);
		if (last.get(key) === sig) continue;
		if (l.length) last.set(key, sig);
		else last.delete(key);
		onChange(key, l);
	}
}

let queue: Promise<void> = Promise.resolve();

/** Samples run one after another: a tool call that ends during a sample gets a fresh one after it. */
function sample(): Promise<void> {
	queue = queue.then(sampleNow, sampleNow);
	return queue;
}

async function sampleNow(): Promise<void> {
	try {
		const table = await processTable();
		const alive = new Map(table.map((p) => [p.pid, p]));
		// pids can be reused: a tracked pid whose start time changed is a different program.
		for (const [pid, t] of tracked) {
			const p = alive.get(pid);
			if (!p || Math.abs(p.started - t.started) > 2000) tracked.delete(pid);
		}
		// Walk the tree from pi-deck through every family member seen so far, dead or alive.
		let grew = true;
		while (grew) {
			grew = false;
			for (const p of table) {
				if (family.has(p.pid) || !family.has(p.ppid) || own.has(p.pid)) continue;
				family.add(p.pid);
				grew = true;
				const owner = ownerOf(p);
				if (owner && tracked.size < MAX_TRACKED) tracked.set(p.pid, { ...p, ...owner });
			}
		}
		// Orphans: the shell that started them is gone before any sample saw it (posix hands them to
		// init). Taken when they started during a tool call whose command names their program.
		const ancestors = new Set<number>();
		for (let p = alive.get(process.pid), n = 0; p && n < 50; p = alive.get(p.ppid), n++) ancestors.add(p.ppid);
		// A parent younger than its child is a reused pid (Windows hands a dead shell's pid to the
		// next process, often the PowerShell reading this table), so the child is still an orphan.
		const hasParent = (p: Proc) => {
			const parent = alive.get(p.ppid);
			return !!parent && p.ppid !== 1 && parent.started <= p.started + 1000;
		};
		for (const p of table) {
			if (family.has(p.pid) || own.has(p.pid) || ancestors.has(p.pid) || hasParent(p)) continue;
			const owner = ownerOf(p, true);
			if (!owner || tracked.size >= MAX_TRACKED) continue;
			family.add(p.pid);
			tracked.set(p.pid, { ...p, ...owner });
		}
		// Forget dead family members that no live process descends from.
		const parents = new Set(table.map((p) => p.ppid));
		for (const pid of family) if (pid !== process.pid && !alive.has(pid) && !parents.has(pid)) family.delete(pid);
		emitAll();
	} catch {
		/* the process table is best effort */
	}
}

/** The running tool call a new process belongs to: the latest one started before it. For an
 *  orphan, the call's command must also name the program (`nohup python …` → python). */
function ownerOf(p: Proc, orphan = false): { sessionKey: string; toolId: string } | undefined {
	let best: { sessionKey: string; toolId: string; started: number } | undefined;
	for (const [toolId, r] of running) {
		// Children may be stamped a little early; orphans have no parent link to vouch for them, so
		// on Windows (exact start times) they must have started after the call.
		// POSIX start times come from `ps` elapsed seconds, so they can read up to a second early.
		const slack = orphan && process.platform === "win32" ? 100 : 1500;
		if (r.started - slack > p.started || (best && r.started <= best.started)) continue;
		if (orphan && !names(r.command, p.command)) continue;
		best = { sessionKey: r.sessionKey, toolId, started: r.started };
	}
	return best && { sessionKey: best.sessionKey, toolId: best.toolId };
}

const NOT_A_PROGRAM = new Set(["nohup", "disown", "setsid", "start-process", "start", "exec", "null", "dev", "run", "and", "then", "echo", "true", "cd"]);

/** Whether a command line (lowercase) mentions the program a process runs. */
function names(command: string, procCommand: string): boolean {
	if (!command) return false;
	const cmdline = procCommand.toLowerCase();
	for (const raw of command.split(/[\s"'`;&|()<>]+/)) {
		const word = raw.split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat|ps1|sh)$/, "");
		if (word.length >= 3 && !word.startsWith("-") && !NOT_A_PROGRAM.has(word) && cmdline.includes(word)) return true;
	}
	return false;
}

/** Background processes of a session: alive, started by a tool call that has ended, and not a
 *  child of another listed process (a dev server's workers stay under it). */
export function list(sessionKey: string): BackgroundProcess[] {
	// Shells and console hosts are plumbing; what runs under them is what the user cares about.
	const visible = [...tracked.values()].filter((t) => t.sessionKey === sessionKey && t.toolEnded && !SHELL.test(program(t.command)));
	const shown = new Set(visible.map((t) => t.pid));
	const underShown = (t: Tracked) => {
		for (let p = tracked.get(t.ppid), n = 0; p && n < 50; p = tracked.get(p.ppid), n++) if (shown.has(p.pid)) return true;
		return false;
	};
	return visible
		.filter((t) => !underShown(t))
		.sort((a, b) => a.started - b.started)
		.map((t) => ({ pid: t.pid, command: t.command.slice(0, 500), started: t.started }));
}

/** Every program started by this session's tool calls that is still tracked. */
export const sessionPids = (sessionKey: string) => new Set([...tracked.values()].filter((t) => t.sessionKey === sessionKey).map((t) => t.pid));

const SHELL = /^(conhost|sh|bash|dash|zsh|cmd|powershell|pwsh)(\.exe)?$/i;

/** File name of the program a command line starts, with or without quotes around its path. */
const program = (cmd: string) => (cmd.startsWith('"') ? cmd.slice(1, cmd.indexOf('"', 1) >>> 0) : cmd.split(" ")[0]!).split(/[\\/]/).pop() ?? "";

/** Stop a background process and everything under it. Only pids this module tracks. */
export async function stop(sessionKey: string, pid: number): Promise<boolean> {
	const t = tracked.get(pid);
	if (!t || t.sessionKey !== sessionKey) return false;
	const table = await processTable();
	const now = table.find((p) => p.pid === pid);
	if (!now || Math.abs(now.started - t.started) > 2000) {
		tracked.delete(pid);
		emitAll();
		return false;
	}
	if (process.platform === "win32") await run("taskkill", ["/PID", String(pid), "/T", "/F"]).catch(() => {});
	else {
		const kids = new Set([pid]);
		for (let grew = true; grew; ) {
			grew = false;
			for (const p of table) if (kids.has(p.ppid) && !kids.has(p.pid)) (kids.add(p.pid), (grew = true));
		}
		for (const k of kids) {
			try {
				process.kill(k, "SIGTERM");
			} catch {
				/* already gone */
			}
		}
	}
	await sample();
	return true;
}
