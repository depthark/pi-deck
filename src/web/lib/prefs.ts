// Per-device preferences (theme, sounds, mascot lines, dictation language). They live in this
// browser only; account-wide settings (notifications, approvals, persona) live on the server.
import { useSyncExternalStore } from "react";

export interface Prefs {
	theme: "system" | "light" | "dark";
	sound: boolean;
	volume: number;
	quips: boolean;
	dictationLang: string;
	showThinking: boolean;
}

const KEY = "pi-deck:prefs";
const DEFAULTS: Prefs = { theme: "system", sound: true, volume: 0.8, quips: true, dictationLang: navigator.language || "en-US", showThinking: false };

let current: Prefs = (() => {
	try {
		return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
	} catch {
		return DEFAULTS;
	}
})();
const listeners = new Set<() => void>();

export const prefs = () => current;

export function setPrefs(p: Partial<Prefs>): void {
	current = { ...current, ...p };
	try {
		localStorage.setItem(KEY, JSON.stringify(current));
	} catch {
		/* private mode: keep in memory */
	}
	applyTheme();
	for (const l of listeners) l();
}

export function usePrefs(): Prefs {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		() => current,
	);
}

export function applyTheme(): void {
	const root = document.documentElement;
	if (current.theme === "system") root.removeAttribute("data-theme");
	else root.setAttribute("data-theme", current.theme);
}
