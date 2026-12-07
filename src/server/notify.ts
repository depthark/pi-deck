// Notifications: kept in a short history file, sent to open apps (which play a sound)
// and as Web Push to every subscribed device (works on iPhone for a PWA on the home screen).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import webpush from "web-push";
import type { DeckNotification, NotificationKind } from "../shared/protocol.ts";
import { emit } from "./bus.ts";
import { HOME, loadState, saveState, type Config, settings } from "./config.ts";

const HISTORY = path.join(HOME, "notifications.jsonl");
const KEEP = 300;
let history: DeckNotification[] = [];

export function initNotifications(): void {
	try {
		history = fs.readFileSync(HISTORY, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as DeckNotification).slice(-KEEP);
	} catch {
		history = [];
	}
	const st = loadState();
	if (!st.vapid) {
		st.vapid = webpush.generateVAPIDKeys();
		saveState(true);
	}
	// The subject only identifies the sender to push services. It must be a real https URL or
	// mailto address: Apple answers 403 BadJwtToken to made-up domains (it used to be
	// mailto:…@localhost.invalid, and every push to an iPhone failed).
	webpush.setVapidDetails("https://github.com/depthark/pi-deck", st.vapid.publicKey, st.vapid.privateKey);
}

export const vapidPublicKey = () => loadState().vapid?.publicKey ?? "";

export function recent(limit = 100): DeckNotification[] {
	return history.slice(-limit).reverse();
}

function persist(): void {
	if (history.length > KEEP * 1.5) history = history.slice(-KEEP);
	try {
		fs.writeFileSync(HISTORY, history.map((n) => JSON.stringify(n)).join("\n") + "\n", { mode: 0o600 });
	} catch (e) {
		console.error("[notify] could not save history:", (e as Error).message);
	}
}

// Sessions open in a visible window somewhere. Their events need no notification: the person
// already sees them in the conversation.
const viewers = new Map<string, number>();

/** One client's sessions on screen changed from `from` to `to` (a chat, or the board's panels). */
export function setViewing(from: string[], to: string[]): void {
	for (const k of from) {
		if (to.includes(k)) continue;
		const n = (viewers.get(k) ?? 1) - 1;
		if (n > 0) viewers.set(k, n);
		else viewers.delete(k);
	}
	for (const k of to) if (!from.includes(k)) viewers.set(k, (viewers.get(k) ?? 0) + 1);
}

export const isViewed = (key: string) => viewers.has(key);

export async function notify(config: Config, kind: NotificationKind, title: string, body: string, sessionKey?: string, approvalId?: string): Promise<DeckNotification | null> {
	if (!settings(config).notify[kind]) return null;
	if (sessionKey && viewers.has(sessionKey)) return null;
	const n: DeckNotification = {
		id: crypto.randomBytes(6).toString("hex"),
		kind,
		title: title.slice(0, 120),
		body: body.replace(/\s+/g, " ").trim().slice(0, 400),
		sessionKey,
		approvalId,
		ts: Date.now(),
	};
	history.push(n);
	persist();
	emit({ t: "notification", notification: n });
	await sendPush(n);
	return n;
}

async function sendPush(n: DeckNotification): Promise<void> {
	const st = loadState();
	if (!st.push.length) return;
	const payload = JSON.stringify({ id: n.id, kind: n.kind, title: n.title, body: n.body, sessionKey: n.sessionKey });
	const gone: string[] = [];
	await Promise.all(
		st.push.map(async (s) => {
			try {
				await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 3600, urgency: n.kind === "info" ? "normal" : "high" });
			} catch (e: any) {
				// 404/410: the browser dropped the subscription; anything else is transient.
				if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
				else console.error(`[push] ${new URL(s.endpoint).host}: ${e?.statusCode ?? ""} ${e?.message ?? e} ${String(e?.body ?? "").slice(0, 200)}`);
			}
		}),
	);
	if (gone.length) {
		st.push = st.push.filter((s) => !gone.includes(s.endpoint));
		saveState();
	}
}

const PUSH_HOSTS = /(^|\.)(push\.apple\.com|googleapis\.com|mozilla\.com|mozaws\.net|notify\.windows\.com)$/;

export function addSubscription(deviceId: string, sub: any): string | null {
	if (!sub || typeof sub.endpoint !== "string" || typeof sub.keys?.p256dh !== "string" || typeof sub.keys?.auth !== "string") return "Invalid subscription.";
	let host: string;
	try {
		const u = new URL(sub.endpoint);
		if (u.protocol !== "https:") return "Push endpoint must be https.";
		host = u.hostname;
	} catch {
		return "Invalid push endpoint.";
	}
	// Only real browser push services: the server must never be made to POST to arbitrary URLs.
	if (!PUSH_HOSTS.test(host)) return `Unknown push service ${host}.`;
	const st = loadState();
	st.push = st.push.filter((p) => p.endpoint !== sub.endpoint);
	st.push.push({ deviceId, endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, created: Date.now() });
	saveState(true);
	return null;
}

export function removeSubscription(endpoint: string): void {
	const st = loadState();
	st.push = st.push.filter((p) => p.endpoint !== endpoint);
	saveState(true);
}

export const pushCount = (deviceId: string) => loadState().push.filter((p) => p.deviceId === deviceId).length;
