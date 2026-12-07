import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { navigate } from "../lib/router.ts";
import type { Route } from "../lib/store.ts";
import { useStore } from "../lib/store.ts";
import { Chat } from "./Chat.tsx";
import { AgentList, Panels, useNeedsYou } from "./Board.tsx";
import { Board, Chats, Gear, Inbox as InboxIcon, Pulse } from "./Icons.tsx";
import { Pair } from "./Pair.tsx";
import { SessionList } from "./SessionList.tsx";
import { Mascot } from "./Mascot.tsx";
import { QuickPrompt } from "./QuickPrompt.tsx";
import { QuickSwitch } from "./QuickSwitch.tsx";
import { Boundary } from "./ui.tsx";

// Screens away from the chat load on first use: the first paint needs only the list and the chat.
const Inbox = lazy(() => import("./Inbox.tsx").then((m) => ({ default: m.Inbox })));
const Settings = lazy(() => import("./Settings.tsx").then((m) => ({ default: m.Settings })));
const Status = lazy(() => import("./Status.tsx").then((m) => ({ default: m.Status })));

const TABS: { route: Route; label: string; icon: (p: { size?: number }) => ReactNode }[] = [
	{ route: { name: "list" }, label: "Sessions", icon: Chats },
	{ route: { name: "agents" }, label: "Agents", icon: Board },
	{ route: { name: "status" }, label: "Status", icon: Pulse },
	{ route: { name: "inbox" }, label: "Inbox", icon: InboxIcon },
	{ route: { name: "settings" }, label: "Settings", icon: Gear },
];

/** Inbox: unread notifications; Agents: agents waiting for you or failed. */
function useBadges(): Partial<Record<Route["name"], number>> {
	const unread = useStore((s) => s.unread);
	const needs = useNeedsYou();
	return { inbox: unread, agents: needs };
}

function TabBar({ current }: { current: Route["name"] }) {
	const badges = useBadges();
	return (
		<nav aria-label="Main" className="safe-bottom flex-none border-t border-line bg-bg md:hidden">
			<ul className="flex">
				{TABS.map((t) => {
					const on = current === t.route.name;
					return (
						<li key={t.label} className="flex-1">
							<button type="button" aria-current={on ? "page" : undefined} onClick={() => navigate(t.route, true)} className={`relative flex min-h-[52px] w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${on ? "text-brand" : "text-faint"}`}>
								<t.icon size={24} />
								{t.label}
								{!!badges[t.route.name] && (
									<span className="absolute top-1.5 left-1/2 ml-2 min-w-[18px] rounded-full bg-bad px-1 text-[11px] leading-[18px] text-white tabular-nums">{badges[t.route.name]! > 99 ? "99+" : badges[t.route.name]}</span>
								)}
							</button>
						</li>
					);
				})}
			</ul>
		</nav>
	);
}

function SideNav({ current }: { current: Route["name"] }) {
	const badges = useBadges();
	return (
		<nav aria-label="Main" className="flex flex-none gap-1 border-t border-line p-2">
			{TABS.map((t) => {
				// Sessions stays lit while a chat is open: the sidebar is still the session list.
				const on = current === t.route.name || (t.route.name === "list" && current === "session");
				return (
					<button key={t.label} type="button" aria-current={on ? "page" : undefined} onClick={() => navigate(t.route)} className={`relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium ${on ? "bg-brand-soft text-brand" : "text-muted hover:bg-sunken"}`}>
						<t.icon size={18} />
						{t.label}
						{!!badges[t.route.name] && <span className="absolute top-0.5 left-1/2 ml-1.5 min-w-4 rounded-full bg-bad px-1 text-[10px] leading-4 text-white tabular-nums">{badges[t.route.name]}</span>}
					</button>
				);
			})}
		</nav>
	);
}

function Page({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="flex h-full min-w-0 flex-col">
			<header className="safe-top flex-none px-5 pt-3 pb-1 md:pt-5">
				<h1 className="text-[28px] font-bold tracking-tight md:text-[22px]">{title}</h1>
			</header>
			<div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
				<Suspense fallback={<p className="px-5 py-4 text-muted">Loading…</p>}>{children}</Suspense>
			</div>
		</div>
	);
}

function Main({ route }: { route: Route }) {
	switch (route.name) {
		case "session":
			return <Chat key={route.key} sessionKey={route.key} />;
		case "agents":
			return <Panels />;
		case "status":
			return <Page title="Status"><Status /></Page>;
		case "inbox":
			return <Page title="Inbox"><Inbox /></Page>;
		case "settings":
			return <Page title="Settings"><Settings /></Page>;
		default:
			return (
				<div className="hidden h-full flex-col items-center justify-center gap-3 text-center text-muted md:flex">
					<Mascot mood="idle" size={80} />
					<p>Pick a session, or start a new one with +.</p>
				</div>
			);
	}
}

export function App() {
	const auth = useStore((s) => s.auth);
	const route = useStore((s) => s.route);
	const conn = useStore((s) => s.conn);
	const toast = useStore((s) => s.toast);

	const [quick, setQuick] = useState(false);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
				e.preventDefault();
				setQuick((v) => !v);
			}
		};
		addEventListener("keydown", onKey);
		return () => removeEventListener("keydown", onKey);
	}, []);

	if (auth === "checking") return <div className="flex h-full items-center justify-center"><Mascot mood="thinking" size={56} /></div>;
	if (auth === "unpaired") return <Pair />;

	if (route.name === "quick") return <QuickPrompt />;

	const inChat = route.name === "session";
	const sideOnPhone = route.name === "list" || route.name === "agents";
	return (
		<div className="flex h-full flex-col">
			{conn === "closed" && (
				<div role="status" className="safe-top flex-none bg-warn/15 px-4 py-1.5 text-center text-[13px] text-warn">
					Offline. Reconnecting…
				</div>
			)}
			<div className="flex min-h-0 flex-1">
				{/* Wide screens: sidebar with sessions + main pane. Phones: one screen at a time. */}
				{/* On Agents the sidebar holds the agents' cards and the main pane their panels. */}
				<aside className={`h-full w-full flex-col border-line bg-bg md:flex md:w-[300px] md:flex-none md:border-r lg:w-[320px] ${sideOnPhone ? "flex" : "hidden"}`}>
					<div className="min-h-0 flex-1">{route.name === "agents" ? <AgentList /> : <SessionList activeKey={inChat ? route.key : undefined} />}</div>
					<div className="hidden md:block">
						<SideNav current={route.name} />
					</div>
				</aside>
				<main className={`min-w-0 flex-1 bg-bg ${sideOnPhone ? "hidden md:block" : "block"}`}>
					<Boundary resetKey={JSON.stringify(route)}>
						<Main route={route} />
					</Boundary>
				</main>
			</div>
			{!inChat && <TabBar current={route.name} />}
			{quick && <QuickSwitch onClose={() => setQuick(false)} />}
			{toast && (
				<div role={toast.kind === "error" ? "alert" : "status"} className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 md:bottom-6">
					<p className={`toast pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl px-4 py-2.5 text-[14px] shadow-[var(--shadow)] ${toast.action ? "py-1.5 pe-1.5" : ""} ${toast.kind === "error" ? "bg-bad text-white" : "bg-fg text-bg"}`}>
						{toast.text}
						{toast.action && (
							<button type="button" onClick={toast.action.run} className="min-h-9 rounded-xl px-3 font-semibold underline underline-offset-2 hover:opacity-80 focus-visible:outline-current">
								{toast.action.label}
							</button>
						)}
					</p>
				</div>
			)}
		</div>
	);
}
