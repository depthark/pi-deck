// What the web app may ask of the desktop app. Nothing else of Electron or Node reaches the page.
// CommonJS because sandboxed preloads cannot be ES modules.
import electron = require("electron");

const { contextBridge, ipcRenderer } = electron;

contextBridge.exposeInMainWorld("piDeckDesktop", {
	setStatus: (s: unknown) => ipcRenderer.send("status", s),
	notify: (n: unknown) => ipcRenderer.send("notify", n),
	settings: () => ipcRenderer.invoke("settings"),
	setSettings: (p: unknown) => ipcRenderer.invoke("set-settings", p),
	checkUpdates: () => ipcRenderer.invoke("check-updates"),
	hideQuick: () => ipcRenderer.send("hide-quick"),
	openMain: (key?: string) => ipcRenderer.send("open-main", key),
	on: (event: "open-session" | "open-settings" | "approval" | "reply" | "quick-shown", cb: (...args: unknown[]) => void) => {
		const allowed = ["open-session", "open-settings", "approval", "reply", "quick-shown"];
		if (!allowed.includes(event)) return;
		ipcRenderer.on(event, (_e, ...args) => cb(...args));
	},
});
