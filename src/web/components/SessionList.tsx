import { memo, useEffect, useMemo, useState } from "react";
import type { SessionStatus, SessionSummary } from "../../shared/protocol.ts";
import { createSession, loadSessions, loadStatus } from "../lib/actions.ts";
import { ago, folder } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { useStore } from "../lib/store.ts";
import { Bell, More, Pin, Plus, Search } from "./Icons.tsx";
import { type Choice, choiceReady, RepoPicker, startLabel, toTarget, withWorktree, WorktreeOption } from "./Repo.tsx";
import { colorVar, SessionMenu } from "./SessionMenu.tsx";
import { Button, Empty, IconButton, Sheet } from "./ui.tsx";

const STATUS_LABEL: Record<SessionStatus, string> = { idle: "", thinking: "Thinking", tool: "Running a tool", waiting: "Needs you", error: "Failed" };
const STATUS_COLOR: Record<SessionStatus, string> = { idle: "", thinking: "text-brand", tool: "text-brand", waiting: "text-warn", error: "text-bad" };

/** Working, waiting for you or failed: a dot in the row; a changed session you have not opened: a filled one. */
function StateDot({ s, unseen }: { s: SessionSummary; unseen: boolean }) {
	if (s.status === "thinking" || s.status === "tool") return <span className="spinner h-3 w-3 flex-none self-center border-[1.5px] text-brand" role="img" aria-label="Working" />;
	if (s.status === "waiting") return <span className="h-2.5 w-2.5 flex-none self-center rounded-full bg-warn" role="img" aria-label="Needs you" />;
	if (s.status === "error") return <span className="h-2.5 w-2.5 flex-none self-center rounded-full bg-bad" role="img" aria-label="Failed" />;
	if (unseen) return <span className="h-2.5 w-2.5 flex-none self-center rounded-full bg-brand" role="img" aria-label="New activity" />;
	return null;
}

const SessionRow = memo(function SessionRow({ s, active, onMenu, unseen }: { s: SessionSummary; active: boolean; onMenu: (key: string) => void; unseen: boolean }) {
	const busy = s.status !== "idle";
	return (
		<li className={`group relative flex items-stretch rounded-xl ${active ? "bg-brand-soft" : "hover:bg-sunken"}`}>
			{s.color && <span aria-hidden="true" className="absolute top-2.5 bottom-2.5 left-0.5 w-1 rounded-full" style={{ background: colorVar(s.color) }} />}
			<a
				href={`/s/${s.key}`}
				onClick={(e) => {
					if (e.metaKey || e.ctrlKey) return;
					e.preventDefault();
					navigate({ name: "session", key: s.key });
				}}
				aria-current={active ? "page" : undefined}
				className="flex min-h-[60px] min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-xl py-2 pr-1 pl-3"
			>
				<div className="flex items-baseline gap-2">
					<StateDot s={s} unseen={unseen && !active} />
					{s.pinned && <Pin size={13} className="flex-none self-center text-faint" aria-label="Pinned" />}
					<span title={s.title} className={`min-w-0 flex-1 truncate ${active || unseen ? "font-semibold" : "font-medium"}`}>{s.title}</span>
					<span className="flex-none text-[12px] text-faint tabular-nums">{ago(s.modified)}</span>
				</div>
				<div className="flex items-center gap-1.5 text-[13px] text-muted">
					{busy && <span className={`font-medium ${STATUS_COLOR[s.status]}`}>{STATUS_LABEL[s.status]}</span>}
					{busy && <span aria-hidden="true">·</span>}
					<span className="truncate">{s.cwd ? folder(s.cwd) : s.source}</span>
					{s.followed && s.kind === "external" && <Bell size={13} className="flex-none text-faint" aria-label="Notifications on" />}
				</div>
			</a>
			<button
				type="button"
				aria-label={`Name, pin, color, delete: ${s.title}`}
				onClick={() => onMenu(s.key)}
				className="flex w-10 flex-none items-center justify-center rounded-xl text-faint hover:text-fg focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100"
			>
				<More size={18} />
			</button>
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
	const [menuKey, setMenuKey] = useState<string>();
	const seen = useStore((s) => s.seen);
	const menuFor = menuKey ? sessions[menuKey] ?? results?.find((r) => r.key === menuKey) : undefined;
	// Sessions never opened on this device are not "unseen": only changes after a first look count.
	const row = (s: SessionSummary) => <SessionRow key={s.key} s={s} active={s.key === activeKey} onMenu={setMenuKey} unseen={seen[s.key] !== undefined && s.modified > seen[s.key]!} />;

	useEffect(() => {
		if (!q.trim()) return setResults(null);
		const t = setTimeout(() => void loadSessions(q.trim()).then(setResults).catch(() => setResults([])), 250);
		return () => clearTimeout(t);
	}, [q]);

	const groups = useMemo(() => {
		const all = Object.values(sessions).sort((a, b) => b.modified - a.modified);
		// Sessions that work or wait for you come first, like an agent dashboard; then pinned ones.
		const working = (s: SessionSummary) => s.status === "thinking" || s.status === "tool" || s.status === "waiting";
		const active = all.filter(working);
		const pinned = all.filter((s) => s.pinned && !working(s));
		const current = all.filter((s) => !s.archived && !s.pinned && !working(s));
		const bySource = new Map<string, SessionSummary[]>();
		for (const s of current) {
			const g = s.source === "pi" ? "Terminal" : s.source;
			bySource.set(g, [...(bySource.get(g) ?? []), s]);
		}
		const order = (g: string) => (g === "pi-deck" ? 0 : g === "Terminal" ? 2 : 1);
		return {
			active,
			pinned,
			live: [...bySource.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0])),
			old: all.filter((s) => s.archived && !s.pinned && !working(s)),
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
						<ul className="flex flex-col">{results.map(row)}</ul>
					) : (
						<Empty title="No matches">Nothing in your sessions contains “{q}”.</Empty>
					)
				) : groups.active.length || groups.pinned.length || groups.live.length || groups.old.length ? (
					<>
						{groups.active.length > 0 && (
							<section className="mt-2">
								<h2 className="px-3 pt-2 pb-1 text-[13px] font-medium text-muted">Active</h2>
								<ul className="flex flex-col">{groups.active.map(row)}</ul>
							</section>
						)}
						{groups.pinned.length > 0 && (
							<section className="mt-2">
								<h2 className="px-3 pt-2 pb-1 text-[13px] font-medium text-muted">Pinned</h2>
								<ul className="flex flex-col">{groups.pinned.map(row)}</ul>
							</section>
						)}
						{groups.live.map(([g, list]) => (
							<section key={g} className="mt-2">
								<h2 className="px-3 pt-2 pb-1 text-[13px] font-medium text-muted">{g}</h2>
								<ul className="flex flex-col">{list.map(row)}</ul>
							</section>
						))}
						{groups.old.length > 0 && (
							<section className="mt-3">
								<button type="button" onClick={() => setShowOld(!showOld)} className="min-h-11 w-full rounded-xl px-3 text-left text-[13px] font-medium text-muted hover:bg-sunken">
									{showOld ? "Hide older sessions" : `Older sessions (${groups.old.length})`}
								</button>
								{showOld && <ul className="flex flex-col">{groups.old.map(row)}</ul>}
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
			{menuFor && <SessionMenu s={menuFor} onClose={() => setMenuKey(undefined)} />}
		</div>
	);
}

function NewSession({ onClose }: { onClose: () => void }) {
	const recent = useStore((s) => s.recentCwds);
	const status = useStore((s) => s.status);
	const [choice, setChoice] = useState<Choice | undefined>(() => (recent[0] ? { kind: "folder", path: recent[0], label: folder(recent[0]) } : undefined));
	const [model, setModel] = useState("");
	const [worktree, setWorktree] = useState({ on: false, name: "" });
	const [error, setError] = useState<string>();
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!status) void loadStatus().catch(() => {});
	}, [status]);

	const models = status?.pi.models ?? [];
	return (
		<Sheet title="New session" onClose={onClose} wide>
			<form
				className="flex flex-col gap-4"
				onSubmit={async (e) => {
					e.preventDefault();
					setBusy(true);
					setError(undefined);
					if (!choice) return;
					try {
						await createSession(withWorktree(toTarget(choice), worktree), model || undefined);
						onClose();
					} catch (err) {
						setError((err as Error).message);
						setBusy(false);
					}
				}}
			>
				<div className="flex flex-col gap-1.5">
					<span className="text-[13px] font-medium text-muted">Repository</span>
					<RepoPicker value={choice} onChange={setChoice} />
					<p className="text-[13px] text-muted">pi reads the folder's AGENTS.md and runs its tools there. GitHub and GitLab repositories are cloned into your workspace the first time.</p>
				</div>
				<WorktreeOption value={worktree} onChange={setWorktree} disabled={choice?.kind === "new"} />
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
				<Button kind="primary" type="submit" disabled={busy || !choiceReady(choice)}>
					{startLabel(choice, busy)}
				</Button>
			</form>
		</Sheet>
	);
}
