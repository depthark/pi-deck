import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Approval, ChatItem, Dialog } from "../../shared/protocol.ts";
import { answerApproval, answerDialog } from "../lib/actions.ts";
import { cost, duration, tokens, toolSummary } from "../lib/format.ts";
import { highlightIn, renderMarkdown } from "../lib/markdown.ts";
import { usePrefs } from "../lib/prefs.ts";
import { Check, Chevron, Close, Copy, Terminal } from "./Icons.tsx";
import { Button } from "./ui.tsx";

function Markdown({ text, streaming }: { text: string; streaming?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	const html = renderMarkdown(text);
	useEffect(() => {
		if (!streaming && ref.current) highlightIn(ref.current);
	}, [html, streaming]);
	return <div ref={ref} className={`md ${streaming ? "caret" : ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Pictures in a message: tap one to open it full size. */
function Gallery({ images, alt, className = "" }: { images: string[]; alt: string; className?: string }) {
	if (!images.length) return null;
	return (
		<div className={`flex flex-wrap gap-2 ${className}`}>
			{images.map((src) => (
				<a key={src} href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-line bg-sunken">
					<img src={src} alt={alt} loading="lazy" decoding="async" className="block max-h-80 w-auto max-w-full object-contain" />
				</a>
			))}
		</div>
	);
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

const UserMessage = memo(function UserMessage({ item }: { item: Extract<ChatItem, { kind: "user" }> }) {
	return (
		<div className="msg flex justify-end">
			<div className="flex max-w-[85%] flex-col items-end gap-1.5">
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
			{!item.streaming && (meta.length > 0 || text) && (
				<div className="flex flex-wrap items-center gap-x-3 text-[12px] text-faint tabular-nums opacity-80 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
					{meta.length > 0 && <span>{meta.join(" · ")}</span>}
					{text && <CopyButton text={text} />}
				</div>
			)}
		</div>
	);
});

const TOOL_STATE: Record<string, string> = { running: "Running", done: "", error: "Failed", blocked: "Denied" };

const ToolCard = memo(function ToolCard({ item }: { item: Extract<ChatItem, { kind: "tool" }> }) {
	const [open, setOpen] = useState(false);
	const summary = toolSummary(item.name, item.args);
	const tone = item.status === "error" || item.status === "blocked" ? "text-bad" : item.status === "running" ? "text-brand" : "text-muted";
	return (
		<div className="msg rounded-xl border border-line">
			<button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
				<Terminal size={16} className={`flex-none ${tone}`} />
				<span className="flex-none font-mono text-[13px] font-medium">{item.name}</span>
				<span className="min-w-0 flex-1 truncate font-mono text-[13px] text-muted">{summary !== item.name ? summary : ""}</span>
				<span className={`flex-none text-[12px] tabular-nums ${tone}`}>{TOOL_STATE[item.status] || (item.durationMs !== undefined ? duration(item.durationMs) : "")}</span>
				<Chevron size={15} className={`flex-none text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
			</button>
			{/* Screenshots and pictures stay visible with the card closed. */}
			<Gallery images={item.images} alt={`From ${item.name}`} className="px-3 pb-3" />
			{open && (
				<div className="flex flex-col gap-2 border-t border-line px-3 py-2.5">
					<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--code-bg)] p-2.5 font-mono text-[12.5px]">{JSON.stringify(item.args, null, 2)}</pre>
					{item.output ? (
						<pre className={`max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--code-bg)] p-2.5 font-mono text-[12.5px] ${item.status === "error" ? "text-bad" : ""}`}>{item.output}</pre>
					) : (
						<p className="text-[13px] text-muted">{item.status === "running" ? "Waiting for output…" : "No output."}</p>
					)}
					{item.truncated && <p className="text-[12px] text-faint">Long output shortened.</p>}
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

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** Three or more tool calls in a row fold into one line; the newest stays visible while it runs. */
function ToolGroup({ tools }: { tools: ToolItem[] }) {
	const [open, setOpen] = useState(false);
	const running = tools.some((t) => t.status === "running");
	const failed = tools.filter((t) => t.status === "error" || t.status === "blocked").length;
	const ms = tools.reduce((a, t) => a + (t.durationMs ?? 0), 0);
	const names = [...new Set(tools.map((t) => t.name))].slice(0, 4).join(", ");
	return (
		<div className="flex flex-col gap-2">
			<button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-left text-[13px] text-muted hover:text-fg">
				<Terminal size={16} className={`flex-none ${running ? "text-brand" : ""}`} />
				<span className="flex-none font-medium">{tools.length} tool calls</span>
				<span className="min-w-0 flex-1 truncate font-mono">{names}</span>
				{failed > 0 && <span className="flex-none text-bad">{failed} failed</span>}
				{ms > 0 && <span className="flex-none tabular-nums">{duration(ms)}</span>}
				<Chevron size={15} className={`flex-none text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
			</button>
			{open ? tools.map((t) => <ToolCard key={t.id} item={t} />) : running ? <ToolCard item={tools[tools.length - 1]!} /> : <Gallery images={tools.flatMap((t) => t.images)} alt="From a tool" />}
		</div>
	);
}

function group(items: ChatItem[]): (ChatItem | ToolItem[])[] {
	const out: (ChatItem | ToolItem[])[] = [];
	let run: ToolItem[] = [];
	const flush = () => {
		if (run.length >= 3) out.push(run);
		else out.push(...run);
		run = [];
	};
	for (const it of items) {
		// Empty assistant turns between tool calls (only tool-call blocks) do not break a run.
		if (it.kind === "assistant" && !it.streaming && !it.error && !it.blocks.some((b) => b.type !== "toolCall" && b.text.trim())) continue;
		if (it.kind === "tool") run.push(it);
		else {
			flush();
			out.push(it);
		}
	}
	flush();
	return out;
}

/** The message list. Sticks to the bottom while new output arrives, unless the reader scrolled up. */
export function MessageList({ items, footer }: { items: ChatItem[]; footer?: React.ReactNode }) {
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
						<ToolGroup key={item[0]!.id} tools={item} />
					) : item.kind === "user" ? (
						<UserMessage key={item.id} item={item} />
					) : item.kind === "assistant" ? (
						<AssistantMessage key={item.id} item={item} />
					) : item.kind === "tool" ? (
						<ToolCard key={item.id} item={item} />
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
