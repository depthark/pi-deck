// The sessions pi-deck runs itself, through the pi SDK. Each live session streams its events
// to the bus as chat items and deltas, asks for approvals when they are on, forwards extension
// dialogs to the app, and raises notifications when a run settles.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createAgentSession, SessionManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import type { Approval, ChatItem, Dialog, SessionSnapshot, SessionState, SessionStatus, SessionSummary, TreeNode } from "../shared/protocol.ts";
import { emit } from "./bus.ts";
import { type Config, loadState, saveState, settings } from "./config.ts";
import { averagePower, voiceNote } from "./integrations.ts";
import { recordEnergy } from "./usage.ts";
import { decorate } from "./meta.ts";
import * as processes from "./processes.ts";
import { notify } from "./notify.ts";
import { modelRuntime, resourceLoader, settingsFor } from "./pi.ts";
import { firstLine, toolSummary } from "../shared/steps.ts";
import { clip, DENIED, ItemList, mediaOf, textOf, titleOf } from "./wire.ts";

export const keyForPath = (p: string) => "s" + crypto.createHash("sha1").update(path.resolve(p).toLowerCase()).digest("hex").slice(0, 16);

const IDLE_DISPOSE_MS = 30 * 60_000;
const DELTA_FLUSH_MS = 40;
const TOOL_FLUSH_MS = 250;

interface Pending<T> {
	data: T;
	resolve: (v: any) => void;
}

interface Live {
	key: string;
	session: AgentSession;
	manager: SessionManager;
	list: ItemList;
	status: SessionStatus;
	title: string;
	cwd: string;
	path: string;
	created: number;
	approvals: Map<string, Pending<Approval>>;
	/** The latest step in one line, for the board. */
	activity?: string;
	dialogs: Map<string, Pending<Dialog>>;
	unsubscribe: () => void;
	lastActive: number;
	watchers: number;
	seq: number;
	current?: { id: string; start: number; firstToken?: number };
	toolStart: Map<string, number>;
	deltas: Map<string, { block: number; kind: "text" | "thinking"; text: string }>;
	deltaTimer?: NodeJS.Timeout;
	toolOut: Map<string, string>;
	toolTimer?: NodeJS.Timeout;
	runHadError: boolean;
	/** Set while a spoken turn runs: the thinking level to go back to. */
	voice?: { level: string };
}

const live = new Map<string, Live>();
let config: Config;

export function initHub(c: Config): void {
	config = c;
	processes.initProcesses((key, list) => emit({ t: "processes", key, processes: list }));
	setInterval(() => {
		const now = Date.now();
		for (const l of live.values()) {
			if (l.session.isIdle && l.watchers === 0 && !l.approvals.size && !l.dialogs.size && now - l.lastActive > IDLE_DISPOSE_MS) dispose(l.key);
		}
	}, 60_000).unref();
}

export const isLive = (key: string) => live.has(key);
export const liveKeys = () => [...live.keys()];

/** Paths of sessions created in pi-deck, so the session list can tell them from terminal ones. */
function rememberDeckSession(p: string): void {
	const st = loadState();
	if (st.deckSessions.includes(p)) return;
	st.deckSessions.push(p);
	if (st.deckSessions.length > 2000) st.deckSessions.splice(0, st.deckSessions.length - 2000);
	saveState();
}
export const isDeckSession = (p: string) => loadState().deckSessions.includes(path.resolve(p));

function rememberCwd(cwd: string): void {
	const st = loadState();
	st.recentCwds = [cwd, ...st.recentCwds.filter((c) => c !== cwd)].slice(0, 12);
	saveState();
}

// ---------------------------------------------------------------- create / open

export async function createSession(cwd: string, modelRef?: string): Promise<string> {
	const dir = path.resolve(cwd || config.workspace);
	const manager = SessionManager.create(dir);
	const l = await start(manager, dir, modelRef);
	rememberCwd(dir);
	return l.key;
}

/** Resume a session file in pi-deck (a pi-deck session, or a terminal pi session the user takes over). */
export async function openSession(file: string): Promise<string> {
	const key = keyForPath(file);
	const existing = live.get(key);
	if (existing) return key;
	const manager = SessionManager.open(file);
	const cwd = manager.getCwd() || config.workspace;
	await start(manager, cwd);
	return key;
}

async function start(manager: SessionManager, cwd: string, modelRef?: string): Promise<Live> {
	const rt = await modelRuntime();
	let model;
	if (modelRef) {
		const [provider, ...rest] = modelRef.split("/");
		model = rt.getModel(provider!, rest.join("/"));
		if (!model) throw new Error(`Model ${modelRef} is not configured in pi.`);
	}

	let self: Live | undefined;
	const approvalExtension = (pi: any) => {
		pi.on("tool_call", async (event: any, ctx: any) => {
			const s = settings(config);
			if (!s.approvals || !s.approvalTools.includes(event.toolName) || !self) return undefined;
			const allowed = await askApproval(self, event.toolName, event.input, ctx.signal);
			return allowed ? undefined : { block: true, reason: DENIED };
		});
		pi.on("before_agent_start", () => (self?.voice ? { message: { customType: "pi-deck-voice", content: voiceNote(), display: false } } : undefined));
	};

	const loader = await resourceLoader(cwd, [approvalExtension]);
	const { session } = await createAgentSession({
		cwd,
		model,
		modelRuntime: rt,
		resourceLoader: loader,
		settingsManager: settingsFor(cwd),
		sessionManager: manager,
	});

	const file = path.resolve(session.sessionFile ?? manager.getSessionFile() ?? path.join(cwd, `${session.sessionId}.jsonl`));
	const key = keyForPath(file);
	const list = branchItems(manager, cwd);

	const l: Live = {
		key,
		session,
		manager,
		list,
		status: "idle",
		title: titleOf(session.sessionName, firstUserText(list.items)),
		cwd,
		path: file,
		created: Date.now(),
		approvals: new Map(),
		dialogs: new Map(),
		unsubscribe: () => {},
		lastActive: Date.now(),
		watchers: 0,
		seq: 0,
		toolStart: new Map(),
		deltas: new Map(),
		toolOut: new Map(),
		runHadError: false,
	};
	self = l;
	live.set(key, l);
	rememberDeckSession(file);

	l.unsubscribe = session.subscribe((ev: any) => {
		try {
			handle(l, ev);
		} catch (e) {
			console.error(`[hub] event ${ev?.type} failed:`, e);
		}
	});
	await session.bindExtensions({
		uiContext: uiContext(l),
		mode: "rpc",
		onError: (err: any) => addNotice(l, `Extension error: ${err?.error ?? err?.message ?? err}`, "warning"),
	});
	emit({ t: "session", summary: summary(l) });
	return l;
}

function firstUserText(items: ChatItem[]): string {
	const u = items.find((i) => i.kind === "user");
	return u?.kind === "user" ? u.text : "";
}

function dispose(key: string): void {
	const l = live.get(key);
	if (!l) return;
	l.unsubscribe();
	l.session.dispose();
	live.delete(key);
}

/** Folder and status of a live session. */
export function liveInfo(key: string): { cwd: string; status: SessionStatus; messages: number } | undefined {
	const l = live.get(key);
	return l && { cwd: l.cwd, status: l.status, messages: l.list.items.filter((i) => i.kind === "user" || i.kind === "assistant").length };
}

/** Drop a pi-deck session nobody wrote in yet (used when the folder is changed before the first message). */
export function discardEmpty(key: string): boolean {
	const l = live.get(key);
	if (!l || !l.session.isIdle || l.list.items.some((i) => i.kind === "user" || i.kind === "assistant")) return false;
	dispose(key);
	const st = loadState();
	st.deckSessions = st.deckSessions.filter((p) => p !== l.path);
	saveState();
	try {
		// pi may already have written the header; remove the file only if it holds no message.
		if (!fs.readFileSync(l.path, "utf8").includes('"type":"message"')) fs.unlinkSync(l.path);
	} catch {
		/* never written */
	}
	emit({ t: "session_removed", key });
	return true;
}

/** Unloads a session before its file goes to the trash. Refuses while it works or asks something. */
export function release(key: string): void {
	const l = live.get(key);
	if (!l) return;
	if (!l.session.isIdle || l.approvals.size || l.dialogs.size) throw new Error("The agent is still working in this session; stop it first.");
	dispose(key);
}

export function disposeAll(): void {
	for (const k of [...live.keys()]) dispose(k);
}

// ---------------------------------------------------------------- state

function setStatus(l: Live, status: SessionStatus): void {
	if (l.status === status) return;
	l.status = status;
	emit({ t: "state", state: state(l) });
	emit({ t: "session", summary: summary(l) });
}

function state(l: Live): SessionState {
	let context: SessionState["context"];
	let totals: SessionState["totals"];
	try {
		const u = l.session.getContextUsage();
		if (u) context = { tokens: u.tokens, window: u.contextWindow, percent: u.percent };
		const s = l.session.getSessionStats();
		totals = { input: s.tokens.input, output: s.tokens.output, cost: s.cost };
	} catch {
		/* stats are best effort */
	}
	const m = l.session.model;
	let thinking: SessionState["thinking"];
	try {
		thinking = { level: l.session.thinkingLevel, levels: l.session.getAvailableThinkingLevels() };
	} catch {
		/* a model without reasoning */
	}
	return { key: l.key, status: l.status, model: m ? `${m.provider}/${m.id}` : undefined, thinking, context, totals, queued: l.session.pendingMessageCount };
}

/** The start of the last answer, for a session opened from its file. */
function lastSaid(items: ChatItem[]): string | undefined {
	for (let i = items.length - 1; i >= 0; i--) {
		const it = items[i]!;
		if (it.kind !== "assistant") continue;
		const text = firstLine(it.blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n"));
		if (text) return text;
	}
	return undefined;
}

export function summary(l: Live): SessionSummary {
	const m = l.session.model;
	const ask = l.approvals.values().next().value?.data;
	return decorate({
		key: l.key,
		id: l.session.sessionId,
		kind: "deck",
		source: "pi-deck",
		title: l.title,
		cwd: l.cwd,
		path: l.path,
		modified: l.lastActive,
		messageCount: l.list.items.filter((i) => i.kind === "user" || i.kind === "assistant").length,
		status: l.status,
		model: m ? `${m.provider}/${m.id}` : undefined,
		followed: true,
		writable: true,
		archived: false,
		done: l.status === "idle" && l.list.items.some((i) => i.kind === "assistant"),
		activity: l.activity ?? lastSaid(l.list.items),
		ask: ask && { approvalId: ask.id, tool: ask.tool, detail: toolSummary(ask.tool, ask.args) },
	});
}

/** One answer from the session's model (or pi's default one), outside the conversation:
 *  nothing is added to the session. For small jobs such as a commit message. */
export async function completeOnce(key: string, cwd: string, system: string, text: string): Promise<string> {
	const rt = await modelRuntime();
	let model = live.get(key)?.session.model;
	if (!model) {
		const s = settingsFor(cwd);
		const id = s.getDefaultModel();
		const all = rt.getModels(s.getDefaultProvider());
		model = all.find((m) => m.id === id) ?? all[0];
	}
	if (!model) throw new Error("No model is set up in pi.");
	const msg = await rt.completeSimple(model, { systemPrompt: system, messages: [{ role: "user", content: text, timestamp: Date.now() }] });
	return textOf(msg.content as any).trim();
}

export function liveSummary(key: string): SessionSummary | undefined {
	const l = live.get(key);
	return l && summary(l);
}

export function liveSummaries(): SessionSummary[] {
	return [...live.values()].map(summary);
}

export function snapshot(key: string): SessionSnapshot | undefined {
	const l = live.get(key);
	if (!l) return undefined;
	flushDeltas(l);
	return {
		summary: summary(l),
		state: state(l),
		items: l.list.items,
		approvals: [...l.approvals.values()].map((p) => p.data),
		dialogs: [...l.dialogs.values()].map((p) => p.data),
		processes: processes.list(key),
	};
}

export function watch(key: string, delta: 1 | -1): void {
	const l = live.get(key);
	if (l) l.watchers = Math.max(0, l.watchers + delta);
}

// ---------------------------------------------------------------- events

function nextId(l: Live): string {
	return `live-${l.created.toString(36)}-${++l.seq}`;
}

function addNotice(l: Live, text: string, level: "info" | "warning" | "error"): void {
	const item = l.list.upsert({ kind: "notice", id: nextId(l), text, level, ts: Date.now() });
	emit({ t: "item", key: l.key, item });
}

function emitItems(l: Live, items: ChatItem[]): void {
	for (const item of items) emit({ t: "item", key: l.key, item });
}

function handle(l: Live, ev: any): void {
	l.lastActive = Date.now();
	switch (ev.type) {
		case "agent_start":
			l.runHadError = false;
			setStatus(l, "thinking");
			break;

		case "message_start": {
			const m = ev.message;
			if (m.role === "assistant") {
				l.current = { id: nextId(l), start: Date.now() };
				emitItems(l, l.list.apply(m, l.current.id));
				setStatus(l, "thinking");
			} else if (m.role === "user" || m.role === "custom" || m.role === "bashExecution") {
				emitItems(l, l.list.apply(m, nextId(l)));
				if (m.role === "user" && l.title === "New session") {
					l.title = titleOf(l.session.sessionName, textOf(m.content));
					emit({ t: "session", summary: summary(l) });
				}
			}
			break;
		}

		case "message_update": {
			const cur = l.current;
			const a = ev.assistantMessageEvent;
			if (!cur || !a) break;
			// Speed counts from the first generated token of any kind, so prefill is not in it.
			if (a.type.endsWith("_delta")) cur.firstToken ??= Date.now();
			if (a.type === "text_delta" || a.type === "thinking_delta") {
				const kind = a.type === "text_delta" ? "text" : "thinking";
				const item = l.list.get(cur.id);
				if (item?.kind === "assistant") {
					const b = item.blocks[a.contentIndex];
					if (b && (b.type === "text" || b.type === "thinking")) b.text += a.delta;
					else item.blocks[a.contentIndex] = { type: kind, text: a.delta };
				}
				const k = `${cur.id}:${a.contentIndex}`;
				const d = l.deltas.get(k);
				if (d) d.text += a.delta;
				else l.deltas.set(k, { block: a.contentIndex, kind, text: a.delta });
				l.deltaTimer ??= setTimeout(() => flushDeltas(l), DELTA_FLUSH_MS);
			} else if (a.type === "toolcall_start" || a.type === "toolcall_end") {
				flushDeltas(l);
				emitItems(l, l.list.apply(ev.message, cur.id));
			}
			break;
		}

		case "message_end": {
			flushDeltas(l);
			const m = ev.message;
			if (m.role === "assistant" && l.current) {
				const cur = l.current;
				const items = l.list.apply(m, cur.id);
				const a = items[0];
				if (a?.kind === "assistant") {
					const end = Date.now();
					const out = a.usage?.output ?? 0;
					const genMs = end - (cur.firstToken ?? cur.start);
					const watts = averagePower(cur.start, end);
					a.stats = {
						ms: end - cur.start,
						tps: out > 0 && genMs > 200 ? Math.round((out / genMs) * 10_000) / 10 : undefined,
						wh: watts !== undefined ? Math.round(((watts * (end - cur.start)) / 3_600_000) * 100) / 100 : undefined,
					};
					if (a.error && a.error !== "Stopped.") l.runHadError = true;
					if (a.stats.wh) recordEnergy(end, a.model, a.stats.wh);
				}
				emitItems(l, items);
				l.current = undefined;
				const said = firstLine(textOf(m.content));
				if (said) l.activity = said;
			} else if (m.role === "toolResult") {
				emitItems(l, l.list.apply(m, m.toolCallId));
			}
			break;
		}

		case "tool_execution_start": {
			l.toolStart.set(ev.toolCallId, Date.now());
			processes.toolStarted(ev.toolCallId, l.key, typeof ev.args?.command === "string" ? ev.args.command : "");
			const prev = l.list.get(ev.toolCallId);
			const item: ChatItem = {
				kind: "tool",
				id: ev.toolCallId,
				name: ev.toolName,
				args: ev.args ?? (prev?.kind === "tool" ? prev.args : {}),
				status: "running",
				output: "",
				truncated: false,
				images: [],
				ts: prev?.ts ?? Date.now(),
			};
			emit({ t: "item", key: l.key, item: l.list.upsert(item) });
			l.activity = `${ev.toolName}: ${toolSummary(ev.toolName, item.args)}`;
			if (l.status !== "waiting") setStatus(l, "tool");
			break;
		}

		case "tool_execution_update": {
			const text = textOf(ev.partialResult?.content);
			if (!text) break;
			l.toolOut.set(ev.toolCallId, text);
			l.toolTimer ??= setTimeout(() => flushToolOutput(l), TOOL_FLUSH_MS);
			break;
		}

		case "tool_execution_end": {
			flushToolOutput(l);
			processes.toolEnded(ev.toolCallId);
			const started = l.toolStart.get(ev.toolCallId);
			l.toolStart.delete(ev.toolCallId);
			const prev = l.list.get(ev.toolCallId);
			const media = mediaOf(ev.result?.content, l.cwd);
			const out = clip(media.text);
			const blocked = out.text.startsWith(DENIED);
			const item: ChatItem = {
				kind: "tool",
				id: ev.toolCallId,
				name: ev.toolName,
				args: prev?.kind === "tool" ? prev.args : ev.args ?? {},
				status: blocked ? "blocked" : ev.isError ? "error" : "done",
				output: out.text,
				truncated: out.truncated,
				images: media.images,
				durationMs: ev.durationMs ?? (started ? Date.now() - started : undefined),
				ts: prev?.ts ?? Date.now(),
			};
			emit({ t: "item", key: l.key, item: l.list.upsert(item) });
			if (l.status !== "waiting") setStatus(l, "thinking");
			break;
		}

		case "queue_update":
			emit({ t: "state", state: state(l) });
			break;

		case "compaction_start":
			addNotice(l, "Compacting the conversation to free context…", "info");
			break;
		case "compaction_end":
			if (ev.errorMessage) addNotice(l, `Compaction failed: ${ev.errorMessage}`, "warning");
			break;
		case "auto_retry_start":
			addNotice(l, `Model error, retrying (${ev.attempt}/${ev.maxAttempts}): ${ev.errorMessage}`, "warning");
			break;
		case "auto_retry_end":
			if (!ev.success) {
				l.runHadError = true;
				addNotice(l, `Gave up after retries: ${ev.finalError ?? "unknown error"}`, "error");
			}
			break;

		case "session_info_changed":
			l.title = titleOf(ev.name, firstUserText(l.list.items));
			emit({ t: "session", summary: summary(l) });
			break;

		case "agent_settled": {
			flushDeltas(l);
			endVoiceTurn(l);
			const failed = l.runHadError && !ev.aborted;
			setStatus(l, failed ? "error" : "idle");
			emit({ t: "state", state: state(l) });
			const last = [...l.list.items].reverse().find((i) => i.kind === "assistant");
			const text = last?.kind === "assistant" ? last.blocks.filter((b) => b.type === "text").map((b) => (b as any).text).join(" ") : "";
			if (ev.aborted) break;
			void notify(config, failed ? "error" : "done", failed ? `Failed: ${summary(l).title}` : summary(l).title, failed ? last?.kind === "assistant" ? last.error ?? "The run failed." : "The run failed." : text || "Finished.", l.key);
			break;
		}
	}
}

function flushDeltas(l: Live): void {
	clearTimeout(l.deltaTimer);
	l.deltaTimer = undefined;
	if (!l.deltas.size) return;
	for (const [k, d] of l.deltas) {
		const id = k.slice(0, k.lastIndexOf(":"));
		emit({ t: "delta", key: l.key, id, block: d.block, kind: d.kind, text: d.text });
	}
	l.deltas.clear();
}

function flushToolOutput(l: Live): void {
	clearTimeout(l.toolTimer);
	l.toolTimer = undefined;
	for (const [id, text] of l.toolOut) {
		const out = clip(text);
		const item = l.list.get(id);
		if (item?.kind === "tool") {
			item.output = out.text;
			item.truncated = out.truncated;
		}
		emit({ t: "tool_output", key: l.key, id, output: out.text, truncated: out.truncated });
	}
	l.toolOut.clear();
}

// ---------------------------------------------------------------- prompting

export async function prompt(key: string, text: string, images: { data: string; mimeType: string }[], mode?: "steer" | "followUp", voice = false): Promise<void> {
	const l = live.get(key);
	if (!l) throw new Error("Session is not open.");
	l.lastActive = Date.now();
	const imgs = images.map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mimeType }));
	const opts: any = { images: imgs.length ? imgs : undefined };
	// Talking over an answer replaces it: a queued message would wait until the old one is written
	// to its end. A running tool is left alone; the message reaches the agent after it.
	if (voice && !l.session.isIdle && l.status === "thinking") {
		await l.session.abort();
		endVoiceTurn(l);
	}
	if (!l.session.isIdle) opts.streamingBehavior = mode ?? "followUp";
	else if (voice) {
		// In a call the wait counts more than depth: no thinking for this turn.
		l.voice = { level: l.session.thinkingLevel };
		if ((l.session.getAvailableThinkingLevels() as string[]).includes("off")) l.session.setThinkingLevel("off");
	}
	// prompt() resolves when the run ends; the request returns as soon as it is accepted.
	l.session.prompt(text, opts).catch((e: Error) => {
		endVoiceTurn(l);
		addNotice(l, e.message, "error");
		setStatus(l, "error");
	});
}

function endVoiceTurn(l: Live): void {
	const v = l.voice;
	l.voice = undefined;
	if (v && l.session.thinkingLevel !== v.level) l.session.setThinkingLevel(v.level as any);
}

export async function abort(key: string): Promise<void> {
	const l = live.get(key);
	if (!l) return;
	for (const [id] of l.approvals) resolveApproval(id, false);
	await l.session.abort();
	addNotice(l, "Stopped.", "info");
}

export async function setModel(key: string, modelRef: string): Promise<void> {
	const l = live.get(key);
	if (!l) throw new Error("Session is not open.");
	const rt = await modelRuntime();
	const [provider, ...rest] = modelRef.split("/");
	const m = rt.getModel(provider!, rest.join("/"));
	if (!m) throw new Error(`Model ${modelRef} is not configured in pi.`);
	await l.session.setModel(m);
	emit({ t: "state", state: state(l) });
	emit({ t: "session", summary: summary(l) });
}

export async function setThinking(key: string, level: string): Promise<void> {
	const l = live.get(key);
	if (!l) throw new Error("Session is not open.");
	const levels = l.session.getAvailableThinkingLevels() as string[];
	if (!levels.includes(level)) throw new Error(`This model takes ${levels.join(", ") || "no thinking level"}.`);
	l.session.setThinkingLevel(level as any);
	emit({ t: "state", state: state(l) });
}

// ---------------------------------------------------------------- session tree

/** The chat items of the branch the manager is on. */
function branchItems(manager: SessionManager, cwd: string): ItemList {
	const list = new ItemList(cwd);
	for (const e of manager.getBranch()) if (e.type === "message") list.apply((e as any).message, e.id);
	return list;
}

/** The n-th user message of the current branch: the chat's n-th user item. Items carry run ids,
 *  not entry ids, while a run streams, so the client names a message by its position. */
function userEntry(l: Live, index: number) {
	const users = l.manager.getBranch().filter((e: any) => e.type === "message" && e.message.role === "user");
	const e = Number.isInteger(index) ? users[index] : undefined;
	if (!e) throw new Error("That message is not in this conversation any more.");
	return e;
}

function idleLive(key: string): Live {
	const l = live.get(key);
	if (!l) throw new Error("Session is not open.");
	if (!l.session.isIdle || l.approvals.size || l.dialogs.size) throw new Error("Wait until the agent has finished.");
	return l;
}

/** Moves the conversation to `entryId` (same file; the old path stays as a branch) and reloads the chat. */
async function navigate(l: Live, entryId: string): Promise<string | undefined> {
	const r = await l.session.navigateTree(entryId);
	if (r.cancelled) throw new Error("An extension cancelled it.");
	l.list = branchItems(l.manager, l.cwd);
	l.lastActive = Date.now();
	emit({ t: "reset", key: l.key });
	emit({ t: "state", state: state(l) });
	emit({ t: "session", summary: summary(l) });
	return r.editorText;
}

/** Back to just before the n-th user message; its text is returned for the composer. */
export async function rewind(key: string, index: number): Promise<{ text: string }> {
	const l = idleLive(key);
	return { text: (await navigate(l, userEntry(l, index).id)) ?? "" };
}

/** A new session with the conversation up to just before the n-th user message. */
export async function fork(key: string, index: number): Promise<{ key: string; text: string }> {
	const l = idleLive(key);
	const e = userEntry(l, index) as any;
	const text = textOf(e.message.content);
	if (!e.parentId) return { key: await createSession(l.cwd, l.session.model ? `${l.session.model.provider}/${l.session.model.id}` : undefined), text };
	// A second manager on the same file: branching switches the manager it runs on to the new file,
	// and the live session must stay where it is.
	const file = SessionManager.open(l.path).createBranchedSession(e.parentId);
	if (!file) throw new Error("This session is not saved to a file.");
	return { key: await openSession(file), text };
}

/** The user messages of every branch, in conversation order, with how deep in the branching they
 *  sit and whether they are on the current path. */
export function tree(key: string): TreeNode[] {
	const l = live.get(key);
	if (!l) throw new Error("Session is not open.");
	const onPath = new Set(l.manager.getBranch().map((e) => e.id));
	const out: TreeNode[] = [];
	const walk = (nodes: any[], depth: number) => {
		for (const n of nodes) {
			const e = n.entry;
			const branching = nodes.length > 1 ? 1 : 0;
			if (e.type === "message" && e.message.role === "user") {
				out.push({ id: e.id, text: textOf(e.message.content).slice(0, 200), depth: depth + branching, current: onPath.has(e.id), ts: Date.parse(e.timestamp) || 0 });
			}
			if (out.length < 2000) walk(n.children, depth + branching);
		}
	};
	walk(l.manager.getTree(), 0);
	return out;
}

/** Switches to the branch through `entryId`, at its newest message. */
export async function switchBranch(key: string, entryId: string): Promise<void> {
	const l = idleLive(key);
	let node: any = findNode(l.manager.getTree(), entryId);
	if (!node) throw new Error("That message is not in this session.");
	while (node.children.length) node = node.children.reduce((a: any, b: any) => (Date.parse(b.entry.timestamp) > Date.parse(a.entry.timestamp) ? b : a));
	await navigate(l, node.entry.id);
}

function findNode(nodes: any[], id: string): any {
	const stack = [...nodes];
	while (stack.length) {
		const n = stack.pop();
		if (n.entry.id === id) return n;
		stack.push(...n.children);
	}
	return undefined;
}

export function commandsFor(key: string) {
	const l = live.get(key);
	if (!l) return undefined;
	const loader = l.session.resourceLoader;
	const skills = loader.getSkills().skills.map((s) => ({ name: `skill:${s.name}`, description: s.description, source: "skill" as const }));
	const prompts = loader.getPrompts().prompts.map((p) => ({ name: p.name, description: p.description, source: "prompt" as const, argumentHint: p.argumentHint }));
	const ext: { name: string; description: string; source: "extension" }[] = [];
	for (const e of loader.getExtensions().extensions) {
		for (const [name, c] of e.commands) ext.push({ name, description: (c as any).description ?? "", source: "extension" });
	}
	return [...prompts, ...ext, ...skills];
}

// ---------------------------------------------------------------- approvals and dialogs

const approvalOwner = new Map<string, Live>();
const dialogOwner = new Map<string, Live>();

function askApproval(l: Live, tool: string, args: unknown, signal?: AbortSignal): Promise<boolean> {
	const approval: Approval = { id: crypto.randomBytes(8).toString("hex"), sessionKey: l.key, tool, args, created: Date.now() };
	return new Promise<boolean>((resolve) => {
		l.approvals.set(approval.id, { data: approval, resolve });
		approvalOwner.set(approval.id, l);
		signal?.addEventListener("abort", () => resolveApproval(approval.id, false), { once: true });
		emit({ t: "approval", approval });
		setStatus(l, "waiting");
		emit({ t: "session", summary: summary(l) });
		const preview = tool === "bash" ? String((args as any)?.command ?? "") : String((args as any)?.path ?? (args as any)?.file_path ?? "");
		void notify(config, "waiting", `Approve ${tool}?`, `${summary(l).title}: ${preview}`, l.key, approval.id);
	});
}

export function resolveApproval(id: string, allow: boolean): boolean {
	const l = approvalOwner.get(id);
	const p = l?.approvals.get(id);
	if (!l || !p) return false;
	l.approvals.delete(id);
	approvalOwner.delete(id);
	p.resolve(allow);
	emit({ t: "approval_done", id, sessionKey: l.key });
	if (!l.approvals.size && !l.dialogs.size) setStatus(l, l.session.isIdle ? "idle" : "tool");
	emit({ t: "session", summary: summary(l) });
	return true;
}

function askDialog(l: Live, d: Omit<Dialog, "id" | "sessionKey" | "created">, opts?: { signal?: AbortSignal; timeout?: number }): Promise<any> {
	const dialog: Dialog = { ...d, id: crypto.randomBytes(8).toString("hex"), sessionKey: l.key, created: Date.now() };
	return new Promise((resolve) => {
		l.dialogs.set(dialog.id, { data: dialog, resolve });
		dialogOwner.set(dialog.id, l);
		opts?.signal?.addEventListener("abort", () => resolveDialog(dialog.id, undefined), { once: true });
		if (opts?.timeout) setTimeout(() => resolveDialog(dialog.id, undefined), opts.timeout).unref();
		emit({ t: "dialog", dialog });
		setStatus(l, "waiting");
		void notify(config, "waiting", dialog.title, `${summary(l).title}${dialog.message ? `: ${dialog.message}` : ""}`, l.key);
	});
}

export function resolveDialog(id: string, value: unknown): boolean {
	const l = dialogOwner.get(id);
	const p = l?.dialogs.get(id);
	if (!l || !p) return false;
	l.dialogs.delete(id);
	dialogOwner.delete(id);
	const d = p.data;
	let v: unknown = undefined;
	if (d.type === "confirm") v = value === true;
	else if (d.type === "select") v = typeof value === "string" && d.options?.includes(value) ? value : undefined;
	else if (typeof value === "string") v = value.slice(0, 10_000);
	p.resolve(v);
	emit({ t: "dialog_done", id, sessionKey: l.key });
	if (!l.approvals.size && !l.dialogs.size) setStatus(l, l.session.isIdle ? "idle" : "thinking");
	return true;
}

/** The subset of pi's extension UI that makes sense in a web app; terminal-only calls are no-ops. */
function uiContext(l: Live): any {
	const passthrough: any = new Proxy(
		{},
		{
			// theme.fg("accent", text) and friends: return the text unstyled.
			get: () => (...args: unknown[]) => [...args].reverse().find((a) => typeof a === "string") ?? "",
		},
	);
	const known: Record<string, unknown> = {
		select: (title: string, options: string[], opts?: any) => askDialog(l, { type: "select", title, options: options.slice(0, 50) }, opts),
		confirm: (title: string, message: string, opts?: any) => askDialog(l, { type: "confirm", title, message }, opts),
		input: (title: string, placeholder?: string, opts?: any) => askDialog(l, { type: "input", title, placeholder }, opts),
		editor: (title: string, prefill?: string) => askDialog(l, { type: "input", title, placeholder: prefill }),
		notify: (message: string, type?: "info" | "warning" | "error") => addNotice(l, message, type ?? "info"),
		onTerminalInput: () => () => {},
		getEditorText: () => "",
		getAllThemes: () => [],
		getTheme: () => undefined,
		setTheme: () => ({ success: false, error: "Themes are not available in pi-deck." }),
		getToolsExpanded: () => false,
		getEditorComponent: () => undefined,
		custom: () => Promise.resolve(undefined),
		theme: passthrough,
	};
	return new Proxy(known, { get: (t, p: string) => (p in t ? t[p] : () => undefined) });
}
