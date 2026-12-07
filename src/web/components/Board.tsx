// Agents: every active session as a card that says what its agent does (needs you, failed,
// working, done, idle), with Allow / Deny on the card. On a wide screen a card opens in one of up
// to four panels side by side, each a live chat; on a phone it opens the chat.
import { memo, useEffect, useMemo, useState } from "react";
import type { SessionSummary } from "../../shared/protocol.ts";
import { answerApproval, loadSessions } from "../lib/actions.ts";
import { ago, folder } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { setPanels, useStore } from "../lib/store.ts";
import { type AgentState, agentState, STATE_LABEL, STATE_RANK, STATE_TEXT, StateMark } from "./AgentState.tsx";
import { Chat } from "./Chat.tsx";
import { Mascot } from "./Mascot.tsx";
import { colorVar } from "./SessionMenu.tsx";
import { Button, Empty } from "./ui.tsx";

/** Panels need room: from tablet width up. */
export const WIDE = "(min-width: 768px)";

export function useWide(): boolean {
	const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
	useEffect(() => {
		const m = matchMedia(WIDE);
		const on = () => setWide(m.matches);
		m.addEventListener("change", on);
		return () => m.removeEventListener("change", on);
	}, []);
	return wide;
}

/** Active means inside the live window, or anything that is not idle. */
function useAgents(): SessionSummary[] {
	const sessions = useStore((s) => s.sessions);
	return useMemo(
		() =>
			Object.values(sessions)
				.filter((s) => !s.archived || agentState(s) !== "idle")
				.sort((a, b) => STATE_RANK[agentState(a)] - STATE_RANK[agentState(b)] || b.modified - a.modified),
		[sessions],
	);
}

/** How many agents wait for a person, for the tab's badge. */
export function useNeedsYou(): number {
	const sessions = useStore((s) => s.sessions);
	return useMemo(() => Object.values(sessions).filter((s) => s.status === "waiting" || (s.status === "error" && !s.archived)).length, [sessions]);
}

function open(key: string, wide: boolean, panels: string[]): void {
	if (!wide) return navigate({ name: "session", key });
	if (!panels.includes(key)) setPanels([...panels, key]);
	document.getElementById(`panel-${key}`)?.querySelector("textarea")?.focus();
}

const Card = memo(function Card({ s, state, inPanel, onOpen }: { s: SessionSummary; state: AgentState; inPanel: boolean; onOpen: (key: string) => void }) {
	const [busy, setBusy] = useState(false);
	const answer = async (allow: boolean) => {
		if (!s.ask) return;
		setBusy(true);
		await answerApproval(s.ask.approvalId, allow);
		setBusy(false);
	};
	return (
		<li className={`relative rounded-2xl border bg-surface p-3 ${inPanel ? "border-brand" : "border-line"} ${state === "waiting" ? "ring-1 ring-warn/40" : ""}`}>
			{s.color && <span aria-hidden="true" className="absolute top-3 bottom-3 left-0 w-1 rounded-full" style={{ background: colorVar(s.color) }} />}
			<div className="flex items-center gap-2 text-[13px]">
				<StateMark state={state} />
				<span className={`font-semibold ${STATE_TEXT[state]}`}>{STATE_LABEL[state]}</span>
				<span className="min-w-0 flex-1 truncate text-faint">
					{s.source}
					{s.cwd ? ` · ${folder(s.cwd)}` : ""}
				</span>
				<span className="flex-none text-[12px] text-faint tabular-nums">{ago(s.modified)}</span>
			</div>
			<h2 className="mt-1 truncate text-[15px] font-semibold">
				<a
					href={`/s/${s.key}`}
					title={s.title}
					onClick={(e) => {
						if (e.metaKey || e.ctrlKey) return;
						e.preventDefault();
						onOpen(s.key);
					}}
					className="rounded-md after:absolute after:inset-0 after:rounded-2xl after:content-['']"
				>
					{s.title}
				</a>
			</h2>
			{s.activity && <p className="mt-0.5 truncate font-mono text-[12px] text-muted">{s.activity}</p>}
			{s.ask ? (
				<div className="relative z-10 mt-2.5 flex flex-col gap-2 rounded-xl bg-sunken p-2.5">
					<p className="text-[13px]">
						Approve <b>{s.ask.tool}</b>?<code className="mt-0.5 block truncate font-mono text-[12px] text-muted">{s.ask.detail}</code>
					</p>
					<div className="flex gap-2">
						<Button small onClick={() => void answer(false)} disabled={busy} className="flex-1">
							Deny
						</Button>
						<Button small kind="primary" onClick={() => void answer(true)} disabled={busy} className="flex-1">
							Allow
						</Button>
					</div>
				</div>
			) : (
				state === "waiting" && <p className="mt-1.5 text-[13px] text-warn">The agent asks something; open it to answer.</p>
			)}
		</li>
	);
});

/** The cards: the sidebar of the Agents screen on wide screens, the whole screen on a phone. */
export function AgentList() {
	const agents = useAgents();
	const panels = useStore((s) => s.panels);
	const loaded = useStore((s) => s.sessionsLoaded);
	const wide = useWide();
	useEffect(() => {
		if (!loaded) void loadSessions();
	}, [loaded]);
	const counts = useMemo(() => {
		const c: Record<AgentState, number> = { waiting: 0, error: 0, working: 0, done: 0, idle: 0 };
		for (const s of agents) c[agentState(s)]++;
		return c;
	}, [agents]);

	return (
		<div className="flex h-full flex-col">
			<header className="safe-top flex-none px-4 pt-3 pb-2 md:pt-4">
				<h1 className="text-[28px] font-bold tracking-tight md:text-[22px]">Agents</h1>
				<p className="text-[13px] text-muted" aria-live="polite">
					{(["waiting", "error", "working", "done"] as const)
						.filter((k) => counts[k])
						.map((k) => `${counts[k]} ${STATE_LABEL[k].toLowerCase()}`)
						.join(" · ") || "Nobody is working right now."}
				</p>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
				{agents.length ? (
					<ul className="flex flex-col gap-2">
						{agents.map((s) => (
							<Card key={s.key} s={s} state={agentState(s)} inPanel={wide && panels.includes(s.key)} onOpen={(k) => open(k, wide, panels)} />
						))}
					</ul>
				) : (
					<Empty title="No active sessions">Sessions from the last hours show up here with what their agent is doing.</Empty>
				)}
			</div>
		</div>
	);
}

/** Up to four live chats side by side. */
export function Panels() {
	const panels = useStore((s) => s.panels);
	const sessions = useStore((s) => s.sessions);
	const loaded = useStore((s) => s.sessionsLoaded);
	// A panel whose session was deleted closes.
	useEffect(() => {
		if (loaded && panels.some((k) => !sessions[k])) setPanels(panels.filter((k) => sessions[k]));
	}, [loaded, panels, sessions]);

	if (!panels.length) {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-muted">
				<Mascot mood="idle" size={72} />
				<p>Pick an agent on the left to open it here. Up to four run side by side.</p>
			</div>
		);
	}
	const cols = panels.length === 1 ? "grid-cols-1" : panels.length === 2 ? "grid-cols-2" : panels.length === 3 ? "grid-cols-2 2xl:grid-cols-3" : "grid-cols-2";
	const rows = panels.length === 4 || panels.length === 3 ? "grid-rows-2 2xl:grid-rows-1" : "grid-rows-1";
	return (
		<div className={`grid h-full gap-px bg-line ${cols} ${panels.length === 4 ? "grid-rows-2" : rows}`}>
			{panels.map((k, i) => (
				<section key={k} id={`panel-${k}`} aria-label={sessions[k]?.title ?? "Session"} className={`min-h-0 min-w-0 bg-bg ${panels.length === 3 && i === 2 ? "col-span-2 2xl:col-span-1" : ""}`}>
					<Chat sessionKey={k} pane={{ onClose: () => setPanels(panels.filter((p) => p !== k)) }} />
				</section>
			))}
		</div>
	);
}
