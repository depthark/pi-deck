// Terminals next to the chat: a real PTY per tab, in the session's folder. Each terminal keeps
// its recent output, so a phone that locks and comes back sees what happened meanwhile. Clients
// attach over their own WebSocket (/ws/term/<id>); several can watch one terminal.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { WebSocket } from "ws";
import type { TerminalInfo } from "../shared/protocol.ts";

type Pty = { onData(cb: (d: string) => void): void; onExit(cb: (e: { exitCode: number }) => void): void; write(d: string): void; resize(c: number, r: number): void; kill(): void; pid: number };

interface Term extends TerminalInfo {
	pty: Pty;
	/** The last output, for clients that attach later. */
	buffer: string;
	clients: Set<WebSocket>;
	lastActive: number;
}

const SCROLLBACK = 256 * 1024;
const MAX_TERMINALS = 12;
const IDLE_MS = 12 * 3600_000;
const terms = new Map<string, Term>();
let ptyModule: { spawn: (file: string, args: string[], o: object) => Pty } | null | undefined;

/** The PTY module is loaded on first use: pi-deck still runs where it has no binary. */
async function loadPty() {
	if (ptyModule === undefined) {
		try {
			ptyModule = (await import("@lydell/node-pty")) as unknown as typeof ptyModule;
		} catch {
			ptyModule = null;
		}
	}
	return ptyModule;
}

export interface Shell {
	id: string;
	label: string;
	file: string;
	args: string[];
}

/** Shells on this machine: Git Bash and PowerShell on Windows, the login shell elsewhere. */
export function shells(): Shell[] {
	if (process.platform === "win32") {
		const out: Shell[] = [];
		const pf = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], path.join(os.homedir(), "AppData", "Local", "Programs")].filter(Boolean) as string[];
		const bash = pf.map((p) => path.join(p, "Git", "bin", "bash.exe")).find((p) => fs.existsSync(p));
		if (bash) out.push({ id: "bash", label: "Git Bash", file: bash, args: ["--login", "-i"] });
		const pwsh = pf.map((p) => path.join(p, "PowerShell", "7", "pwsh.exe")).find((p) => fs.existsSync(p));
		if (pwsh) out.push({ id: "pwsh", label: "PowerShell 7", file: pwsh, args: ["-NoLogo"] });
		out.push({ id: "powershell", label: "Windows PowerShell", file: "powershell.exe", args: ["-NoLogo"] });
		out.push({ id: "cmd", label: "Command Prompt", file: process.env.ComSpec || "cmd.exe", args: [] });
		return out;
	}
	const login = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : fs.existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/bash";
	const out: Shell[] = [{ id: "login", label: path.basename(login), file: login, args: ["-l"] }];
	for (const s of ["/bin/bash", "/bin/zsh", "/usr/bin/fish"]) if (s !== login && fs.existsSync(s)) out.push({ id: path.basename(s), label: path.basename(s), file: s, args: ["-l"] });
	return out;
}

const info = (t: Term): TerminalInfo => ({ id: t.id, sessionKey: t.sessionKey, cwd: t.cwd, shell: t.shell, title: t.title, created: t.created, exited: t.exited });

export const list = (sessionKey: string): TerminalInfo[] => [...terms.values()].filter((t) => t.sessionKey === sessionKey).map(info);

export async function create(sessionKey: string, cwd: string, shellId?: string, size = { cols: 100, rows: 30 }): Promise<TerminalInfo> {
	const pty = await loadPty();
	if (!pty) throw new Error("The terminal is not available on this system (no PTY binary for it).");
	if (terms.size >= MAX_TERMINALS) throw new Error(`At most ${MAX_TERMINALS} terminals; close one first.`);
	const all = shells();
	const shell = all.find((s) => s.id === shellId) ?? all[0]!;
	const env = { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor", PI_DECK_TERMINAL: "1" } as Record<string, string>;
	delete env.ELECTRON_RUN_AS_NODE;
	const p = pty.spawn(shell.file, shell.args, { name: "xterm-256color", cols: clamp(size.cols, 20, 400), rows: clamp(size.rows, 5, 200), cwd, env });
	const id = crypto.randomBytes(8).toString("hex");
	const n = list(sessionKey).length + 1;
	const t: Term = { id, sessionKey, cwd, shell: shell.label, title: `${shell.label} ${n}`, created: Date.now(), pty: p, buffer: "", clients: new Set(), lastActive: Date.now() };
	terms.set(id, t);
	p.onData((d) => {
		t.buffer = (t.buffer + d).slice(-SCROLLBACK);
		t.lastActive = Date.now();
		for (const ws of t.clients) if (ws.readyState === 1) ws.send(d);
	});
	p.onExit(({ exitCode }) => {
		t.exited = exitCode;
		const note = `\r\n\x1b[2m[process exited with code ${exitCode}]\x1b[0m\r\n`;
		t.buffer += note;
		for (const ws of t.clients) if (ws.readyState === 1) ws.send(note);
	});
	return info(t);
}

export function kill(id: string, sessionKey: string): boolean {
	const t = terms.get(id);
	if (!t || t.sessionKey !== sessionKey) return false;
	try {
		t.pty.kill();
	} catch {
		/* already gone */
	}
	for (const ws of t.clients) ws.close(1000, "closed");
	terms.delete(id);
	return true;
}

export const exists = (id: string) => terms.has(id);

/** A client attaches: it gets the scrollback, then live output; it sends input and its size. */
export function attach(id: string, ws: WebSocket): void {
	const t = terms.get(id);
	if (!t) return ws.close(4404, "no such terminal");
	t.clients.add(ws);
	if (t.buffer) ws.send(t.buffer);
	ws.on("message", (raw) => {
		let m: { t?: string; d?: unknown; cols?: unknown; rows?: unknown };
		try {
			m = JSON.parse(raw.toString());
		} catch {
			return;
		}
		t.lastActive = Date.now();
		if (m.t === "in" && typeof m.d === "string" && t.exited === undefined) t.pty.write(m.d.slice(0, 64 * 1024));
		else if (m.t === "resize" && t.exited === undefined) t.pty.resize(clamp(Number(m.cols), 20, 400), clamp(Number(m.rows), 5, 200));
	});
	ws.on("close", () => t.clients.delete(ws));
}

function clamp(n: number, lo: number, hi: number): number {
	return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : lo;
}

/** Terminals nobody has touched for half a day go, and all of them when pi-deck stops. */
setInterval(() => {
	const now = Date.now();
	for (const t of terms.values()) if (!t.clients.size && now - t.lastActive > IDLE_MS) kill(t.id, t.sessionKey);
}, 600_000).unref();

/** Closes the terminals of a session that goes away. */
export function killFor(sessionKey: string): void {
	for (const t of [...terms.values()]) if (t.sessionKey === sessionKey) kill(t.id, sessionKey);
}

export function killAll(): void {
	for (const t of [...terms.values()]) kill(t.id, t.sessionKey);
}
