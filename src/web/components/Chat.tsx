import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatItem, SessionStatus } from "../../shared/protocol.ts";
import { loadSession, loadStatus, resumeSession, setFollow } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { folder, toolSummary } from "../lib/format.ts";
import { line, type Mood } from "../lib/persona.ts";
import { usePrefs } from "../lib/prefs.ts";
import { back, navigate } from "../lib/router.ts";
import { watch } from "../lib/socket.ts";
import { setState, toast, useStore } from "../lib/store.ts";
import { Composer } from "./Composer.tsx";
import { ActivitySheet, useActivityCount, WorkingLine } from "./Activity.tsx";
import { FilesSheet } from "./Files.tsx";
import { BranchesSheet, ModelControls } from "./Branches.tsx";
import { Activity, Back, Bell, BellOff, Branch, Close, External, Folder, Globe, More, TerminalWindow } from "./Icons.tsx";
import { Preview } from "./Preview.tsx";
import { TerminalPanel } from "./Terminal.tsx";
import { Mascot } from "./Mascot.tsx";
import { RepoBar } from "./Repo.tsx";
import { ApprovalCard, DialogCard, MessageList, type UserActions } from "./Messages.tsx";
import { SessionMenu } from "./SessionMenu.tsx";
import { Button, Empty, IconButton } from "./ui.tsx";

/** Status plus short moods: "done" and "error" show for a moment after a run ends. */
function useMood(status: SessionStatus | undefined): { mood: Mood; seconds?: number } {
	const [flash, setFlash] = useState<{ mood: Mood; seconds?: number } | null>(null);
	const prev = useRef(status);
	const started = useRef<number>(0);
	useEffect(() => {
		const was = prev.current;
		prev.current = status;
		if (status && status !== "idle" && status !== "error" && (!was || was === "idle" || was === "error")) started.current = Date.now();
		if (was && was !== "idle" && was !== "error" && status === "idle") {
			setFlash({ mood: "done", seconds: started.current ? Math.round((Date.now() - started.current) / 1000) : undefined });
			const t = setTimeout(() => setFlash(null), 3800);
			return () => clearTimeout(t);
		}
		if (status === "error" && was !== "error") {
			setFlash({ mood: "error" });
			const t = setTimeout(() => setFlash(null), 3000);
			return () => clearTimeout(t);
		}
		setFlash(null);
	}, [status]);
	if (flash) return flash;
	return { mood: status === "error" ? "idle" : ((status ?? "idle") as Mood) };
}

function lastTool(items: ChatItem[]) {
	for (let i = items.length - 1; i >= 0; i--) {
		const it = items[i]!;
		if (it.kind === "tool") return it.status === "running" ? it : undefined;
		if (it.kind === "assistant") return undefined;
	}
	return undefined;
}

/** A full-screen chat, or with `pane` one of the board's panels: a smaller header with Open and Close. */
export function Chat({ sessionKey, pane }: { sessionKey: string; pane?: { onClose: () => void } }) {
	const summary = useStore((s) => s.sessions[sessionKey]);
	const view = useStore((s) => s.views[sessionKey]);
	const status = useStore((s) => s.status);
	const persona = useStore((s) => s.settings?.persona ?? "default");
	const { quips } = usePrefs();
	const st = view?.state?.status ?? summary?.status;
	const { mood, seconds } = useMood(st);
	const [seed] = useState(() => Math.floor(Math.random() * 100));
	const [menu, setMenu] = useState(false);
	const [activity, setActivity] = useState(false);
	const activeCount = useActivityCount(sessionKey);
	const [termOpen, setTermOpen] = useState(false);
	const [filesOpen, setFilesOpen] = useState(false);
	const [preview, setPreview] = useState(false);
	const canPreview = !!status?.features.preview && !!summary?.cwd;
	// In a panel the board keeps the page heading.
	const Heading = pane ? "h2" : "h1";

	useEffect(() => {
		const release = watch(sessionKey);
		void loadSession(sessionKey);
		if (!status) void loadStatus().catch(() => {});
		return release;
	}, [sessionKey]); // eslint-disable-line react-hooks/exhaustive-deps

	const items = view?.items ?? [];
	const tool = lastTool(items);
	const quip = line(persona, mood, { tool: tool?.name, detail: tool ? toolSummary(tool.name, tool.args).slice(0, 60) : undefined, seconds }, seed);
	const busy = st === "thinking" || st === "tool" || st === "waiting";
	const deck = summary?.kind === "deck";
	const terminal = summary?.kind === "external" && summary.source === "pi";
	const model = view?.state?.model ?? summary?.model;
	const ctx = view?.state?.context;
	const [branches, setBranches] = useState(false);

	const userActions = useMemo<UserActions>(
		() => ({
			rewind: async (index) => {
				try {
					const r = await api.post<{ text: string }>(`/api/sessions/${sessionKey}/rewind`, { index });
					setState({ insert: { key: sessionKey, text: r.text, replace: true } });
					toast("Back before that message. The rest is kept under Branches.");
				} catch (e) {
					toast((e as Error).message, "error");
				}
			},
			fork: async (index) => {
				try {
					const r = await api.post<{ key: string; text: string }>(`/api/sessions/${sessionKey}/fork`, { index });
					setState({ insert: { key: r.key, text: r.text, replace: true } });
					navigate({ name: "session", key: r.key });
				} catch (e) {
					toast((e as Error).message, "error");
				}
			},
		}),
		[sessionKey],
	);

	return (
		<div className="flex h-full min-w-0">
			<div className="flex h-full min-w-0 flex-1 flex-col">
				<header className={`flex-none border-b border-line bg-bg ${pane ? "" : "safe-top"}`}>
					<div className={`flex items-center gap-1 ${pane ? "min-h-12 px-2" : "min-h-14 px-1.5 md:px-4"}`}>
						{!pane && (
							<IconButton label="Back to sessions" onClick={back} className="md:hidden">
								<Back size={22} />
							</IconButton>
						)}
						<Mascot mood={mood} size={pane ? 24 : 30} />
						<div className="ml-2 min-w-0 flex-1">
							<Heading title={summary?.title} className={`truncate font-semibold leading-tight ${pane ? "text-[14px]" : "text-[16px]"}`}>{summary?.title ?? "Session"}</Heading>
							<p className="truncate font-mono text-[12px] text-muted" aria-live="polite">
								{quips && busy ? quip : [summary?.source, summary?.cwd ? folder(summary.cwd) : "", model?.split("/").pop()].filter(Boolean).join(" · ")}
							</p>
						</div>
						{!pane && ctx?.percent != null && (
							<div className="hidden flex-none items-center gap-2 pr-2 sm:flex" title={`Context ${Math.round(ctx.percent)}% of ${ctx.window.toLocaleString()} tokens`}>
								<div className="h-1.5 w-16 overflow-hidden rounded-full bg-sunken">
									<div className={`h-full rounded-full ${ctx.percent > 85 ? "bg-warn" : "bg-brand"}`} style={{ width: `${Math.min(100, ctx.percent)}%` }} />
								</div>
								<span className="text-[12px] text-faint tabular-nums">{Math.round(ctx.percent)}%</span>
							</div>
						)}
						{deck && !pane && (
							<div className="hidden lg:block">
								<ModelControls sessionKey={sessionKey} busy={busy} compact />
							</div>
						)}
						{summary?.kind === "external" && (
							<IconButton label={summary.followed ? "Stop notifications for this session" : "Notify me when this session finishes"} onClick={() => void setFollow(sessionKey, !summary.followed)} active={summary.followed}>
								{summary.followed ? <Bell /> : <BellOff />}
							</IconButton>
						)}
						{summary?.cwd && (
							// Wide screens only; on phones both are in the ⋯ menu.
							<span className="hidden sm:contents">
								<IconButton label="Files" onClick={() => setFilesOpen(true)}>
									<Folder />
								</IconButton>
								<IconButton label={termOpen ? "Hide the terminal" : "Terminal"} onClick={() => setTermOpen(!termOpen)} active={termOpen}>
									<TerminalWindow />
								</IconButton>
								{canPreview && (
									<IconButton label={preview ? "Hide the preview" : "Preview the app"} onClick={() => setPreview(!preview)} active={preview}>
										<Globe />
									</IconButton>
								)}
							</span>
						)}
						{summary && (
							<div className="relative">
								<IconButton label={activeCount ? `Activity, ${activeCount} running` : "Activity"} onClick={() => setActivity(true)} active={activeCount > 0}>
									<Activity />
								</IconButton>
								{activeCount > 0 && (
									<span aria-hidden="true" className="pointer-events-none absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-brand-fg tabular-nums">
										{activeCount}
									</span>
								)}
							</div>
						)}
						{summary && (
							<IconButton label="More: name, pin, color, delete, model, branches, files, terminal, preview" onClick={() => setMenu(true)}>
								<More />
							</IconButton>
						)}
						{pane && (
							<>
								<IconButton label="Open on its own" onClick={() => navigate({ name: "session", key: sessionKey })}>
									<External size={18} />
								</IconButton>
								<IconButton label="Close this panel" onClick={pane.onClose}>
									<Close size={18} />
								</IconButton>
							</>
						)}
					</div>
				</header>
				{menu && summary && (
					<SessionMenu
						s={summary}
						onClose={() => setMenu(false)}
						rowActions={
							deck && (
								<Button small onClick={() => (setMenu(false), setBranches(true))}>
									<Branch size={16} />
									Branches
								</Button>
							)
						}
						extra={
							deck && (
								<div className="lg:hidden">
									<ModelControls sessionKey={sessionKey} busy={busy} />
								</div>
							)
						}
						// On phones the header has room for two buttons; files and the terminal live here.
						actions={
							summary.cwd
								? [
										{ label: "Files", icon: <Folder size={16} />, onClick: () => (setMenu(false), setFilesOpen(true)) },
										{ label: termOpen ? "Hide the terminal" : "Terminal", icon: <TerminalWindow size={16} />, onClick: () => (setMenu(false), setTermOpen(!termOpen)) },
										...(canPreview ? [{ label: "Preview", icon: <Globe size={16} />, onClick: () => (setMenu(false), setPreview(true)) }] : []),
									]
								: []
						}
					/>
				)}
				{branches && <BranchesSheet sessionKey={sessionKey} onClose={() => setBranches(false)} />}
				{filesOpen && <FilesSheet sessionKey={sessionKey} onClose={() => setFilesOpen(false)} />}
				{activity && <ActivitySheet sessionKey={sessionKey} onClose={() => setActivity(false)} />}

				{view?.error && !items.length ? (
					<Empty title="Could not open this session" action={<Button onClick={() => void loadSession(sessionKey)}>Try again</Button>}>
						{view.error}
					</Empty>
				) : view?.loading && !items.length ? (
					<div className="flex flex-1 items-center justify-center text-muted">Loading…</div>
				) : !items.length ? (
					<div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
						<Mascot mood="idle" size={72} />
						<p className="text-muted">{summary?.cwd ? `Working in ${summary.cwd}.` : "New session."} Ask for anything; tool calls show up here as they run.</p>
					</div>
				) : (
					<MessageList
						items={items}
						actions={deck && summary?.writable && !busy ? userActions : undefined}
						footer={
							view && (view.approvals.length > 0 || view.dialogs.length > 0) ? (
								<div className="flex flex-col gap-3">
									{view.approvals.map((a) => <ApprovalCard key={a.id} a={a} />)}
									{view.dialogs.map((d) => <DialogCard key={d.id} d={d} />)}
								</div>
							) : undefined
						}
					/>
				)}

				{termOpen && <TerminalPanel sessionKey={sessionKey} onClose={() => setTermOpen(false)} />}

				{summary?.writable ? (
					<Composer
						key={sessionKey}
						sessionKey={sessionKey}
						busy={busy}
						deck={deck}
						status={<WorkingLine items={items} busy={busy} waiting={st === "waiting"} />}
						footer={pane ? undefined : <RepoBar sessionKey={sessionKey} deck={deck} busy={busy} empty={!items.some((i) => i.kind === "user" || i.kind === "assistant")} model={model} />}
					/>
				) : summary ? (
					<div className="safe-bottom flex-none border-t border-line px-4 py-3">
						<div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
							<p className="text-[14px] text-muted">
								{terminal ? "This session was started in a terminal. Continue it here to send messages." : `This session runs in ${summary.source}. You can follow it here; reply in ${summary.source}.`}
							</p>
							{terminal && (
								<Button kind="primary" onClick={() => void resumeSession(sessionKey)}>
									Continue in pi-deck
								</Button>
							)}
						</div>
					</div>
				) : null}
			</div>
			{preview && <Preview key={sessionKey} sessionKey={sessionKey} pane={!!pane} onClose={() => setPreview(false)} />}
		</div>
	);
}
