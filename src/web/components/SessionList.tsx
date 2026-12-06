import { memo, useEffect, useMemo, useState } from "react";
import type { SessionStatus, SessionSummary } from "../../shared/protocol.ts";
import { createSession, loadSessions, loadStatus } from "../lib/actions.ts";
import { ago, folder } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { useStore } from "../lib/store.ts";
import { Bell, Plus, Search } from "./Icons.tsx";
import { Button, Empty, IconButton, Sheet } from "./ui.tsx";

const STATUS_LABEL: Record<SessionStatus, string> = { idle: "", thinking: "Thinking", tool: "Running a tool", waiting: "Needs you", error: "Failed" };
const STATUS_COLOR: Record<SessionStatus, string> = { idle: "", thinking: "text-brand", tool: "text-brand", waiting: "text-warn", error: "text-bad" };

const SessionRow = memo(function SessionRow({ s, active }: { s: SessionSummary; active: boolean }) {
	const busy = s.status !== "idle";
	return (
		<li>
			<a
				href={`/s/${s.key}`}
				onClick={(e) => {
					if (e.metaKey || e.ctrlKey) return;
					e.preventDefault();
					navigate({ name: "session", key: s.key });
				}}
				aria-current={active ? "page" : undefined}
				className={`flex min-h-[60px] flex-col justify-center gap-0.5 rounded-xl px-3 py-2 ${active ? "bg-brand-soft" : "hover:bg-sunken"}`}
			>
				<div className="flex items-baseline gap-2">
					<span className={`min-w-0 flex-1 truncate ${active ? "font-semibold" : "font-medium"}`}>{s.title}</span>
					<span className="flex-none text-[12px] text-faint tabular-nums">{ago(s.modified)}</span>
				</div>
				<div className="flex items-center gap-1.5 text-[13px] text-muted">
					{busy && <span className={`font-medium ${STATUS_COLOR[s.status]}`}>{STATUS_LABEL[s.status]}</span>}
					{busy && <span aria-hidden="true">·</span>}
					<span className="truncate">{s.cwd ? folder(s.cwd) : s.source}</span>
					{s.followed && s.kind === "external" && <Bell size={13} className="flex-none text-faint" aria-label="Notifications on" />}
				</div>
			</a>
		</li>
	);
});

export function SessionList({ activeKey }: { activeKey?: string }) {
	const sessions = useStore((s) => s.sessions);
	const loaded = useStore((s) => s.sessionsLoaded);
	const conn = useStore((s) => s.conn);
	const [q, setQ] = useState("");
	const [results, setResults] = useState<SessionSummary[] | null>(null);
	const [showOld, setShowOld] = useState(false);
	const [creating, setCreating] = useState(false);

	useEffect(() => {
		if (!q.trim()) return setResults(null);
		const t = setTimeout(() => void loadSessions(q.trim()).then(setResults).catch(() => setResults([])), 250);
		return () => clearTimeout(t);
	}, [q]);

	const groups = useMemo(() => {
		const all = Object.values(sessions).sort((a, b) => b.modified - a.modified);
		const current = all.filter((s) => !s.archived);
		const bySource = new Map<string, SessionSummary[]>();
		for (const s of current) {
			const g = s.source === "pi" ? "Terminal" : s.source;
			bySource.set(g, [...(bySource.get(g) ?? []), s]);
		}
		const order = (g: string) => (g === "pi-deck" ? 0 : g === "Terminal" ? 2 : 1);
		return {
			live: [...bySource.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0])),
			old: all.filter((s) => s.archived),
		};
	}, [sessions]);

	return (
		<div className="flex h-full flex-col">
			<header className="safe-top flex-none px-3 pb-2">
				<div className="flex items-center justify-between px-1 pt-3 pb-2">
					<h1 className="text-[22px] font-bold tracking-tight">Sessions</h1>
					<IconButton label="New session" onClick={() => setCreating(true)}>
						<Plus size={22} />
					</IconButton>
				</div>
				<label className="flex items-center gap-2 rounded-xl bg-sunken px-3 focus-within:ring-2 focus-within:ring-brand">
					<Search size={17} className="text-faint" />
					<span className="sr-only">Search sessions</span>
					<input
						type="search"
						value={q}
						onChange={(e) => setQ(e.target.value)}
						placeholder="Search all sessions"
						className="min-h-10 w-full bg-transparent text-[16px] outline-none placeholder:text-faint"
					/>
				</label>
			</header>

			<nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-4" aria-label="Sessions">
				{!loaded ? (
					<p className="px-3 py-6 text-muted">{conn === "closed" ? "Offline. Reconnecting…" : "Loading sessions…"}</p>
				) : results ? (
					results.length ? (
						<ul className="flex flex-col">{results.map((s) => <SessionRow key={s.key} s={s} active={s.key === activeKey} />)}</ul>
					) : (
						<Empty title="No matches">Nothing in your sessions contains “{q}”.</Empty>
					)
				) : groups.live.length || groups.old.length ? (
					<>
						{groups.live.map(([g, list]) => (
							<section key={g} className="mt-2">
								<h2 className="px-3 pt-2 pb-1 text-[13px] font-medium text-muted">{g}</h2>
								<ul className="flex flex-col">{list.map((s) => <SessionRow key={s.key} s={s} active={s.key === activeKey} />)}</ul>
							</section>
						))}
						{groups.old.length > 0 && (
							<section className="mt-3">
								<button type="button" onClick={() => setShowOld(!showOld)} className="min-h-11 w-full rounded-xl px-3 text-left text-[13px] font-medium text-muted hover:bg-sunken">
									{showOld ? "Hide older sessions" : `Older sessions (${groups.old.length})`}
								</button>
								{showOld && <ul className="flex flex-col">{groups.old.map((s) => <SessionRow key={s.key} s={s} active={s.key === activeKey} />)}</ul>}
							</section>
						)}
					</>
				) : (
					<Empty title="No sessions yet" action={<Button kind="primary" onClick={() => setCreating(true)}><Plus size={18} />New session</Button>}>
						Start one here, or use pi in a terminal: its sessions show up in this list.
					</Empty>
				)}
			</nav>
			{creating && <NewSession onClose={() => setCreating(false)} />}
		</div>
	);
}

function NewSession({ onClose }: { onClose: () => void }) {
	const recent = useStore((s) => s.recentCwds);
	const workspace = useStore((s) => s.workspace);
	const status = useStore((s) => s.status);
	const [cwd, setCwd] = useState(recent[0] ?? workspace);
	const [model, setModel] = useState("");
	const [error, setError] = useState<string>();
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!status) void loadStatus().catch(() => {});
	}, [status]);

	const models = status?.pi.models ?? [];
	return (
		<Sheet title="New session" onClose={onClose}>
			<form
				className="flex flex-col gap-4"
				onSubmit={async (e) => {
					e.preventDefault();
					setBusy(true);
					setError(undefined);
					try {
						await createSession(cwd.trim(), model || undefined);
						onClose();
					} catch (err) {
						setError((err as Error).message);
						setBusy(false);
					}
				}}
			>
				<div className="flex flex-col gap-1.5">
					<label htmlFor="new-cwd" className="text-[13px] font-medium text-muted">
						Working folder
					</label>
					<input id="new-cwd" value={cwd} onChange={(e) => setCwd(e.target.value)} list="recent-cwds" spellCheck={false} className="min-h-11 rounded-xl border border-line bg-bg px-3 font-mono text-[15px] outline-none focus:border-brand" />
					<datalist id="recent-cwds">
						{[...new Set([...recent, workspace])].map((c) => (
							<option key={c} value={c} />
						))}
					</datalist>
					<p className="text-[13px] text-muted">pi reads the folder's AGENTS.md and runs its tools there.</p>
				</div>
				<div className="flex flex-col gap-1.5">
					<label htmlFor="new-model" className="text-[13px] font-medium text-muted">
						Model
					</label>
					<select id="new-model" value={model} onChange={(e) => setModel(e.target.value)} className="min-h-11 rounded-xl border border-line bg-bg px-3 text-[15px] outline-none focus:border-brand">
						<option value="">Default{status?.pi.defaultModel ? ` (${status.pi.defaultModel.split("/").pop()})` : ""}</option>
						{models.map((m) => (
							<option key={`${m.provider}/${m.id}`} value={`${m.provider}/${m.id}`}>
								{m.name} · {m.provider}
							</option>
						))}
					</select>
				</div>
				{error && <p role="alert" className="text-bad">{error}</p>}
				<Button kind="primary" type="submit" disabled={busy || !cwd.trim()}>
					{busy ? "Starting…" : "Start session"}
				</Button>
			</form>
		</Sheet>
	);
}
