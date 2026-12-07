import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Approval, ChatItem, Dialog } from "../../shared/protocol.ts";
import { answerApproval, answerDialog } from "../lib/actions.ts";
import { cost, duration, tokens, toolSummary } from "../lib/format.ts";
import { highlightIn, renderMarkdown } from "../lib/markdown.ts";
import { usePrefs } from "../lib/prefs.ts";
import { isAgentTool } from "../lib/tools.ts";
import { Branch, Check, Chevron, Close, Copy, Pencil } from "./Icons.tsx";
import { AgentCard, Gallery, StepGroup, StepRow, type ToolItem } from "./Steps.tsx";
import { Button } from "./ui.tsx";

function Markdown({ text, streaming }: { text: string; streaming?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	const html = renderMarkdown(text);
	useEffect(() => {
		if (!streaming && ref.current) highlightIn(ref.current);
	}, [html, streaming]);
	return <div ref={ref} className={`md ${streaming ? "caret" : ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

function CopyButton({ text }: { text: string }) {
	const [done, setDone] = useState(false);
	return (
		<button
			type="button"
			onClick={async () => {
				try {
					await navigator.clipboard.writeText(text);
					setDone(true);
					setTimeout(() => setDone(false), 1500);
				} catch {
					/* clipboard refused: nothing to do */
				}
			}}
			className="inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-[12px] text-faint hover:text-fg"
		>
			{done ? <Check size={14} /> : <Copy size={14} />}
			{done ? "Copied" : "Copy"}
		</button>
	);
}

/** What a user message offers: edit it (back to before it, same session) or branch from it (new session). */
export interface UserActions {
	rewind: (index: number) => void;
	fork: (index: number) => void;
}

const UserMessage = memo(function UserMessage({ item, index, actions }: { item: Extract<ChatItem, { kind: "user" }>; index: number; actions?: UserActions }) {
	// Touch has no hover: a tap on the bubble shows the actions.
	const [open, setOpen] = useState(false);
	const act = "inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 text-[13px] text-muted hover:bg-sunken hover:text-fg";
	return (
		<div className="msg group flex justify-end">
			<div className="flex max-w-[85%] flex-col items-end gap-1.5" onClick={actions ? () => setOpen((o) => !o) : undefined}>
				{item.images.length > 0 && (
					<div className="flex flex-wrap justify-end gap-1.5">
						{item.images.map((src) => (
							<a key={src} href={src} target="_blank" rel="noreferrer">
								<img src={src} alt="Attached" loading="lazy" className="h-28 rounded-xl object-cover" />
							</a>
						))}
					</div>
				)}
				{item.text && <div className="whitespace-pre-wrap break-words rounded-[18px] rounded-br-md bg-[var(--user-bubble)] px-3.5 py-2 text-[var(--user-fg)]">{item.text}</div>}
				{actions && (
					<div className={`${open ? "flex" : "hidden"} gap-0.5 group-hover:flex group-focus-within:flex`} onClick={(e) => e.stopPropagation()}>
						<button type="button" className={act} onClick={() => actions.rewind(index)} title="Go back to before this message and edit it; the rest stays as a branch">
							<Pencil size={14} /> Edit
						</button>
						<button type="button" className={act} onClick={() => actions.fork(index)} title="A new session with the conversation before this message">
							<Branch size={14} /> Branch
						</button>
					</div>
				)}
			</div>
		</div>
	);
});

const AssistantMessage = memo(function AssistantMessage({ item }: { item: Extract<ChatItem, { kind: "assistant" }> }) {
	const { showThinking } = usePrefs();
	const text = item.blocks.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n\n");
	const thinking = item.blocks.filter((b) => b.type === "thinking").map((b) => (b as { text: string }).text).join("\n\n");
	const [open, setOpen] = useState(showThinking);
	const images = item.images ?? [];
	if (!text && !thinking && !images.length && !item.error && !item.streaming) return null;
	const meta = [
		item.stats?.tps ? `${item.stats.tps} tok/s` : "",
		item.usage?.output ? `${tokens(item.usage.output)} tokens` : "",
		item.stats?.ms ? duration(item.stats.ms) : "",
		item.usage?.cost ? cost(item.usage.cost) : "",
		item.stats?.wh ? `${item.stats.wh} Wh` : "",
	].filter(Boolean);
	return (
		<div className="msg group flex flex-col gap-1.5">
			{thinking && (
				<div>
					<button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="inline-flex min-h-8 items-center gap-1 text-[13px] text-muted hover:text-fg">
						<Chevron size={15} className={`transition-transform ${open ? "" : "-rotate-90"}`} />
						Reasoning
					</button>
					{open && <div className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-3 text-[14px] text-muted">{thinking}</div>}
				</div>
			)}
			{(text || (item.streaming && !thinking)) && <Markdown text={text} streaming={item.streaming} />}
			<Gallery images={images} alt="From the agent" />
			{item.error && <p className={`text-[14px] ${item.error === "Stopped." ? "text-muted" : "text-bad"}`}>{item.error}</p>}
			{/* Tokens and copy belong to answers, not to the notes between tool calls. */}
			{!item.streaming && !item.blocks.some((b) => b.type === "toolCall") && (meta.length > 0 || text) && (
				<div className="flex flex-wrap items-center gap-x-3 text-[12px] text-faint tabular-nums opacity-80 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
					{meta.length > 0 && <span>{meta.join(" · ")}</span>}
					{text && <CopyButton text={text} />}
				</div>
			)}
		</div>
	);
});

function Notice({ item }: { item: Extract<ChatItem, { kind: "notice" }> }) {
	return <p className={`msg text-center text-[13px] ${item.level === "error" ? "text-bad" : item.level === "warning" ? "text-warn" : "text-muted"}`}>{item.text}</p>;
}

export function ApprovalCard({ a }: { a: Approval }) {
	const [busy, setBusy] = useState(false);
	const act = async (allow: boolean) => {
		setBusy(true);
		await answerApproval(a.id, allow);
	};
	return (
		<div role="alertdialog" aria-label={`Approve ${a.tool}`} className="flex flex-col gap-2.5 rounded-2xl border border-warn/50 bg-surface p-3.5 shadow-[var(--shadow)]">
			<p className="font-medium">
				Allow <span className="font-mono">{a.tool}</span>?
			</p>
			<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--code-bg)] p-2.5 font-mono text-[12.5px]">{toolSummary(a.tool, a.args) || JSON.stringify(a.args, null, 2)}</pre>
			<div className="flex gap-2">
				<Button kind="primary" disabled={busy} onClick={() => void act(true)} className="flex-1">
					<Check size={18} /> Allow
				</Button>
				<Button kind="danger" disabled={busy} onClick={() => void act(false)} className="flex-1">
					<Close size={18} /> Deny
				</Button>
			</div>
		</div>
	);
}

export function DialogCard({ d }: { d: Dialog }) {
	const [value, setValue] = useState(d.placeholder ?? "");
	const [busy, setBusy] = useState(false);
	const answer = async (v: unknown) => {
		setBusy(true);
		await answerDialog(d.id, v);
	};
	return (
		<div role="alertdialog" aria-label={d.title} className="flex flex-col gap-2.5 rounded-2xl border border-brand/40 bg-surface p-3.5 shadow-[var(--shadow)]">
			<p className="font-medium">{d.title}</p>
			{d.message && <p className="text-muted">{d.message}</p>}
			{d.type === "confirm" && (
				<div className="flex gap-2">
					<Button kind="primary" disabled={busy} onClick={() => void answer(true)} className="flex-1">Yes</Button>
					<Button disabled={busy} onClick={() => void answer(false)} className="flex-1">No</Button>
				</div>
			)}
			{d.type === "select" && (
				<div className="flex flex-col gap-1.5">
					{d.options?.map((o) => (
						<Button key={o} disabled={busy} onClick={() => void answer(o)} className="justify-start text-left">
							{o}
						</Button>
					))}
					<Button kind="plain" disabled={busy} onClick={() => void answer(undefined)}>Cancel</Button>
				</div>
			)}
			{d.type === "input" && (
				<form
					className="flex gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						void answer(value);
					}}
				>
					<label htmlFor={`dlg-${d.id}`} className="sr-only">{d.title}</label>
					<input id={`dlg-${d.id}`} value={value} onChange={(e) => setValue(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-[16px] outline-none focus:border-brand" />
					<Button kind="primary" type="submit" disabled={busy}>Send</Button>
				</form>
			)}
		</div>
	);
}

/** Steps in a row stay together; agent tools stand alone (they are cards, not steps). */
function group(items: ChatItem[]): (ChatItem | ToolItem[])[] {
	const out: (ChatItem | ToolItem[])[] = [];
	let run: ToolItem[] = [];
	const flush = () => {
		if (run.length) out.push(run);
		run = [];
	};
	for (const it of items) {
		// Empty assistant turns between tool calls (only tool-call blocks) do not break a run.
		if (it.kind === "assistant" && !it.streaming && !it.error && !it.images?.length && !it.blocks.some((b) => b.type !== "toolCall" && b.text.trim())) continue;
		if (it.kind === "tool" && !isAgentTool(it.name)) run.push(it);
		else {
			flush();
			out.push(it);
		}
	}
	flush();
	return out;
}

/** The message list. Sticks to the bottom while new output arrives, unless the reader scrolled up. */
export function MessageList({ items, footer, actions }: { items: ChatItem[]; footer?: React.ReactNode; actions?: UserActions }) {
	// The n-th user message is how the server finds it on the branch (items carry run ids).
	const userIndex = useMemo(() => {
		const m = new Map<string, number>();
		for (const i of items) if (i.kind === "user") m.set(i.id, m.size);
		return m;
	}, [items]);
	const scroller = useRef<HTMLDivElement>(null);
	const stick = useRef(true);
	const [showJump, setShowJump] = useState(false);

	useLayoutEffect(() => {
		const el = scroller.current;
		if (el && stick.current) el.scrollTop = el.scrollHeight;
	});

	return (
		<div
			ref={scroller}
			onScroll={(e) => {
				const el = e.currentTarget;
				const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
				stick.current = near;
				if (showJump === near) setShowJump(!near);
			}}
			className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-x-none"
		>
			<div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-5 md:px-6">
				{group(items).map((item) =>
					Array.isArray(item) ? (
						item.length >= 3 ? (
							<StepGroup key={item[0]!.id} tools={item} />
						) : (
							<div key={item[0]!.id} className="flex flex-col">
								{item.map((t) => (
									<StepRow key={t.id} item={t} />
								))}
							</div>
						)
					) : item.kind === "user" ? (
						<UserMessage key={item.id} item={item} index={userIndex.get(item.id) ?? -1} actions={actions} />
					) : item.kind === "assistant" ? (
						<AssistantMessage key={item.id} item={item} />
					) : item.kind === "tool" ? (
						<AgentCard key={item.id} item={item} />
					) : (
						<Notice key={item.id} item={item} />
					),
				)}
				{footer}
			</div>
			{showJump && (
				<button
					type="button"
					onClick={() => {
						stick.current = true;
						scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
					}}
					className="sticky bottom-3 left-1/2 mx-auto flex min-h-9 -translate-x-0 items-center gap-1 rounded-full bg-surface px-3 text-[13px] shadow-[var(--shadow)]"
				>
					<Chevron size={15} /> Latest
				</button>
			)}
		</div>
	);
}
