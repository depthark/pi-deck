// The desktop app's quick-prompt window (global shortcut): one question to the agent, the answer
// right here, without opening the whole app. Continues the latest session or starts a new one in
// the workspace. Esc hides the window.
import { useEffect, useMemo, useRef, useState } from "react";
import { loadSession, sendPrompt } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { desktop } from "../lib/desktop.ts";
import { folder } from "../lib/format.ts";
import { watch } from "../lib/socket.ts";
import { toast, useStore } from "../lib/store.ts";
import { WorkingLine } from "./Activity.tsx";
import { Close, External, Send } from "./Icons.tsx";
import { MessageList } from "./Messages.tsx";

const drag = { WebkitAppRegion: "drag" } as React.CSSProperties;
const noDrag = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

export function QuickPrompt() {
	const sessions = useStore((s) => s.sessions);
	const workspace = useStore((s) => s.workspace);
	const latest = useMemo(
		() =>
			Object.values(sessions)
				.filter((s) => s.writable && !s.archived)
				.sort((a, b) => b.modified - a.modified)[0],
		[sessions],
	);
	const [target, setTarget] = useState<"latest" | "new">("latest");
	const [text, setText] = useState("");
	const [sent, setSent] = useState<{ key: string } | null>(null);
	const [busy, setBusy] = useState(false);
	const area = useRef<HTMLTextAreaElement>(null);
	const view = useStore((s) => (sent ? s.views[sent.key] : undefined));
	const summary = useStore((s) => (sent ? s.sessions[sent.key] : undefined));

	useEffect(() => {
		const hide = (e: KeyboardEvent) => e.key === "Escape" && desktop?.hideQuick();
		addEventListener("keydown", hide);
		desktop?.on("quick-shown", () => area.current?.focus());
		area.current?.focus();
		return () => removeEventListener("keydown", hide);
	}, []);

	useEffect(() => {
		if (!sent) return;
		const release = watch(sent.key);
		void loadSession(sent.key, true);
		return release;
	}, [sent?.key]); // eslint-disable-line react-hooks/exhaustive-deps

	async function submit() {
		const t = text.trim();
		if (!t || busy) return;
		setBusy(true);
		try {
			let key = target === "latest" && latest ? latest.key : "";
			if (!key) key = (await api.post<{ key: string }>("/api/sessions", { target: { kind: "folder", path: workspace } })).key;
			if (await sendPrompt(key, t, [])) {
				setSent({ key });
				setText("");
			}
		} catch (e) {
			toast((e as Error).message, "error");
		} finally {
			setBusy(false);
		}
	}

	// The exchange started here: from our message on.
	const items = useMemo(() => {
		if (!view || !sent) return [];
		let start = view.items.length;
		for (let i = view.items.length - 1; i >= 0; i--) {
			if (view.items[i]!.kind === "user") {
				start = i;
				break;
			}
		}
		return view.items.slice(start);
	}, [view, sent]);
	const st = view?.state?.status ?? summary?.status;
	const working = st === "thinking" || st === "tool" || st === "waiting";

	return (
		<div className="flex h-full flex-col bg-surface">
			<header className="flex flex-none items-center gap-2 border-b border-line px-3 py-2" style={drag}>
				<label className="sr-only" htmlFor="quick-target">
					Send to
				</label>
				<select id="quick-target" value={target} onChange={(e) => setTarget(e.target.value as "latest" | "new")} style={noDrag} className="min-h-9 max-w-[70%] truncate rounded-lg bg-sunken px-2 text-[13px]">
					{latest && <option value="latest">Continue: {latest.title}</option>}
					<option value="new">New session in {workspace ? folder(workspace) : "the workspace"}</option>
				</select>
				<span className="flex-1" />
				{sent && (
					<button type="button" onClick={() => desktop?.openMain(sent.key)} style={noDrag} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted hover:bg-sunken hover:text-fg">
						<External size={15} /> Open in pi-deck
					</button>
				)}
				<button type="button" aria-label="Close" onClick={() => desktop?.hideQuick()} style={noDrag} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-sunken hover:text-fg">
					<Close size={18} />
				</button>
			</header>

			<div className="min-h-0 flex-1">{items.length ? <MessageList items={items} /> : <p className="px-5 py-6 text-[14px] text-muted">Ask the agent anything. Enter sends, Shift+Enter adds a line, Esc hides this window.</p>}</div>

			<div className="flex-none border-t border-line px-3 pt-2 pb-3">
				<WorkingLine items={items} busy={working} waiting={st === "waiting"} />
				<div className="flex items-end gap-2 rounded-2xl border border-line bg-bg p-1 focus-within:border-brand">
					<label className="sr-only" htmlFor="quick-text">
						Message
					</label>
					<textarea
						id="quick-text"
						ref={area}
						value={text}
						rows={2}
						onChange={(e) => setText(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
								e.preventDefault();
								void submit();
							}
						}}
						placeholder={working ? "Add a follow-up" : "Message pi"}
						className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] outline-none placeholder:text-faint"
					/>
					<button type="button" aria-label="Send" disabled={!text.trim() || busy} onClick={() => void submit()} className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-brand text-brand-fg disabled:opacity-40">
						<Send size={18} />
					</button>
				</div>
			</div>
		</div>
	);
}
