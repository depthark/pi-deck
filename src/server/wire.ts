// Turns pi messages (live or read from a session file) into the chat items the web app renders.
// Both the session hub and the file watcher use this, so a Discord session and a pi-deck
// session look the same.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

// ---------------------------------------------------------------- images in text
// Agents often save a screenshot or a generated picture to a file and print its path, or print
// a PNG as base64 (agent-desktop screenshot without a path). Both become images in the chat.

const MAX_SHOWN = 6;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
/** A path-like token ending in a raster image extension: C:\x\shot.png, /tmp/a.jpg, out/b.webp. */
const IMAGE_PATH = /[^\s"'`<>|*?()[\]{},;=]+\.(?:png|jpe?g|webp|gif)(?=$|[\s"'`)\]},.;:])/gi;
/** A base64 PNG or JPEG of some size, as printed in JSON. */
const BASE64_IMAGE = /(iVBORw0KGgo|\/9j\/)[A-Za-z0-9+/]{400,}={0,2}/g;
const byPath = new Map<string, { mtime: number; size: number; url: string }>();

function fileImage(raw: string, cwd: string | undefined): string | undefined {
	let p = raw;
	if (/^file:/i.test(p)) {
		try {
			p = fileURLToPath(p);
		} catch {
			return undefined;
		}
	}
	// path.resolve also folds the doubled backslashes of a path printed inside JSON.
	const abs = path.isAbsolute(p) ? path.resolve(p) : cwd ? path.resolve(cwd, p) : undefined;
	if (!abs) return undefined;
	let st: fs.Stats;
	try {
		st = fs.statSync(abs);
	} catch {
		return undefined;
	}
	if (!st.isFile() || st.size === 0 || st.size > MAX_FILE_BYTES) return undefined;
	const hit = byPath.get(abs);
	if (hit && hit.mtime === st.mtimeMs && hit.size === st.size && getImage(hit.url.slice(9))) return hit.url;
	try {
		const url = storeImage(fs.readFileSync(abs).toString("base64"), MIME[path.extname(abs).toLowerCase()] ?? "image/png");
		if (byPath.size > 2000) byPath.clear(); // the image store drops old images anyway
		byPath.set(abs, { mtime: st.mtimeMs, size: st.size, url });
		return url;
	} catch {
		return undefined;
	}
}

/** Text with base64 images taken out, plus the images it shows (attached, inline or by path). */
export function mediaOf(content: Content | undefined, cwd?: string, text = textOf(content)): { text: string; images: string[] } {
	const images = imagesOf(content);
	const out = text.length > 1000 ? text.replace(BASE64_IMAGE, (b64, head: string) => {
		images.push(storeImage(b64, head === "/9j/" ? "image/jpeg" : "image/png"));
		return "[image]";
	}) : text;
	let tries = 0;
	for (const m of out.matchAll(IMAGE_PATH)) {
		// A listing of thousands of image names must not mean thousands of stat calls.
		if (images.length >= MAX_SHOWN || ++tries > 40) break;
		const url = fileImage(m[0], cwd);
		if (url) images.push(url);
	}
	return { text: out, images: [...new Set(images)].slice(0, MAX_SHOWN) };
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
	/** The session's folder, for image paths relative to it. */
	cwd?: string;

	constructor(cwd?: string) {
		this.cwd = cwd;
	}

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
				const blocks = blocksOf(m.content);
				// Pictures the reply points to; not while it streams (paths still being written).
				const shown = m.stopReason === "pending" ? [] : mediaOf(undefined, this.cwd, blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n")).images;
				const changed: ChatItem[] = [
					this.upsert({
						kind: "assistant",
						id: msgId,
						blocks,
						images: shown,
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
				const media = mediaOf(m.content, this.cwd);
				const out = clip(media.text);
				const item: ChatItem = {
					kind: "tool",
					id: m.toolCallId,
					name: m.toolName ?? (prev?.kind === "tool" ? prev.name : "tool"),
					args: prev?.kind === "tool" ? prev.args : {},
					status: out.text.startsWith(DENIED) ? "blocked" : m.isError ? "error" : "done",
					output: out.text,
					truncated: out.truncated,
					images: media.images,
					durationMs: prev?.kind === "tool" ? prev.durationMs : undefined,
					ts: prev?.ts ?? ts,
				};
				return [this.upsert(item)];
			}
			case "bashExecution": {
				const media = mediaOf(undefined, this.cwd, m.output ?? "");
				const out = clip(media.text);
				return [this.upsert({ kind: "tool", id: msgId, name: "bash", args: { command: m.command }, status: m.exitCode === 0 ? "done" : "error", output: out.text, truncated: out.truncated, images: media.images, ts })];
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
