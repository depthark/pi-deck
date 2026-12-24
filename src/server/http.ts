// HTTP API, static app and WebSocket. Every request passes checkOrigin; everything except the
// app shell, pairing and the service worker needs a paired device.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import type { ClientEvent, ForgeId, RemoteProject, ServerEvent, SessionTarget, StatusReport } from "../shared/protocol.ts";
import { LIMITS } from "../shared/protocol.ts";
import {
	authenticate,
	checkOrigin,
	isLoopbackHost,
	newPairCode,
	pair,
	pairAllowed,
	revokeDevice,
	sameOrigin,
	sessionCookie,
} from "./auth.ts";
import { emit, keyOf, onEvent } from "./bus.ts";
import { type Config, type Device, loadState, saveState, settings } from "./config.ts";
import * as hub from "./hub.ts";
import { integrations, llamaModel, runAction, speak, transcribe, watchStatus } from "./integrations.ts";
import { markSeen, setMeta } from "./meta.ts";
import { sessionServers } from "./ports.ts";
import { openPreview, PreviewError, previewOn, previewOrigin, previewPort } from "./preview.ts";
import { stop as stopProcess } from "./processes.ts";
import * as files from "./files.ts";
import * as usage from "./usage.ts";
import * as review from "./review.ts";
import * as terminal from "./terminal.ts";
import { createWorktree, mergeWorktree, removeWorktree, worktreeOf } from "./worktrees.ts";
import { addSubscription, notify, pushCount, recent, removeSubscription, setViewing, vapidPublicKey } from "./notify.ts";
import { piOverview } from "./pi.ts";
import { getImage } from "./wire.ts";
import { fileInfo, fileSnapshot, fileSummary, listSessions, relayPrompt, relaySources, setFollowed, watchFile } from "./watcher.ts";
import { ForgeError } from "./forge.ts";
import { emptyOld, restoreSession, TrashError, trashSession } from "./trash.ts";
import * as git from "./git.ts";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web");

class HttpError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

type Ctx = { req: http.IncomingMessage; res: http.ServerResponse; url: URL; device?: Device; params: string[] };
type Handler = (c: Ctx) => Promise<unknown> | unknown;

// ---------------------------------------------------------------- helpers

function securityHeaders(res: http.ServerResponse, host: string, frame: string | undefined): void {
	res.setHeader(
		"Content-Security-Policy",
		[
			"default-src 'self'",
			"script-src 'self'",
			"style-src 'self' 'unsafe-inline'",
			"img-src 'self' data: blob:",
			"media-src 'self' blob:",
			`connect-src 'self' ws://${host} wss://${host}`,
			"worker-src 'self'",
			"manifest-src 'self'",
			"font-src 'self'",
			"object-src 'none'",
			"base-uri 'none'",
			// Only the preview, which has an origin of its own.
			`frame-src ${frame ?? "'none'"}`,
			"frame-ancestors 'none'",
			"form-action 'self'",
		].join("; "),
	);
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.setHeader("Referrer-Policy", "no-referrer");
	res.setHeader("X-Frame-Options", "DENY");
	res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
	res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
	res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)");
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
	const data = JSON.stringify(body ?? { ok: true });
	res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
	res.end(data);
}

async function readBody(req: http.IncomingMessage, max: number): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const c of req) {
		size += (c as Buffer).length;
		if (size > max) throw new HttpError(413, "Request is too large.");
		chunks.push(c as Buffer);
	}
	return Buffer.concat(chunks);
}

async function json(req: http.IncomingMessage, max = 1024 * 1024): Promise<any> {
	if (!String(req.headers["content-type"] ?? "").includes("application/json")) throw new HttpError(415, "Expected JSON.");
	try {
		return JSON.parse((await readBody(req, max)).toString("utf8") || "{}");
	} catch (e) {
		if (e instanceof HttpError) throw e;
		throw new HttpError(400, "Invalid JSON.");
	}
}

const str = (v: unknown, max: number, name: string): string => {
	if (typeof v !== "string") throw new HttpError(400, `${name} must be text.`);
	if (v.length > max) throw new HttpError(400, `${name} is too long.`);
	return v;
};

function images(v: unknown): { data: string; mimeType: string }[] {
	if (v === undefined) return [];
	if (!Array.isArray(v) || v.length > LIMITS.images) throw new HttpError(400, `At most ${LIMITS.images} images.`);
	return v.map((i: any) => {
		if (typeof i?.data !== "string" || !/^image\/(png|jpeg|webp|gif)$/.test(i?.mimeType)) throw new HttpError(400, "Images must be PNG, JPEG, WebP or GIF.");
		if (i.data.length * 0.75 > LIMITS.imageBytes) throw new HttpError(413, "An image is too large.");
		return { data: i.data, mimeType: i.mimeType };
	});
}

// ---------------------------------------------------------------- routes

const routes: { method: string; re: RegExp; auth: boolean; h: Handler }[] = [];
const route = (method: string, pattern: string, h: Handler, auth = true) =>
	routes.push({ method, re: new RegExp(`^${pattern.replace(/:[a-z]+/g, "([^/]+)")}$`), auth, h });

let currentConfig: Config;

export function buildRoutes(config: Config, version: string): void {
	currentConfig = config;
	route("GET", "/api/me", ({ device }) => ({ device: { id: device!.id, name: device!.name }, version, push: pushCount(device!.id) > 0, vapidKey: vapidPublicKey() }));

	route(
		"POST",
		"/api/pair",
		async ({ req, res }) => {
			const ip = req.socket.remoteAddress ?? "?";
			if (!pairAllowed(ip)) throw new HttpError(429, "Too many attempts. Wait a minute.");
			const b = await json(req, 4096);
			const result = pair(str(b.code, 40, "code"), typeof b.name === "string" ? b.name : "Browser", "browser");
			if (!result) throw new HttpError(401, "That code is wrong or expired. Create a new one.");
			res.setHeader("Set-Cookie", sessionCookie(result.token, !isLoopbackHost(req)));
			return { device: { id: result.device.id, name: result.device.name } };
		},
		false,
	);

	route("POST", "/api/logout", ({ res, device }) => {
		revokeDevice(device!.id);
		res.setHeader("Set-Cookie", `pi_deck=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`);
		return { ok: true };
	});

	// ----- sessions
	route("GET", "/api/sessions", ({ url }) => {
		const q = url.searchParams.get("q") ?? undefined;
		const scope = url.searchParams.get("scope");
		return { sessions: listSessions({ archived: scope === "archive" ? true : scope === "live" ? false : undefined, q, limit: Number(url.searchParams.get("limit")) || 300 }), recentCwds: loadState().recentCwds, workspace: config.workspace, relays: relaySources() };
	});

	route("POST", "/api/sessions", async ({ req }) => {
		const b = await json(req);
		const target = (b.target ?? { kind: "folder", path: b.cwd ?? config.workspace }) as SessionTarget;
		let cwd = await targetFolder(target);
		if (target.worktree) cwd = await createWorktree(cwd, target.worktree.name ? str(target.worktree.name, 80, "worktree name") : undefined);
		const key = await hub.createSession(cwd, b.model ? str(b.model, 300, "model") : undefined);
		// Changing the folder before the first message replaces the empty session.
		if (typeof b.replace === "string") hub.discardEmpty(b.replace);
		return { key };
	});

	// Stop a program the agent left running. Only processes pi-deck saw a tool call of this session start.
	route("POST", "/api/sessions/:key/processes/:pid/stop", async ({ params }) => {
		const pid = Number(params[1]);
		if (!Number.isInteger(pid) || pid <= 0) throw new HttpError(400, "Unknown process.");
		if (!(await stopProcess(params[0]!, pid))) throw new HttpError(404, "That process is not running any more.");
		return { ok: true };
	});

	// A name of your own (empty: automatic again), pinned or not, a color or null.
	route("POST", "/api/sessions/:key/meta", async ({ req, params }) => {
		const b = await json(req, 4096);
		const find = () => hub.liveSummary(params[0]!) ?? fileSummary(params[0]!);
		const s = find();
		if (!s?.id) throw new HttpError(404, "Session not found.");
		setMeta(s.id, { title: b.title, pinned: b.pinned, color: b.color === null ? "" : b.color });
		const next = find()!;
		emit({ t: "session", summary: next });
		return { summary: next };
	});

	// Delete goes to the trash (30 days); the id it returns undoes it.
	route("DELETE", "/api/sessions/:key", ({ params }) => {
		try {
			return { trashId: trashSession(params[0]!) };
		} catch (e) {
			throw asHttp(e);
		}
	});
	route("POST", "/api/trash/:id/restore", async ({ params }) => {
		if (!/^[0-9a-f]{16}$/.test(params[0]!)) throw new HttpError(404, "That session is no longer in the trash.");
		return { key: await restoreSession(params[0]!).catch((e) => Promise.reject(asHttp(e))) };
	});

	route("GET", "/api/sessions/:key", ({ params }) => {
		const snap = hub.snapshot(params[0]!) ?? fileSnapshot(params[0]!);
		if (!snap) throw new HttpError(404, "Session not found.");
		return snap;
	});

	route("POST", "/api/sessions/:key/prompt", async ({ req, params }) => {
		const key = params[0]!;
		const b = await json(req, 48 * 1024 * 1024);
		const text = str(b.text ?? "", LIMITS.promptChars, "message");
		const imgs = images(b.images);
		if (!text.trim() && !imgs.length) throw new HttpError(400, "Write a message first.");
		const mode = b.mode === "steer" ? "steer" : "followUp";
		const voice = b.voice === true && !!config.integrations.tts;
		if (!hub.isLive(key)) {
			const f = fileInfo(key);
			if (!f) throw new HttpError(404, "Session not found.");
			if (hub.isDeckSession(f.path)) await hub.openSession(f.path);
			else return relayPrompt(key, text, imgs).then(() => ({ ok: true, relayed: true }));
		}
		await hub.prompt(key, text, imgs, mode, voice);
		return { ok: true };
	});

	route("POST", "/api/sessions/:key/resume", async ({ params }) => {
		const f = fileInfo(params[0]!);
		if (!f) throw new HttpError(404, "Session not found.");
		if (Date.now() - f.modified < 2 * 60_000 && !hub.isDeckSession(f.path)) {
			throw new HttpError(409, "This session changed in the last two minutes; another program may still be using it.");
		}
		return { key: await hub.openSession(f.path) };
	});

	route("POST", "/api/sessions/:key/abort", async ({ params }) => {
		await hub.abort(params[0]!);
		return { ok: true };
	});

	// Session refusals (still working, a message that is gone) are conflicts, not crashes. A pi-deck
	// session that was unloaded (restart, idle) is opened again first, as sending a message does.
	const sessionOp = async <T>(key: string, f: () => T | Promise<T>): Promise<T> => {
		if (!hub.isLive(key)) {
			const info = fileInfo(key);
			if (!info) throw new HttpError(404, "Session not found.");
			if (!hub.isDeckSession(info.path)) throw new HttpError(409, "Take this session over in pi-deck first.");
			await hub.openSession(info.path);
		}
		try {
			return await f();
		} catch (e) {
			throw e instanceof HttpError ? e : new HttpError(409, (e as Error).message);
		}
	};

	route("POST", "/api/sessions/:key/model", async ({ req, params }) => {
		const b = await json(req);
		const model = str(b.model, 300, "model");
		await sessionOp(params[0]!, () => hub.setModel(params[0]!, model));
		return { ok: true };
	});

	route("POST", "/api/sessions/:key/thinking", async ({ req, params }) => {
		const level = str((await json(req)).level, 20, "level");
		await sessionOp(params[0]!, () => hub.setThinking(params[0]!, level));
		return { ok: true };
	});

	// ----- session tree: rewind, fork, branches (pi-deck sessions, idle only)
	const msgIndex = (v: unknown) => {
		if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 100_000) throw new HttpError(400, "A message number is required.");
		return v;
	};
	route("POST", "/api/sessions/:key/rewind", async ({ req, params }) => {
		const index = msgIndex((await json(req)).index);
		return sessionOp(params[0]!, () => hub.rewind(params[0]!, index));
	});
	route("POST", "/api/sessions/:key/fork", async ({ req, params }) => {
		const index = msgIndex((await json(req)).index);
		return sessionOp(params[0]!, () => hub.fork(params[0]!, index));
	});
	route("GET", "/api/sessions/:key/tree", ({ params }) => sessionOp(params[0]!, () => ({ nodes: hub.tree(params[0]!) })));
	route("POST", "/api/sessions/:key/tree", async ({ req, params }) => {
		const id = str((await json(req)).id, 64, "id");
		await sessionOp(params[0]!, () => hub.switchBranch(params[0]!, id));
		return { ok: true };
	});

	route("GET", "/api/usage", async ({ url }) => usage.report(Math.min(365, Math.max(1, Number(url.searchParams.get("days")) || 30))));

	route("POST", "/api/sessions/:key/follow", async ({ req, params }) => {
		const b = await json(req);
		setFollowed(params[0]!, b.on === true);
		return { ok: true };
	});

	route("GET", "/api/sessions/:key/commands", ({ params }) => ({ commands: hub.commandsFor(params[0]!) ?? [] }));

	route("POST", "/api/approvals/:id", async ({ req, params }) => {
		const b = await json(req);
		if (!hub.resolveApproval(params[0]!, b.allow === true)) throw new HttpError(404, "This request was already answered.");
		return { ok: true };
	});

	route("POST", "/api/dialogs/:id", async ({ req, params }) => {
		const b = await json(req);
		if (!hub.resolveDialog(params[0]!, b.value)) throw new HttpError(404, "This question was already answered.");
		return { ok: true };
	});

	route("GET", "/api/img/:id", ({ res, params }) => {
		const img = getImage(params[0]!);
		if (!img) throw new HttpError(404, "Image expired. Reopen the session.");
		res.writeHead(200, { "Content-Type": img.mime, "Cache-Control": "private, max-age=86400, immutable", "Content-Length": img.data.length, "Content-Disposition": "inline" });
		res.end(img.data);
		return undefined;
	});

	// ----- git, GitLab and GitHub
	route("GET", "/api/sessions/:key/repo", async ({ params }) => ({ repo: await repoWithWorktree(sessionCwd(params[0]!)) }));

	route("POST", "/api/sessions/:key/worktree/merge", async ({ params }) => {
		const dir = idleDeckCwd(params[0]!);
		return { message: await mergeWorktree(dir), repo: await repoWithWorktree(dir) };
	});

	route("POST", "/api/sessions/:key/worktree/remove", async ({ req, params }) => {
		const b = await json(req, 1024);
		await removeWorktree(idleDeckCwd(params[0]!), b.force === true);
		return { ok: true };
	});

	// ----- review: hunks, commit, push, pull / merge requests
	route("GET", "/api/sessions/:key/review", async ({ params }) => {
		const info = await repoWithWorktree(sessionCwd(params[0]!));
		if (!info.git) throw new HttpError(409, "This folder is not a git repository.");
		return { repo: info, files: await review.review(info.root) };
	});

	route("POST", "/api/sessions/:key/review/hunk", async ({ req, params }) => {
		const b = await json(req, 4096);
		const root = await idleRoot(params[0]!);
		if (!["stage", "unstage", "revert"].includes(b.action)) throw new HttpError(400, "Unknown action.");
		await review.hunkAction(root, str(b.file, 1000, "file"), str(b.id, 64, "hunk"), b.action);
		return { files: await review.review(root) };
	});

	route("POST", "/api/sessions/:key/review/file", async ({ req, params }) => {
		const b = await json(req, 4096);
		const root = await idleRoot(params[0]!);
		if (!["stage", "unstage", "revert"].includes(b.action)) throw new HttpError(400, "Unknown action.");
		await review.fileAction(root, str(b.file, 1000, "file"), b.action);
		return { files: await review.review(root) };
	});

	route("POST", "/api/sessions/:key/review/stage-all", async ({ params }) => {
		const root = await idleRoot(params[0]!);
		await review.stageAll(root);
		return { files: await review.review(root) };
	});

	route("POST", "/api/sessions/:key/review/commit", async ({ req, params }) => {
		const b = await json(req, 64 * 1024);
		const root = await idleRoot(params[0]!);
		const r = await review.commit(root, str(b.message, 20_000, "message"), b.push === true);
		return { ...r, files: await review.review(root), repo: await repoWithWorktree(root) };
	});

	route("POST", "/api/sessions/:key/review/push", async ({ params }) => {
		const root = await idleRoot(params[0]!);
		await review.pushBranch(root);
		return { repo: await repoWithWorktree(root) };
	});

	route("POST", "/api/sessions/:key/review/suggest", async ({ params }) => {
		const cwd = sessionCwd(params[0]!);
		const info = await git.repoInfo(cwd);
		if (!info.git) throw new HttpError(409, "This folder is not a git repository.");
		const diff = await review.diffForMessage(info.root);
		if (!diff.trim()) throw new HttpError(409, "There is nothing to describe.");
		const text = await hub.completeOnce(
			params[0]!,
			cwd,
			"You write git commit messages. Reply with the message only: a subject line in the imperative, at most 72 characters, then a blank line and a short body only when the change needs one. No code fences, no quotes.",
			`Write the commit message for this change:\n\n${diff}`,
		);
		return { message: text.replace(/^```[a-z]*\n?|```$/g, "").trim() };
	});

	route("GET", "/api/sessions/:key/review/pr", async ({ params }) => {
		const info = await git.repoInfo(sessionCwd(params[0]!));
		if (!info.git) return {};
		return { pr: await review.findPullRequest(info.root).catch(() => undefined) };
	});

	route("POST", "/api/sessions/:key/review/pr", async ({ req, params }) => {
		const b = await json(req, 64 * 1024);
		const root = await idleRoot(params[0]!);
		const w = worktreeOf(root);
		const pr = await review.createPullRequest(root, { title: str(b.title, 250, "title"), body: typeof b.body === "string" ? b.body.slice(0, 50_000) : "", base: b.base ? str(b.base, 200, "base") : w?.base });
		return { pr, repo: await repoWithWorktree(root) };
	});

	// ----- files: @ mentions, browser, editor (inside the session folder only)
	route("GET", "/api/sessions/:key/files", async ({ url, params }) => {
		const cwd = sessionCwd(params[0]!);
		return { files: files.search(await files.projectFiles(cwd), (url.searchParams.get("q") ?? "").slice(0, 200)) };
	});

	route("GET", "/api/sessions/:key/fs", ({ url, params }) => {
		const rel = url.searchParams.get("path") ?? "";
		return { path: rel, entries: files.listDir(sessionCwd(params[0]!), rel) };
	});

	route("GET", "/api/sessions/:key/fs/file", ({ url, params }) => files.readFile(sessionCwd(params[0]!), url.searchParams.get("path") ?? ""));

	route("POST", "/api/sessions/:key/fs/file", async ({ req, params }) => {
		const b = await json(req, 2 * 1024 * 1024);
		if (typeof b.text !== "string") throw new HttpError(400, "Text is required.");
		return files.writeFile(sessionCwd(params[0]!), str(b.path, 2000, "path"), b.text, typeof b.mtime === "number" ? b.mtime : undefined);
	});

	// ----- terminals
	route("GET", "/api/terminal/shells", () => ({ shells: terminal.shells().map(({ id, label }) => ({ id, label })) }));

	route("GET", "/api/sessions/:key/terminals", ({ params }) => ({ terminals: terminal.list(params[0]!) }));

	route("POST", "/api/sessions/:key/terminals", async ({ req, params }) => {
		const b = await json(req, 1024);
		const cwd = sessionCwd(params[0]!);
		if (!fs.existsSync(cwd)) throw new HttpError(409, `${cwd} does not exist any more.`);
		try {
			return { terminal: await terminal.create(params[0]!, cwd, typeof b.shell === "string" ? b.shell : undefined, { cols: Number(b.cols) || 100, rows: Number(b.rows) || 30 }) };
		} catch (e) {
			throw new HttpError(409, (e as Error).message);
		}
	});

	route("DELETE", "/api/sessions/:key/terminals/:id", ({ params }) => {
		if (!terminal.kill(params[1]!, params[0]!)) throw new HttpError(404, "No such terminal.");
		return { ok: true };
	});

	route("GET", "/api/sessions/:key/branches", async ({ params }) => {
		const info = await git.repoInfo(sessionCwd(params[0]!));
		if (!info.git) throw new HttpError(409, "This folder is not a git repository.");
		return git.branches(info.root);
	});

	route("POST", "/api/sessions/:key/branch", async ({ req, params }) => {
		const b = await json(req, 4096);
		const info = await git.repoInfo(idleDeckCwd(params[0]!));
		if (!info.git) throw new HttpError(409, "This folder is not a git repository.");
		await git.switchBranch(info.root, str(b.name, 200, "branch"), b.create === true);
		return { repo: await repoWithWorktree(info.root) };
	});

	route("POST", "/api/sessions/:key/publish", async ({ req, params }) => {
		const b = await json(req, 8192);
		const dir = idleDeckCwd(params[0]!);
		const f = git.forgeOf(b.forge ?? "gitlab");
		const visibility = ["private", "internal", "public"].includes(b.visibility) ? b.visibility : "private";
		const owner = b.owner === undefined || b.owner === null ? undefined : str(String(b.owner), 100, "owner");
		const r = await git.publish(dir, f, { name: str(b.name, 255, "name"), owner, visibility });
		return { ...r, repo: await git.repoInfo(dir) };
	});

	route("GET", "/api/git/repos", async ({ url }) => {
		const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 100);
		const local = git.localRepos(config.workspace);
		const byRemote = new Map(local.filter((r) => r.remote).map((r) => [git.remoteKey(r.remote!), r.path]));
		const errors: Partial<Record<ForgeId, string>> = {};
		const lists = await Promise.all(
			Object.values(git.FORGES)
				.filter((f) => f.client.connected())
				.map((f) =>
					f.projects(q || undefined).then(
						(list) => list.map((p) => ({ ...p, local: byRemote.get(git.remoteKey(p.webUrl)) })),
						(e: Error) => ((errors[f.id] = e.message), [] as RemoteProject[]),
					),
				),
		);
		return {
			workspace: config.workspace,
			local: q ? local.filter((r) => r.name.toLowerCase().includes(q) || r.remote?.toLowerCase().includes(q)) : local,
			projects: lists.flat(),
			errors,
		};
	});

	// The same routes for GitLab and GitHub: /api/git/gitlab/…, /api/git/github/…
	for (const f of Object.values(git.FORGES)) {
		const { client, label } = f;
		route("GET", `/api/git/${f.id}`, ({ req }) => client.status(redirectOrigins(req)));

		route("POST", `/api/git/${f.id}/authorize`, async ({ req }) => {
			const b = await json(req, 4096);
			const base = str(b.base ?? client.spec.defaultBase, 300, `${label} address`);
			const clientId = str(b.clientId, 200, "Client ID");
			const clientSecret = b.clientSecret ? str(b.clientSecret, 200, "Client secret") : undefined;
			return { url: client.authorizeUrl({ base, clientId, clientSecret, redirectUri: `${originOf(req)}${client.callbackPath}` }) };
		});

		// The forge sends the browser back here. The session cookie is SameSite=Strict, so it is not sent
		// on this cross-site redirect; the one-time state (handed to a paired device) and PKCE protect the login.
		route(
			"GET",
			client.callbackPath,
			async ({ url, res }) => {
				const state = url.searchParams.get("state") ?? "";
				const code = url.searchParams.get("code") ?? "";
				const denied = url.searchParams.get("error_description") ?? url.searchParams.get("error");
				let result = "connected";
				let message = "";
				try {
					if (denied) throw new Error(denied);
					if (!state || !code || state.length > 200 || code.length > 2000) throw new Error(`${label} sent an incomplete answer.`);
					await client.completeLogin(state, code);
				} catch (e) {
					result = "error";
					message = (e as Error).message.slice(0, 300);
				}
				res.writeHead(302, { Location: `/settings?${f.id}=${result}${message ? `&message=${encodeURIComponent(message)}` : ""}`, "Cache-Control": "no-store" });
				res.end();
				return undefined;
			},
			false,
		);

		route("GET", `/api/git/${f.id}/owners`, async () => ({ owners: await f.owners() }));

		route("POST", `/api/git/${f.id}/disconnect`, async () => {
			await client.disconnect();
			return { ok: true };
		});
	}

	// For `pi-deck git-credential`, which git runs as a credential helper. Local CLI token only.
	// tailscale serve also connects from 127.0.0.1, so the Host must be loopback as well.
	route("POST", "/api/git/credential", async ({ req, device }) => {
		const ip = req.socket.remoteAddress ?? "";
		if (device!.kind !== "cli" || !isLoopbackHost(req) || !/^(127\.|::1$|::ffff:127\.)/.test(ip)) throw new HttpError(403, "Only the local command line can ask for git credentials.");
		const b = await json(req, 4096);
		const cred = await git.gitCredential(str(b.protocol ?? "", 20, "protocol"), str(b.host ?? "", 300, "host"));
		return cred ?? {};
	});

	// ----- status, integrations, actions
	route("GET", "/api/status", async (): Promise<StatusReport> => ({
		version,
		pi: await piOverview(config.workspace),
		integrations: integrations(),
		actions: config.actions.map((a) => ({ id: a.id, label: a.label, confirm: a.confirm !== false })),
		features: { push: true, stt: !!config.integrations.stt, tts: !!config.integrations.tts, preview: previewOn(), approvals: settings(config).approvals, relays: relaySources() },
	}));

	route("POST", "/api/llama/:action", async ({ req, params }) => {
		const action = params[0];
		if (action !== "load" && action !== "unload") throw new HttpError(404, "Unknown action.");
		const b = await json(req);
		await llamaModel(action, str(b.model, 200, "model"));
		return { ok: true };
	});

	route("POST", "/api/actions/:id", async ({ params }) => {
		const a = config.actions.find((x) => x.id === params[0]);
		if (!a) throw new HttpError(404, "Unknown action.");
		const r = await runAction(a);
		void notify(config, r.code === 0 ? "info" : "error", `${a.label}: ${r.code === 0 ? "done" : "failed"}`, r.output.slice(-300));
		return r;
	});

	// ----- notifications
	route("GET", "/api/notifications", () => ({ notifications: recent(100) }));

	route("POST", "/api/notify", async ({ req }) => {
		const b = await json(req, 16 * 1024);
		const kind = ["done", "waiting", "error", "info"].includes(b.kind) ? b.kind : "info";
		const n = await notify(config, kind, str(b.title ?? "pi-deck", 120, "title"), str(b.body ?? "", 2000, "body"));
		return { id: n?.id ?? null };
	});

	route("POST", "/api/push", async ({ req, device }) => {
		const b = await json(req, 8192);
		const err = addSubscription(device!.id, b.subscription);
		if (err) throw new HttpError(400, err);
		return { ok: true };
	});

	route("DELETE", "/api/push", async ({ req }) => {
		const b = await json(req, 8192);
		removeSubscription(str(b.endpoint, 2000, "endpoint"));
		return { ok: true };
	});

	route("POST", "/api/push/test", async () => {
		await notify(config, "info", "pi-deck", "Notifications work.");
		return { ok: true };
	});

	// ----- preview of a local dev server
	route("GET", "/api/sessions/:key/servers", async ({ params }) => {
		const snap = hub.snapshot(params[0]!) ?? fileSnapshot(params[0]!);
		if (!snap) throw new HttpError(404, "Session not found.");
		return { servers: await sessionServers(params[0]!, snap.items, [config.port, previewPort(config)]) };
	});

	route("POST", "/api/preview", async ({ req, device }) => {
		const b = await json(req, 8192);
		return openPreview(req, config, device!.id, b.port, b.path);
	});

	// ----- speech to text (audio body, never stored)
	route("POST", "/api/stt", async ({ req }) => {
		const mime = String(req.headers["content-type"] ?? "");
		if (!/^audio\/[a-z0-9.+-]+/i.test(mime)) throw new HttpError(415, "Expected audio.");
		const audio = await readBody(req, LIMITS.audioBytes);
		return { text: await transcribe(audio, mime.split(";")[0]!) };
	});

	// ----- text to speech (one sentence or so at a time, never stored)
	route("POST", "/api/tts", async ({ req, res }) => {
		const text = str((await json(req, 16 * 1024)).text, LIMITS.speechChars, "text").trim();
		if (!text) throw new HttpError(400, "Nothing to say.");
		const audio = await speak(text);
		res.writeHead(200, { "Content-Type": audio.mime, "Content-Length": audio.data.length, "Cache-Control": "no-store" });
		res.end(audio.data);
	});

	// ----- settings and devices
	route("GET", "/api/settings", () => ({ settings: settings(config) }));

	route("POST", "/api/settings", async ({ req }) => {
		const b = await json(req);
		const cur = settings(config);
		const next = {
			approvals: typeof b.approvals === "boolean" ? b.approvals : cur.approvals,
			approvalTools: Array.isArray(b.approvalTools) ? b.approvalTools.filter((t: unknown) => typeof t === "string").slice(0, 30) : cur.approvalTools,
			persona: typeof b.persona === "string" ? b.persona.slice(0, 40) : cur.persona,
			notify: { ...cur.notify, ...(b.notify && typeof b.notify === "object" ? pickNotify(b.notify) : {}) },
		};
		loadState().settings = next;
		saveState(true);
		return { settings: next };
	});

	route("GET", "/api/devices", ({ device }) => ({
		devices: loadState().devices.map((d) => ({ id: d.id, name: d.name, kind: d.kind, created: d.created, lastSeen: d.lastSeen, current: d.id === device!.id, push: pushCount(d.id) })),
	}));

	route("POST", "/api/devices/code", () => ({ ...newPairCode(), remoteUrls: config.allowedHosts.map((h) => `https://${h}/`) }));

	route("DELETE", "/api/devices/:id", ({ params }) => {
		if (!revokeDevice(params[0]!)) throw new HttpError(404, "Device not found.");
		return { ok: true };
	});
}

function pickNotify(n: any) {
	const out: Record<string, unknown> = {};
	for (const k of ["done", "waiting", "error", "info"]) if (typeof n[k] === "boolean") out[k] = n[k];
	if (["followed", "all", "none"].includes(n.external)) out.external = n.external;
	return out;
}

/** Folder of any session pi-deck knows, live or watched. */
function sessionCwd(key: string): string {
	const cwd = hub.liveInfo(key)?.cwd ?? fileInfo(key)?.cwd;
	if (!cwd) throw new HttpError(404, "Session not found.");
	return cwd;
}

/** Git changes only in pi-deck's own sessions, and not while the agent works in the folder. */
function idleDeckCwd(key: string): string {
	const l = hub.liveInfo(key);
	if (!l) throw new HttpError(409, "Open this session in pi-deck first.");
	if (l.status !== "idle" && l.status !== "error") throw new HttpError(409, "Wait until the agent finishes.");
	return l.cwd;
}

/** The repository root of a session whose agent is not working right now (git changes wait). */
async function idleRoot(key: string): Promise<string> {
	const l = hub.liveInfo(key);
	if (l && l.status !== "idle" && l.status !== "error") throw new HttpError(409, "Wait until the agent finishes.");
	const info = await git.repoInfo(sessionCwd(key));
	if (!info.git) throw new HttpError(409, "This folder is not a git repository.");
	return info.root;
}

async function repoWithWorktree(dir: string) {
	const repo = await git.repoInfo(dir);
	const w = repo.git ? worktreeOf(repo.root) : undefined;
	return w ? { ...repo, worktree: { branch: w.branch, base: w.base, repo: w.repo } } : repo;
}

async function targetFolder(t: SessionTarget): Promise<string> {
	if (t?.kind === "remote") return git.cloneProject(currentConfig.workspace, git.forgeOf(t.forge), Number(t.id));
	if (t?.kind === "new") return git.newLocalProject(currentConfig.workspace, str(t.name, 100, "name"));
	const dir = path.resolve(str(t?.path, 1000, "folder"));
	if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new HttpError(400, `Folder ${dir} does not exist.`);
	return dir;
}

const asHttp = (e: unknown) => (e instanceof git.GitError || e instanceof ForgeError || e instanceof files.FileError || e instanceof TrashError || e instanceof PreviewError ? new HttpError(e.status, e.message) : e);

/** The address the browser used: http on loopback, https through tailscale serve. */
function originOf(req: http.IncomingMessage): string {
	return `${isLoopbackHost(req) ? "http" : "https"}://${String(req.headers.host)}`;
}

/** Every address pi-deck answers on, the one the browser uses first. */
function redirectOrigins(req: http.IncomingMessage): string[] {
	const port = currentConfig.port;
	return [...new Set([originOf(req), `http://127.0.0.1:${port}`, `http://localhost:${port}`, ...currentConfig.allowedHosts.map((h) => `https://${h}`)])];
}

// ---------------------------------------------------------------- static files

const MIME: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json",
	".webmanifest": "application/manifest+json",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".txt": "text/plain; charset=utf-8",
};
const compressed = new Map<string, { br: Buffer; raw: Buffer; mtime: number }>();

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): boolean {
	let rel: string;
	try {
		rel = decodeURIComponent(pathname);
	} catch {
		return false; // malformed escape: answer 404
	}
	if (rel === "/" || !path.extname(rel)) rel = "/index.html"; // SPA fallback
	const file = path.resolve(WEB_ROOT, "." + rel);
	if (!file.startsWith(WEB_ROOT + path.sep)) return false;
	let st: fs.Stats;
	try {
		st = fs.statSync(file);
		if (!st.isFile()) return false;
	} catch {
		return false;
	}
	const ext = path.extname(file);
	const type = MIME[ext] ?? "application/octet-stream";
	const hashed = rel.startsWith("/assets/");
	const headers: Record<string, string> = {
		"Content-Type": type,
		"Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
	};
	if (rel === "/sw.js") headers["Service-Worker-Allowed"] = "/";
	let c = compressed.get(file);
	if (!c || c.mtime !== st.mtimeMs) {
		const raw = fs.readFileSync(file);
		const text = /^(text|application\/(json|manifest)|image\/svg)/.test(type);
		c = { raw, br: text ? zlib.brotliCompressSync(raw) : raw, mtime: st.mtimeMs };
		compressed.set(file, c);
	}
	const useBr = c.br !== c.raw && String(req.headers["accept-encoding"] ?? "").includes("br");
	if (useBr) headers["Content-Encoding"] = "br";
	headers["Vary"] = "Accept-Encoding";
	res.writeHead(200, headers);
	res.end(useBr ? c.br : c.raw);
	return true;
}

// ---------------------------------------------------------------- server

export function createServer(config: Config, version: string): http.Server {
	buildRoutes(config, version);

	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", "http://localhost");
		const rejected = checkOrigin(req, config);
		if (rejected) {
			res.writeHead(rejected.status, { "Content-Type": "text/plain; charset=utf-8" });
			res.end(rejected.reason);
			return;
		}
		securityHeaders(res, String(req.headers.host), previewOn() ? previewOrigin(req, config) : undefined);

		if (!url.pathname.startsWith("/api/")) {
			if (req.method !== "GET" && req.method !== "HEAD") {
				res.writeHead(405).end();
				return;
			}
			if (!serveStatic(req, res, url.pathname)) res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
			return;
		}

		const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
		if (!r) return send(res, 404, { error: "Not found." });
		try {
			if (req.method !== "GET") {
				// CSRF: browsers cannot send this header cross-site without a preflight we never allow.
				if (req.headers["x-pi-deck"] !== "1" || !sameOrigin(req)) throw new HttpError(403, "Cross-site request refused.");
			}
			let device: Device | undefined;
			if (r.auth) {
				device = authenticate(req);
				if (!device) throw new HttpError(401, "Not paired. Open pi-deck on the PC and add this device.");
			}
			let params: string[];
			try {
				params = (r.re.exec(url.pathname) ?? []).slice(1).map((p) => decodeURIComponent(p));
			} catch {
				throw new HttpError(400, "Malformed URL.");
			}
			const out = await r.h({ req, res, url, device, params });
			if (!res.headersSent) send(res, 200, out);
		} catch (e) {
			e = asHttp(e);
			const status = e instanceof HttpError ? e.status : 500;
			if (status === 500) console.error(`[http] ${req.method} ${url.pathname}:`, e);
			if (!res.headersSent) send(res, status, { error: e instanceof Error ? e.message : String(e) });
		}
	});

	attachWebSocket(server, config, version);
	server.headersTimeout = 30_000;
	server.requestTimeout = 300_000;
	return server;
}

function attachWebSocket(server: http.Server, config: Config, version: string): void {
	const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
	const termWss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });

	server.on("upgrade", (req, socket, head) => {
		const url = new URL(req.url ?? "/", "http://localhost");
		// The same checks for the event socket and for terminals: Host, Origin, a paired device.
		const term = /^\/ws\/term\/([a-f0-9]{16})$/.exec(url.pathname);
		const device = (url.pathname === "/ws" || term) && !checkOrigin(req, config) && sameOrigin(req) ? authenticate(req) : undefined;
		if (!device || (term && !terminal.exists(term[1]!))) {
			socket.write(`HTTP/1.1 ${device ? "404 Not Found" : "401 Unauthorized"}\r\nConnection: close\r\n\r\n`);
			socket.destroy();
			return;
		}
		if (term) return termWss.handleUpgrade(req, socket, head, (ws) => terminal.attach(term[1]!, ws));
		wss.handleUpgrade(req, socket, head, (ws) => connection(ws, device, version));
	});

	emptyOld();
	setInterval(() => emptyOld(), 24 * 3600_000).unref();

	// Heartbeat: drop clients that stopped answering (phone locked, network gone).
	const alive = new WeakMap<WebSocket, boolean>();
	setInterval(() => {
		for (const ws of wss.clients) {
			if (alive.get(ws) === false) {
				ws.terminate();
				continue;
			}
			alive.set(ws, false);
			ws.ping();
		}
	}, 25_000).unref();
	wss.on("connection", (ws) => {
		alive.set(ws, true);
		ws.on("pong", () => alive.set(ws, true));
	});
}

/** Opening or leaving a session counts as having seen it: "done" turns to idle on every device. */
function seen(keys: string[]): void {
	if (!keys.length) return;
	markSeen(keys);
	for (const k of keys) {
		const s = hub.liveSummary(k) ?? fileSummary(k);
		if (s) emit({ t: "session", summary: s });
	}
}

function connection(ws: WebSocket, device: Device, version: string): void {
	const keys = new Set<string>();
	let status = false;
	let viewing: string[] = [];
	const out = (e: ServerEvent) => {
		// Back-pressure: a client that cannot keep up gets dropped and resyncs on reconnect.
		if (ws.bufferedAmount > 8 * 1024 * 1024) return ws.terminate();
		ws.send(JSON.stringify(e));
	};

	const off = onEvent((e) => {
		const k = keyOf(e);
		if (k !== undefined && !keys.has(k)) return;
		if (e.t === "integrations" && !status) return;
		out(e);
	});

	out({ t: "hello", version, device: device.name });

	ws.on("message", (raw) => {
		let m: ClientEvent;
		try {
			m = JSON.parse(raw.toString());
		} catch {
			return;
		}
		if (m.t === "watch" && Array.isArray(m.keys)) {
			const next = new Set(m.keys.filter((k) => typeof k === "string").slice(0, 20));
			for (const k of keys) if (!next.has(k)) {
				hub.watch(k, -1);
				watchFile(k, -1);
			}
			for (const k of next) if (!keys.has(k)) {
				hub.watch(k, 1);
				watchFile(k, 1);
			}
			keys.clear();
			for (const k of next) keys.add(k);
		} else if (m.t === "status") {
			if (m.on !== status) watchStatus(m.on ? 1 : -1);
			status = !!m.on;
		} else if (m.t === "viewing") {
			const raw = Array.isArray(m.keys) ? m.keys : m.key ? [m.key] : [];
			const next = [...new Set(raw.filter((k): k is string => typeof k === "string" && k.length < 200))].slice(0, 8);
			const changed = [...viewing.filter((k) => !next.includes(k)), ...next.filter((k) => !viewing.includes(k))];
			setViewing(viewing, next);
			viewing = next;
			seen(changed);
		}
	});

	ws.on("close", () => {
		off();
		for (const k of keys) {
			hub.watch(k, -1);
			watchFile(k, -1);
		}
		if (status) watchStatus(-1);
		setViewing(viewing, []);
		seen(viewing);
	});
}
