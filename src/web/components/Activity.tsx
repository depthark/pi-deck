// What the agent is doing besides talking: the working line above the composer and the Activity
// sheet (running steps, sub-agents, programs left running in the background).
import { useEffect, useMemo, useState } from "react";
import type { BackgroundProcess, ChatItem } from "../../shared/protocol.ts";
import { api } from "../lib/api.ts";
import { ago, duration } from "../lib/format.ts";
import { toast, useStore } from "../lib/store.ts";
import { isAgentTool, stepOf } from "../lib/tools.ts";
import { Agent, Terminal } from "./Icons.tsx";
import type { ToolItem } from "./Steps.tsx";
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
	const step = tool && stepOf(tool);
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
							const s = stepOf(t);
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
								<span className="min-w-0 flex-1 truncate">{stepOf(t).target || t.name}</span>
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
