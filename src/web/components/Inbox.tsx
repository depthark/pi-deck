import { useEffect } from "react";
import type { NotificationKind } from "../../shared/protocol.ts";
import { loadNotifications } from "../lib/actions.ts";
import { ago } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { setState, useStore } from "../lib/store.ts";
import { Empty } from "./ui.tsx";

const KIND: Record<NotificationKind, { label: string; color: string }> = {
	done: { label: "Finished", color: "text-ok" },
	waiting: { label: "Needs you", color: "text-warn" },
	error: { label: "Failed", color: "text-bad" },
	info: { label: "Info", color: "text-muted" },
};

export function Inbox() {
	const list = useStore((s) => s.notifications);
	const sessions = useStore((s) => s.sessions);

	useEffect(() => {
		setState({ unread: 0 });
		void loadNotifications().catch(() => {});
	}, []);

	if (!list.length) return <Empty title="No notifications">Finished runs, questions from the agent and messages from your scripts show up here.</Empty>;

	return (
		<ul className="mx-auto flex w-full max-w-2xl flex-col gap-1 px-2 pt-1 pb-8">
			{list.map((n) => {
				const k = KIND[n.kind];
				const target = n.sessionKey && sessions[n.sessionKey] ? n.sessionKey : undefined;
				const body = (
					<>
						<div className="flex items-baseline gap-2">
							<span className={`text-[13px] font-medium ${k.color}`}>{k.label}</span>
							<span className="min-w-0 flex-1 truncate font-medium">{n.title}</span>
							<span className="flex-none text-[12px] text-faint tabular-nums">{ago(n.ts)}</span>
						</div>
						{n.body && <p className="line-clamp-3 text-[14px] text-muted">{n.body}</p>}
					</>
				);
				return (
					<li key={n.id}>
						{target ? (
							<a
								href={`/s/${target}`}
								onClick={(e) => {
									e.preventDefault();
									navigate({ name: "session", key: target });
								}}
								className="flex flex-col gap-0.5 rounded-xl px-3 py-2.5 hover:bg-sunken"
							>
								{body}
							</a>
						) : (
							<div className="flex flex-col gap-0.5 px-3 py-2.5">{body}</div>
						)}
					</li>
				);
			})}
		</ul>
	);
}
