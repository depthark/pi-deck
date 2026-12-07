// The desktop app (Electron) exposes `window.piDeckDesktop` through its preload. In a browser it is
// missing and none of this runs. The page tells the app what the agents are doing (tray, badge)
// and hands it notifications; the app sends back clicks, Allow / Deny and replies.
import type { DeckNotification } from "../../shared/protocol.ts";
import { answerApproval, sendPrompt } from "./actions.ts";
import { navigate } from "./router.ts";
import { getState, subscribe } from "./store.ts";

export interface DesktopSettings {
	shortcut: string;
	openAtLogin: boolean;
	version: string;
	platform: string;
	update?: { version: string; url: string };
}

interface Bridge {
	setStatus(s: { working: number; waiting: number; failed: number; done: number; sessions: { key: string; title: string; status: string }[] }): void;
	notify(n: DeckNotification): void;
	settings(): Promise<DesktopSettings>;
	setSettings(p: Partial<Pick<DesktopSettings, "shortcut" | "openAtLogin">>): Promise<DesktopSettings & { error?: string }>;
	checkUpdates(): Promise<string>;
	hideQuick(): void;
	openMain(key?: string): void;
	on(event: "open-session", cb: (key: string) => void): void;
	on(event: "approval", cb: (id: string, allow: boolean) => void): void;
	on(event: "reply", cb: (key: string, text: string) => void): void;
	on(event: "quick-shown" | "open-settings", cb: () => void): void;
}

export const desktop: Bridge | undefined = (window as unknown as { piDeckDesktop?: Bridge }).piDeckDesktop;

/** Wires the app to the desktop shell: status for the tray, actions from notifications. */
export function initDesktop(): void {
	// The quick-prompt window runs the same app; only the main window reports and listens.
	if (!desktop || getState().route.name === "quick") return;
	let last = "";
	let timer: number | undefined;
	// Throttled, not debounced: the store changes with every streamed token.
	subscribe(() => {
		if (timer) return;
		timer = window.setTimeout(() => {
			timer = undefined;
			const all = Object.values(getState().sessions);
			const s = {
				working: all.filter((x) => x.status === "thinking" || x.status === "tool").length,
				waiting: all.filter((x) => x.status === "waiting").length,
				failed: all.filter((x) => x.status === "error" && !x.archived).length,
				done: all.filter((x) => x.done).length,
				sessions: all
					.filter((x) => x.status !== "idle" || x.done)
					.sort((a, b) => b.modified - a.modified)
					.map((x) => ({ key: x.key, title: x.title, status: x.done ? "done" : x.status })),
			};
			const sig = JSON.stringify(s);
			if (sig !== last) desktop.setStatus(s);
			last = sig;
		}, 300);
	});
	desktop.on("open-session", (key) => navigate({ name: "session", key }));
	desktop.on("open-settings", () => navigate({ name: "settings" }));
	desktop.on("approval", (id, allow) => void answerApproval(id, allow));
	desktop.on("reply", (key, text) => void sendPrompt(key, text, []));
}

/** Notifications become native ones when the window is not in front. */
export function desktopNotify(n: DeckNotification): boolean {
	if (!desktop || document.hasFocus() || getState().route.name === "quick") return false;
	desktop.notify(n);
	return true;
}
