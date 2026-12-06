// Tool calls as steps: one line each ("Edited src/app.ts +4 −1  1.2 s"), opened for the details
// that suit the tool: a diff for edits, a terminal for commands, the answer for sub-agents.
// Three or more in a row fold into one summary line ("Read 3 files, ran 2 commands").
import { memo, useMemo, useState } from "react";
import type { ChatItem } from "../../shared/protocol.ts";
import { duration } from "../lib/format.ts";
import { renderMarkdown } from "../lib/markdown.ts";
import { type DiffLine, describe, diffLines, edits, plain, type Step, type StepKind, summarize } from "../lib/tools.ts";
import { Agent, Chevron, FilePlus, FileText, Globe, Pencil, Search, Terminal, Bolt } from "./Icons.tsx";

export type ToolItem = Extract<ChatItem, { kind: "tool" }>;

const ICON: Record<StepKind, (p: { size?: number; className?: string }) => React.ReactNode> = {
	read: FileText,
	edit: Pencil,
	write: FilePlus,
	run: Terminal,
	search: Search,
	web: Globe,
	agent: Agent,
	other: Bolt,
};

const mono = "font-mono text-[12.5px] leading-[1.55]";
const box = `max-h-96 overflow-auto rounded-lg bg-[var(--code-bg)] ${mono}`;

/** Pictures in a message: tap one to open it full size. */
export function Gallery({ images, alt, className = "" }: { images: string[]; alt: string; className?: string }) {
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

function StatusMark({ item }: { item: ToolItem }) {
	if (item.status === "running") return <span className="spinner flex-none text-brand" role="img" aria-label="Running" />;
	if (item.status === "error") return <span className="flex-none text-[12px] font-medium text-bad">Failed</span>;
	if (item.status === "blocked") return <span className="flex-none text-[12px] font-medium text-bad">Denied</span>;
	return item.durationMs !== undefined ? <span className="flex-none text-[12px] text-faint tabular-nums">{duration(item.durationMs)}</span> : null;
}

function Counts({ step }: { step: Step }) {
	if (!step.added && !step.removed) return null;
	return (
		<span className="flex-none font-mono text-[12px] tabular-nums">
			{!!step.added && <span className="text-[var(--diff-add-fg)]">+{step.added}</span>}
			{!!step.added && !!step.removed && " "}
			{!!step.removed && <span className="text-[var(--diff-del-fg)]">−{step.removed}</span>}
		</span>
	);
}

export function DiffView({ lines }: { lines: DiffLine[] }) {
	// Long unchanged stretches fold to keep the change in view.
	const shown: (DiffLine | { t: "gap"; n: number })[] = [];
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i]!;
		if (l.t !== "same") {
			shown.push(l);
			continue;
		}
		let j = i;
		while (j < lines.length && lines[j]!.t === "same") j++;
		const run = lines.slice(i, j);
		if (run.length > 6) shown.push(...(i > 0 ? run.slice(0, 2) : []), { t: "gap", n: run.length - (i > 0 ? 2 : 0) - (j < lines.length ? 2 : 0) }, ...(j < lines.length ? run.slice(-2) : []));
		else shown.push(...run);
		i = j - 1;
	}
	return (
		<div className={`${box} py-1.5`}>
			{shown.map((l, i) =>
				l.t === "gap" ? (
					<div key={i} className="px-3 text-faint">⋯ {l.n} unchanged lines</div>
				) : (
					<div key={i} className={`flex whitespace-pre-wrap break-all px-3 ${l.t === "add" ? "bg-[var(--diff-add)] text-[var(--diff-add-fg)]" : l.t === "del" ? "bg-[var(--diff-del)] text-[var(--diff-del-fg)]" : "text-muted"}`}>
						<span aria-hidden="true" className="w-4 flex-none select-none">
							{l.t === "add" ? "+" : l.t === "del" ? "−" : " "}
						</span>
						<span className="min-w-0 flex-1">{l.s || " "}</span>
					</div>
				),
			)}
		</div>
	);
}

function Output({ item, terminal }: { item: ToolItem; terminal?: string }) {
	const out = plain(item.output);
	return (
		<div className={`${box} p-2.5 whitespace-pre-wrap break-words ${item.status === "error" ? "text-bad" : ""}`}>
			{terminal !== undefined && <div className="text-muted">$ {terminal}</div>}
			{out || <span className="text-faint">{item.status === "running" ? "Waiting for output…" : "No output."}</span>}
		</div>
	);
}

function Details({ item, step }: { item: ToolItem; step: Step }) {
	const args = (item.args ?? {}) as Record<string, unknown>;
	let body: React.ReactNode;
	if (step.kind === "edit") {
		const e = edits(args);
		body = (
			<>
				{e.map((x, i) => (
					<DiffView key={i} lines={diffLines(x.oldText, x.newText)} />
				))}
				{item.status !== "done" && item.output && <Output item={item} />}
			</>
		);
	} else if (step.kind === "write") {
		const text = typeof args.content === "string" ? args.content : "";
		const all = text.split("\n");
		body = (
			<>
				<DiffView lines={all.slice(0, 300).map((s) => ({ t: "add" as const, s }))} />
				{all.length > 300 && <p className="text-[12px] text-faint">{all.length - 300} more lines.</p>}
				{item.status !== "done" && item.output && <Output item={item} />}
			</>
		);
	} else if (step.kind === "run") body = <Output item={item} terminal={typeof args.command === "string" ? args.command : typeof args.code === "string" ? args.code : undefined} />;
	else
		body = (
			<>
				{step.kind === "other" && <pre className={`${box} max-h-48 p-2.5 whitespace-pre-wrap break-words`}>{JSON.stringify(item.args, null, 2)}</pre>}
				<Output item={item} />
			</>
		);
	return (
		<div className="flex flex-col gap-2 pt-1 pb-2.5 pl-8">
			{body}
			{item.truncated && <p className="text-[12px] text-faint">Long output shortened.</p>}
		</div>
	);
}

/** One tool call as a line; opens for details. */
export const StepRow = memo(function StepRow({ item }: { item: ToolItem }) {
	const [open, setOpen] = useState(false);
	const step = describe(item.name, item.args, item.status === "running");
	const Icon = ICON[step.kind];
	const failed = item.status === "error" || item.status === "blocked";
	return (
		<div className="msg">
			<button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group flex min-h-10 w-full items-center gap-2.5 rounded-lg px-1 text-left hover:bg-sunken">
				<Icon size={17} className={`flex-none ${failed ? "text-bad" : item.status === "running" ? "text-brand" : "text-faint"}`} />
				<span className="flex min-w-0 flex-1 items-baseline gap-1.5 text-[14px]">
					<span className={`flex-none font-medium ${failed ? "text-bad" : ""}`}>{step.verb}</span>
					{step.target && <span className="min-w-0 truncate font-mono text-[13px] text-muted">{step.target}</span>}
				</span>
				<Counts step={step} />
				<StatusMark item={item} />
				<Chevron size={15} className={`flex-none text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
			</button>
			{/* Screenshots and pictures stay visible with the step closed. */}
			<Gallery images={item.images} alt={`From ${item.name}`} className="pt-1 pb-2 pl-8" />
			{open && <Details item={item} step={step} />}
		</div>
	);
});

/** A sub-agent: its task, live progress, and its answer. */
export const AgentCard = memo(function AgentCard({ item }: { item: ToolItem }) {
	const [open, setOpen] = useState(false);
	const step = describe(item.name, item.args, item.status === "running");
	const running = item.status === "running";
	const text = plain(item.output).trim();
	const tail = running ? text.split("\n").slice(-4).join("\n") : "";
	const html = useMemo(() => (!running && open ? renderMarkdown(text) : ""), [running, open, text]);
	return (
		<div className="msg rounded-2xl border border-line bg-surface">
			<button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-12 w-full items-center gap-2.5 px-3 py-2 text-left">
				<Agent size={18} className={`flex-none ${running ? "text-brand" : item.status === "done" ? "text-faint" : "text-bad"}`} />
				<span className="min-w-0 flex-1">
					<span className="block text-[13px] font-medium text-muted">{running ? "Agent working" : item.status === "done" ? "Agent finished" : "Agent failed"}</span>
					<span className="block truncate">{step.target || item.name}</span>
				</span>
				<StatusMark item={item} />
				<Chevron size={15} className={`flex-none text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
			</button>
			{running && tail && <div className={`mx-3 mb-3 line-clamp-4 whitespace-pre-wrap text-muted ${mono}`}>{tail}</div>}
			{open && (
				<div className="border-t border-line px-3 py-2.5">
					{running ? <Output item={item} /> : text ? <div className="md" dangerouslySetInnerHTML={{ __html: html }} /> : <p className="text-muted">No answer.</p>}
				</div>
			)}
		</div>
	);
});

/** Three or more steps in a row: one summary line; the running step stays in view. */
export function StepGroup({ tools }: { tools: ToolItem[] }) {
	const [open, setOpen] = useState(false);
	const running = tools.find((t) => t.status === "running");
	const failed = tools.filter((t) => t.status === "error" || t.status === "blocked").length;
	const ms = tools.reduce((a, t) => a + (t.durationMs ?? 0), 0);
	const summary = summarize(tools.map((t) => describe(t.name, t.args, false)));
	return (
		<div className="msg flex flex-col">
			<button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-1 text-left text-[14px] text-muted hover:bg-sunken hover:text-fg">
				{running ? <span className="spinner flex-none text-brand" role="img" aria-label="Running" /> : <Terminal size={17} className="flex-none text-faint" />}
				<span className="min-w-0 flex-1 truncate">{summary}</span>
				{failed > 0 && <span className="flex-none text-[12px] font-medium text-bad">{failed} failed</span>}
				{ms > 0 && <span className="flex-none text-[12px] text-faint tabular-nums">{duration(ms)}</span>}
				<Chevron size={15} className={`flex-none text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
			</button>
			{open ? (
				<div className="ml-3 border-l border-line pl-2">
					{tools.map((t) => (
						<StepRow key={t.id} item={t} />
					))}
				</div>
			) : (
				<>
					{running && (
						<div className="ml-3 border-l border-line pl-2">
							<StepRow item={running} />
						</div>
					)}
					<Gallery images={tools.flatMap((t) => t.images)} alt="From a tool" className="pt-1 pl-8" />
				</>
			)}
		</div>
	);
}
