// Which of this machine's servers belong to a session: ports that programs started from pi-deck
// listen on, and localhost addresses the conversation mentions.
import { execFile } from "node:child_process";
import type { ChatItem, PreviewServer } from "../shared/protocol.ts";
import { processTable, sessionPids } from "./processes.ts";

function run(cmd: string, args: string[]): Promise<string> {
	return new Promise((resolve) => execFile(cmd, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 10_000 }, (_e, out) => resolve(String(out ?? ""))));
}

/** `netstat -ano`. The state column is translated on some systems; a listener is known by its
 *  foreign address, which has port 0. */
export function parseNetstat(out: string): Map<number, number> {
	const ports = new Map<number, number>();
	for (const l of out.split(/\r?\n/)) {
		const m = /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+.*?(\d+)\s*$/.exec(l);
		if (m) ports.set(Number(m[1]), Number(m[2]));
	}
	return ports;
}

/** `lsof -Fpn`: a p line (pid), then its n lines (address:port). */
export function parseLsof(out: string): Map<number, number> {
	const ports = new Map<number, number>();
	let pid = 0;
	for (const l of out.split("\n")) {
		if (l[0] === "p") pid = Number(l.slice(1));
		const m = l[0] === "n" && /:(\d+)$/.exec(l);
		if (m) ports.set(Number(m[1]), pid);
	}
	return ports;
}

/** `ss -ltnpH`; without rights to see the owner the pid is 0. */
export function parseSs(out: string): Map<number, number> {
	const ports = new Map<number, number>();
	for (const l of out.split("\n")) {
		const m = /^\S+\s+\d+\s+\d+\s+\S+:(\d+)\s/.exec(l);
		if (m) ports.set(Number(m[1]), Number(/pid=(\d+)/.exec(l)?.[1] ?? 0));
	}
	return ports;
}

/** Listening TCP ports and the pid behind each. */
export async function listeners(): Promise<Map<number, number>> {
	if (process.platform === "win32") return parseNetstat(await run("netstat", ["-ano"]));
	const ss = process.platform === "linux" ? parseSs(await run("ss", ["-ltnpH"])) : new Map<number, number>();
	return ss.size ? ss : parseLsof(await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]));
}

/** Local ports named in the conversation, the latest first. */
export function mentionedPorts(items: ChatItem[]): number[] {
	const found = new Set<number>();
	for (const it of items.slice(-200).reverse()) {
		const text = it.kind === "tool" ? it.output : it.kind === "assistant" ? it.blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n") : "";
		// Servers color their address: strip the codes, or the port ends up split.
		const plain = text.replace(/\u001b\[[0-9;]*m/g, "");
		for (const m of [...plain.matchAll(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/gi)].reverse()) found.add(Number(m[1]));
	}
	return [...found].filter((p) => p > 0 && p < 65536);
}

export async function sessionServers(key: string, items: ChatItem[], skip: number[]): Promise<PreviewServer[]> {
	const [open, table] = await Promise.all([listeners(), processTable().catch(() => [])]);
	const procs = new Map(table.map((p) => [p.pid, p]));
	const roots = sessionPids(key);
	const out = new Map<number, PreviewServer>();
	const add = (port: number) => {
		const pid = open.get(port);
		if (pid === undefined || skip.includes(port) || out.has(port)) return;
		out.set(port, { port, command: (procs.get(pid)?.command ?? "").slice(0, 200) });
	};
	for (const [port, pid] of open) {
		for (let p = procs.get(pid), n = 0; p && n < 50; p = procs.get(p.ppid), n++) {
			if (!roots.has(p.pid)) continue;
			add(port);
			break;
		}
	}
	for (const port of mentionedPorts(items)) add(port);
	return [...out.values()].slice(0, 12);
}
