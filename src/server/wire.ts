// Turns pi messages (live or read from a session file) into the chat items the web app renders.
// Both the session hub and the file watcher use this, so a Discord session and a pi-deck
// session look the same.
import crypto from "node:crypto";
import type { Block, ChatItem, Usage } from "../shared/protocol.ts";
import { LIMITS } from "../shared/protocol.ts";

// ---------------------------------------------------------------- image store
// Images go over the wire as URLs, not base64, so a long session does not resend megabytes.

const images = new Map<string, { mime: string; data: Buffer }>();
let imageBytes = 0;
const IMAGE_CACHE_BYTES = 150 * 1024 * 1024;

export function storeImage(base64: string, mime: string): string {
	const data = Buffer.from(base64, "base64");
	const id = crypto.createHash("sha256").update(data).digest("base64url").slice(0, 32);
	if (!images.has(id)) {
		// Raster formats only: an SVG served from this origin could carry script.
		images.set(id, { mime: /^image\/(png|jpeg|webp|gif)$/i.test(mime) ? mime.toLowerCase() : "application/octet-stream", data });
		imageBytes += data.length;
		for (const [k, v] of images) {
			if (imageBytes <= IMAGE_CACHE_BYTES) break;
			images.delete(k);
			imageBytes -= v.data.length;
		}
	}
	return `/api/img/${id}`;
}

export function getImage(id: string) {
	return images.get(id);
}

/** Reason pi-deck gives when the user denies a tool call; the result carries it as text. */
export const DENIED = "The user denied this tool call in pi-deck.";

// ---------------------------------------------------------------- content helpers

type Content = string | Array<{ type: string; text?: string; data?: string; mimeType?: string; thinking?: string }>;

export function textOf(content: Content | undefined): string {
	if (!content) return "";
	if (typeof content === "string") return content;
	return content
		.filter((c) => c.type === "text")
		.map((c) => c.text ?? "")
		.join("\n");
}

function imagesOf(content: Content | undefined): string[] {
	if (!content || typeof content === "string") return [];
	return content.filter((c) => c.type === "image" && c.data).map((c) => storeImage(c.data!, c.mimeType ?? "image/png"));
}

export function clip(s: string, max: number = LIMITS.toolOutputChars): { text: string; truncated: boolean } {
	if (s.length <= max) return { text: s, truncated: false };
	const head = Math.floor(max * 0.7);
	return { text: `${s.slice(0, head)}\n\n… ${s.length - max} characters cut …\n\n${s.slice(s.length - (max - head))}`, truncated: true };
}

export function usageOf(u: any): Usage | undefined {
	if (!u) return undefined;
	return { input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0, cost: u.cost?.total ?? 0 };
}

function blocksOf(content: any[]): Block[] {
	const out: Block[] = [];
	for (const c of content ?? []) {
		if (c.type === "text") out.push({ type: "text", text: c.text ?? "" });
		else if (c.type === "thinking") out.push({ type: "thinking", text: c.thinking ?? "" });
		else if (c.type === "toolCall") out.push({ type: "toolCall", id: c.id, name: c.name });
	}
	return out;
}

/**
 * Converts one message into items and applies it to the list: tool results update the
 * tool item their call created, everything else appends (or replaces an item with the same id).
 */
export class ItemList {
	items: ChatItem[] = [];
	private index = new Map<string, number>();

	upsert(item: ChatItem): ChatItem {
		const i = this.index.get(item.id);
		if (i === undefined) {
			this.index.set(item.id, this.items.length);
			this.items.push(item);
		} else this.items[i] = item;
		return item;
	}

	get(id: string): ChatItem | undefined {
		const i = this.index.get(id);
		return i === undefined ? undefined : this.items[i];
	}

	clear(): void {
		this.items = [];
		this.index.clear();
	}

	/** Returns the items that changed, in order. `msgId` keys messages that have no id of their own. */
	apply(m: any, msgId: string): ChatItem[] {
		const ts = typeof m.timestamp === "number" ? m.timestamp : Date.now();
		switch (m.role) {
			case "user":
				return [this.upsert({ kind: "user", id: msgId, text: textOf(m.content), images: imagesOf(m.content), ts })];
			case "assistant": {
				const changed: ChatItem[] = [
					this.upsert({
						kind: "assistant",
						id: msgId,
						blocks: blocksOf(m.content),
						model: m.model,
						usage: usageOf(m.usage),
						ts,
						streaming: m.stopReason === "pending",
						error: m.stopReason === "error" ? m.errorMessage || "The model returned an error." : m.stopReason === "aborted" ? "Stopped." : undefined,
					}),
				];
				for (const c of m.content ?? []) {
					if (c.type !== "toolCall" || this.get(c.id)) continue;
					changed.push(this.upsert({ kind: "tool", id: c.id, name: c.name, args: c.arguments ?? {}, status: "running", output: "", truncated: false, images: [], ts }));
				}
				return changed;
			}
			case "toolResult": {
				const prev = this.get(m.toolCallId);
				const out = clip(textOf(m.content));
				const item: ChatItem = {
					kind: "tool",
					id: m.toolCallId,
					name: m.toolName ?? (prev?.kind === "tool" ? prev.name : "tool"),
					args: prev?.kind === "tool" ? prev.args : {},
					status: out.text.startsWith(DENIED) ? "blocked" : m.isError ? "error" : "done",
					output: out.text,
					truncated: out.truncated,
					images: imagesOf(m.content),
					durationMs: prev?.kind === "tool" ? prev.durationMs : undefined,
					ts: prev?.ts ?? ts,
				};
				return [this.upsert(item)];
			}
			case "bashExecution": {
				const out = clip(m.output ?? "");
				return [this.upsert({ kind: "tool", id: msgId, name: "bash", args: { command: m.command }, status: m.exitCode === 0 ? "done" : "error", output: out.text, truncated: out.truncated, images: [], ts })];
			}
			case "custom":
				if (m.display === false) return [];
				return [this.upsert({ kind: "notice", id: msgId, text: textOf(m.content), level: "info", ts })];
			case "compactionSummary":
				return [this.upsert({ kind: "notice", id: msgId, text: "Earlier messages were summarized to free context.", level: "info", ts })];
			case "branchSummary":
				return [this.upsert({ kind: "notice", id: msgId, text: "Switched branch; the previous branch was summarized.", level: "info", ts })];
			default:
				return [];
		}
	}
}

/** A short title for a session: its name, or its first user message. */
export function titleOf(name: string | undefined, firstMessage: string): string {
	const t = (name || firstMessage || "New session").replace(/\s+/g, " ").trim();
	return t.length > 80 ? `${t.slice(0, 77)}…` : t;
}
