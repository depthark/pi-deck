// Ctrl/⌘ K: jump to any session by typing part of its name or folder.
import { useEffect, useMemo, useRef, useState } from "react";
import type { SessionSummary } from "../../shared/protocol.ts";
import { ago, folder } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { useStore } from "../lib/store.ts";
import { Search } from "./Icons.tsx";
import { colorVar } from "./SessionMenu.tsx";

export function QuickSwitch({ onClose }: { onClose: () => void }) {
	const sessions = useStore((s) => s.sessions);
	const [q, setQ] = useState("");
	const [pick, setPick] = useState(0);
	const input = useRef<HTMLInputElement>(null);

	const list = useMemo(() => {
		const words = q.toLowerCase().split(/\s+/).filter(Boolean);
		return Object.values(sessions)
			.filter((s) => words.every((w) => `${s.title} ${s.cwd} ${s.source}`.toLowerCase().includes(w)))
			.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.modified - a.modified)
			.slice(0, 30);
	}, [sessions, q]);

	useEffect(() => input.current?.focus(), []);
	useEffect(() => setPick(0), [q]);

	const go = (s: SessionSummary | undefined) => {
		if (!s) return;
		navigate({ name: "session", key: s.key });
		onClose();
	};

	return (
		<div className="fixed inset-0 z-40 flex items-start justify-center bg-black/40 px-3 pt-[12dvh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
			<div role="dialog" aria-modal="true" aria-label="Go to session" className="sheet-in w-full max-w-xl overflow-hidden rounded-[20px] bg-surface shadow-[var(--shadow)]">
				<label className="flex items-center gap-2.5 border-b border-line px-4 focus-within:bg-sunken">
					<Search size={18} className="text-faint" />
					<span className="sr-only">Session name or folder</span>
					<input
						ref={input}
						value={q}
						onChange={(e) => setQ(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "ArrowDown") (e.preventDefault(), setPick((pick + 1) % Math.max(1, list.length)));
							else if (e.key === "ArrowUp") (e.preventDefault(), setPick((pick - 1 + list.length) % Math.max(1, list.length)));
							else if (e.key === "Enter") (e.preventDefault(), go(list[pick]));
							else if (e.key === "Escape") onClose();
						}}
						placeholder="Go to session…"
						role="combobox"
						aria-expanded="true"
						aria-controls="quick-list"
						aria-activedescendant={list[pick] ? `qs-${pick}` : undefined}
						className="min-h-14 w-full bg-transparent text-[17px] outline-none placeholder:text-faint"
					/>
				</label>
				<ul id="quick-list" role="listbox" aria-label="Sessions" className="max-h-[55dvh] overflow-y-auto p-1.5">
					{list.length ? (
						list.map((s, i) => (
							<li key={s.key} id={`qs-${i}`} role="option" aria-selected={i === pick}>
								<button type="button" onMouseEnter={() => setPick(i)} onClick={() => go(s)} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left ${i === pick ? "bg-sunken" : ""}`}>
									<span aria-hidden="true" className="h-2 w-2 flex-none rounded-full" style={{ background: s.color ? colorVar(s.color) : "transparent" }} />
									<span className="min-w-0 flex-1">
										<span className="block truncate font-medium">{s.title}</span>
										<span className="block truncate text-[13px] text-muted">{s.cwd ? folder(s.cwd) : s.source}</span>
									</span>
									<span className="flex-none text-[12px] text-faint tabular-nums">{ago(s.modified)}</span>
								</button>
							</li>
						))
					) : (
						<li className="px-3 py-6 text-center text-muted">No session matches.</li>
					)}
				</ul>
				<p className="hidden border-t border-line px-4 py-2 text-[12px] text-faint md:block">↑↓ to choose · Enter to open · Esc to close</p>
			</div>
		</div>
	);
}
