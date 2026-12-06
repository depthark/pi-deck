// Service worker and Web Push. On iPhone, push exists only for the app added to the Home Screen.
import { api } from "./api.ts";
import { getState, setState } from "./store.ts";

export async function registerServiceWorker(): Promise<void> {
	if (!("serviceWorker" in navigator)) return;
	try {
		await navigator.serviceWorker.register("/sw.js", { scope: "/" });
	} catch (e) {
		console.warn("Service worker not registered:", e);
	}
}

export type PushSupport = "ok" | "ios-needs-install" | "unsupported" | "insecure";

export function pushSupport(): PushSupport {
	if (!isSecureContext) return "insecure";
	const ios = /iPhone|iPad/.test(navigator.userAgent);
	const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
	if (ios && !standalone) return "ios-needs-install";
	if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
	return "ok";
}

function keyBytes(b64: string): Uint8Array {
	const pad = "=".repeat((4 - (b64.length % 4)) % 4);
	const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
	return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function enablePush(): Promise<void> {
	const perm = await Notification.requestPermission();
	if (perm !== "granted") throw new Error("Notifications are blocked. Allow them in the browser or iOS Settings.");
	const reg = await navigator.serviceWorker.ready;
	const sub =
		(await reg.pushManager.getSubscription()) ??
		(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(getState().vapidKey ?? "") as BufferSource }));
	await api.post("/api/push", { subscription: sub.toJSON() });
	setState({ pushOn: true });
}

export async function disablePush(): Promise<void> {
	const reg = await navigator.serviceWorker.ready;
	const sub = await reg.pushManager.getSubscription();
	if (sub) {
		await api.del("/api/push", { endpoint: sub.endpoint });
		await sub.unsubscribe();
	}
	setState({ pushOn: false });
}
