// What the agent is doing besides talking: the working line above the composer, the Activity
// sheet (running steps, sub-agents, programs left running in the background) and the Changes
// sheet (the working tree's diff against HEAD).
import { useEffect, useMemo, useState } from "react";
import type { BackgroundProcess, ChatItem } from "../../shared/protocol.ts";
import { api } from "../lib/api.ts";
import { ago, duration } from "../lib/format.ts";
import { toast, useStore } from "../lib/store.ts";
import { type DiffLine, describe, isAgentTool } from "../lib/tools.ts";
import { Agent, Terminal } from "./Icons.tsx";
import { DiffView, type ToolItem } from "./Steps.tsx";
import { Button, Sheet } from "./ui.tsx";

const EMPTY: BackgroundProcess[] = [];

/** Ticks every second while `on`, for live timers. */
function useNow(on: boolean): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!on) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [on]);
	return now;
}

const clockOf = (ms: number) => {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** When the current run started: the last message from the user. */
function runStart(items: ChatItem[]): number | undefined {
	for (let i = items.length - 1; i >= 0; i--) if (items[i]!.kind === "user") return items[i]!.ts;
	return undefined;
}

/** "Working 0:42 · Running npm test" above the composer while the agent works. */
export function WorkingLine({ items, busy, waiting }: { items: ChatItem[]; busy: boolean; waiting: boolean }) {
	const now = useNow(busy);
	if (!busy) return null;
	const start = runStart(items);
	const tool = [...items].reverse().find((i): i is ToolItem => i.kind === "tool" && i.status === "running");
	const step = tool && describe(tool.name, tool.args, true);
	return (
		<div className="mb-1.5 flex min-h-8 items-center gap-2 text-[13px] text-muted" role="status">
			<span className={`spinner flex-none ${waiting ? "text-warn" : "text-brand"}`} aria-hidden="true" />
			<span className="flex-none font-medium text-fg">{waiting ? "Needs you" : "Working"}</span>
			{start && <span className="flex-none tabular-nums">{clockOf(now - start)}</span>}
			{step && (
				<>
					<span aria-hidden="true">·</span>
					<span className="min-w-0 truncate">
						{step.verb} <span className="font-mono">{step.target}</span>
					</span>
				</>
			)}
		</div>
	);
}

/** Count for the header button: steps running, agents running, programs in the background. */
export function useActivityCount(sessionKey: string): number {
	const view = useStore((s) => s.views[sessionKey]);
	return useMemo(() => (view ? view.items.filter((i) => i.kind === "tool" && i.status === "running").length + view.processes.length : 0), [view]);
}

export function ActivitySheet({ sessionKey, onClose }: { sessionKey: string; onClose: () => void }) {
	const view = useStore((s) => s.views[sessionKey]);
	const items = view?.items ?? [];
	const procs = view?.processes ?? EMPTY;
	const tools = items.filter((i): i is ToolItem => i.kind === "tool");
	const running = tools.filter((t) => t.status === "running" && !isAgentTool(t.name));
	const agents = tools.filter((t) => isAgentTool(t.name));
	const now = useNow(running.length > 0 || agents.some((a) => a.status === "running"));
	const [stopping, setStopping] = useState<number>();

	async function stop(pid: number) {
		setStopping(pid);
		try {
			await api.post(`/api/sessions/${sessionKey}/processes/${pid}/stop`);
		} catch (e) {
			toast((e as Error).message, "error");
		}
		setStopping(undefined);
	}

	const section = "flex flex-col gap-1";
	const heading = "px-1 pb-1 text-[13px] font-medium text-muted";
	return (
		<Sheet title="Activity" onClose={onClose} wide>
			<div className="flex flex-col gap-5">
				<section className={section}>
					<h3 className={heading}>Running now</h3>
					{running.length ? (
						running.map((t) => {
							const s = describe(t.name, t.args, true);
							return (
								<div key={t.id} className="flex min-h-11 items-center gap-2.5 rounded-xl bg-sunken px-3">
									<span className="spinner flex-none text-brand" aria-hidden="true" />
									<span className="min-w-0 flex-1 truncate">
										{s.verb} <span className="font-mono text-[13px] text-muted">{s.target}</span>
									</span>
									<span className="flex-none text-[12px] text-faint tabular-nums">{clockOf(now - t.ts)}</span>
								</div>
							);
						})
					) : (
						<p className="px-1 text-[14px] text-muted">No step is running.</p>
					)}
				</section>

				{agents.length > 0 && (
					<section className={section}>
						<h3 className={heading}>Agents</h3>
						{agents.map((t) => (
							<div key={t.id} className="flex min-h-11 items-center gap-2.5 rounded-xl bg-sunken px-3">
								{t.status === "running" ? <span className="spinner flex-none text-brand" aria-hidden="true" /> : <Agent size={17} className={`flex-none ${t.status === "done" ? "text-faint" : "text-bad"}`} />}
								<span className="min-w-0 flex-1 truncate">{describe(t.name, t.args, false).target || t.name}</span>
								<span className="flex-none text-[12px] text-faint tabular-nums">{t.status === "running" ? clockOf(now - t.ts) : t.durationMs !== undefined ? duration(t.durationMs) : t.status}</span>
							</div>
						))}
					</section>
				)}

				<section className={section}>
					<h3 className={heading}>In the background</h3>
					{procs.length ? (
						procs.map((p) => (
							<div key={p.pid} className="flex min-h-12 items-center gap-2.5 rounded-xl bg-sunken py-1.5 pr-1.5 pl-3">
								<Terminal size={17} className="flex-none text-ok" />
								<span className="min-w-0 flex-1">
									<span className="block truncate font-mono text-[13px]" title={p.command}>
										{p.command}
									</span>
									<span className="block text-[12px] text-faint">
										pid {p.pid} · started {ago(p.started)}
									</span>
								</span>
								<Button kind="danger" disabled={stopping === p.pid} onClick={() => void stop(p.pid)}>
									Stop
								</Button>
							</div>
						))
					) : (
						<p className="px-1 text-[14px] text-muted">Nothing. Programs the agent starts and leaves running (a dev server, a watcher) show up here.</p>
					)}
				</section>
			</div>
		</Sheet>
	);
}

// ---------------------------------------------------------------- changes

type Change = { path: string; status: "modified" | "added" | "deleted" | "untracked"; added?: number; removed?: number };

/** Unified diff → per-file lines for DiffView. */
function splitDiff(diff: string): Map<string, DiffLine[]> {
	const out = new Map<string, DiffLine[]>();
	let cur: DiffLine[] | undefined;
	for (const line of diff.split("\n")) {
		const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
		if (head) {
			cur = [];
			out.set(head[2]!, cur);
			continue;
		}
		if (!cur || /^(index |--- |\+\+\+ |new file|deleted file|old mode|new mode|similarity|Binary files)/.test(line)) continue;
		if (line.startsWith("@@")) cur.push({ t: "same", s: line.replace(/^@@ [^@]+ @@ ?/, "⋯ ") });
		else if (line.startsWith("+")) cur.push({ t: "add", s: line.slice(1) });
		else if (line.startsWith("-")) cur.push({ t: "del", s: line.slice(1) });
		else if (line.startsWith(" ")) cur.push({ t: "same", s: line.slice(1) });
	}
	return out;
}

const LABEL: Record<Change["status"], string> = { modified: "M", added: "A", deleted: "D", untracked: "New" };

export function ChangesSheet({ sessionKey, onClose }: { sessionKey: string; onClose: () => void }) {
	const [data, setData] = useState<{ files: Change[]; diff: string; truncated: boolean } | null>(null);
	const [error, setError] = useState<string>();
	const [open, setOpen] = useState<string>();
	useEffect(() => {
		api.get<{ files: Change[]; diff: string; truncated: boolean }>(`/api/sessions/${sessionKey}/changes`).then(setData, (e) => setError(e.message));
	}, [sessionKey]);
	const byFile = useMemo(() => (data ? splitDiff(data.diff) : new Map<string, DiffLine[]>()), [data]);
	return (
		<Sheet title="Changes" onClose={onClose} wide>
			{error ? (
				<p role="alert" className="text-bad">{error}</p>
			) : !data ? (
				<p className="text-muted">Loading…</p>
			) : !data.files.length ? (
				<p className="text-muted">No changes against the last commit.</p>
			) : (
				<div className="flex flex-col gap-1">
					{data.files.map((f) => {
						const lines = byFile.get(f.path);
						const isOpen = open === f.path;
						return (
							<div key={f.path}>
								<button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : f.path)} className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2 text-left hover:bg-sunken">
									<span className={`w-9 flex-none text-center font-mono text-[12px] font-semibold ${f.status === "deleted" ? "text-bad" : f.status === "modified" ? "text-warn" : "text-ok"}`}>{LABEL[f.status]}</span>
									<span className="min-w-0 flex-1 truncate font-mono text-[13px]">{f.path}</span>
									<span className="flex-none font-mono text-[12px] tabular-nums">
										{f.added !== undefined && <span className="text-[var(--diff-add-fg)]">+{f.added} </span>}
										{!!f.removed && <span className="text-[var(--diff-del-fg)]">−{f.removed}</span>}
									</span>
								</button>
								{isOpen && <div className="pb-2 pl-2">{lines?.length ? <DiffView lines={lines} /> : <p className="px-2 text-[13px] text-muted">No text diff (binary, too large or unreadable).</p>}</div>}
							</div>
						);
					})}
					{data.truncated && <p className="px-2 pt-2 text-[12px] text-faint">The diff is long; later files are not shown.</p>}
				</div>
			)}
		</Sheet>
	);
}
