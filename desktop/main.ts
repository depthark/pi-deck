// pi-deck desktop: the server and the app in one, for people who would rather install an app than
// Node. Electron's own Node runs the same server (dist/server/cli.js) in a utility process; the
// window shows the same web app. On top: a tray icon with the agents' state, native
// notifications (Allow / Deny, reply), a badge, a global shortcut and a quick-prompt window.
// If a pi-deck server already answers on the port (an npm install), the app uses that one.
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, Menu, nativeImage, nativeTheme, Notification, session, shell, Tray, utilityProcess, type UtilityProcess } from "electron";
import electronUpdater from "electron-updater";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dot, withDot } from "./icons.ts";

const { autoUpdater } = electronUpdater;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const HOME = path.resolve(process.env.PI_DECK_HOME || path.join(os.homedir(), ".pi-deck"));
const SETTINGS_FILE = path.join(HOME, "desktop.json");
const LOG = path.join(HOME, "pi-deck.log");

type Status = { working: number; waiting: number; failed: number; done?: number; sessions: { key: string; title: string; status: string }[] };
type Settings = { shortcut: string; openAtLogin: boolean };

// Cmd+Option+Space is Finder search and Ctrl+Option+Space switches input sources on a Mac.
const DEFAULTS: Settings = { shortcut: process.platform === "darwin" ? "Command+Shift+Space" : "Control+Alt+Space", openAtLogin: true };

let main: BrowserWindow | undefined;
let quick: BrowserWindow | undefined;
let tray: Tray | undefined;
let server: UtilityProcess | undefined;
let quitting = false;
let status: Status = { working: 0, waiting: 0, failed: 0, sessions: [] };
let update: { version: string; url: string } | undefined;
const notifications = new Set<Notification>(); // kept, or Electron drops their click handlers

// ---------------------------------------------------------------- settings

function readJson<T>(file: string): T | undefined {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8")) as T;
	} catch {
		return undefined;
	}
}

let settings: Settings = { ...DEFAULTS, ...readJson<Partial<Settings>>(SETTINGS_FILE) };
const firstRun = !fs.existsSync(SETTINGS_FILE);

function saveSettings(): void {
	fs.mkdirSync(HOME, { recursive: true });
	fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), { mode: 0o600 });
}

const port = () => Number(readJson<{ port?: number }>(path.join(HOME, "config.json"))?.port) || 4317;
const origin = () => `http://127.0.0.1:${port()}`;

// ---------------------------------------------------------------- server

/** Whether a pi-deck answers on the port (401 without a device is still pi-deck). */
async function serverUp(): Promise<boolean> {
	try {
		const r = await fetch(`${origin()}/api/me`, { signal: AbortSignal.timeout(1500) });
		return r.status === 200 || r.status === 401;
	} catch {
		return false;
	}
}

let restarts = 0;
function startServer(): void {
	const cli = path.join(ROOT, "dist", "server", "cli.js");
	const log = fs.createWriteStream(LOG, { flags: "a" });
	server = utilityProcess.fork(cli, [], { env: { ...process.env, PI_DECK_DESKTOP: "1" }, stdio: "pipe", serviceName: "pi-deck server" });
	server.stdout?.pipe(log);
	server.stderr?.pipe(log);
	server.on("exit", (code) => {
		server = undefined;
		if (quitting) return;
		log.write(`[desktop] server exited (${code}); restarting\n`);
		// Back off when it keeps failing (a broken config): 1 s, 2 s, … up to 30 s.
		setTimeout(startServer, Math.min(30_000, 1000 * 2 ** restarts++));
	});
}

async function ensureServer(): Promise<void> {
	if (await serverUp()) return; // an npm-installed pi-deck already runs: use it
	startServer();
	for (let i = 0; i < 150; i++) {
		if (await serverUp()) {
			restarts = 0;
			return;
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error(`pi-deck did not start. Its log is ${LOG}.`);
}

/** The first time, pair this app like a browser: a one-time code from the server's CLI route. */
async function startUrl(): Promise<string> {
	// Cookies belong to the host, not the port: one left by another pi-deck on 127.0.0.1, or by a
	// device removed in Settings, is no pairing. Ask the server whether it still knows this one.
	const [cookie] = await session.defaultSession.cookies.get({ url: origin(), name: "pi_deck" });
	if (cookie) {
		const r = await fetch(`${origin()}/api/me`, { headers: { Cookie: `pi_deck=${cookie.value}` }, signal: AbortSignal.timeout(3000) }).catch(() => undefined);
		if (r?.ok) return origin();
	}
	const token = fs.readFileSync(path.join(HOME, "cli-token"), "utf8").trim();
	const r = await fetch(`${origin()}/api/devices/code`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "X-Pi-Deck": "1", "Content-Type": "application/json", Origin: origin() }, body: "{}" });
	const { code } = (await r.json()) as { code: string };
	return `${origin()}/#pair=${code}`;
}

// ---------------------------------------------------------------- windows

const preload = path.join(HERE, "preload.cjs");
const iconPath = path.join(ROOT, "dist", "web", "icons", "icon-512.png");

/** Links to other sites open in the browser; pi-deck's own pages (an image) in a new window. */
function guard(win: BrowserWindow): void {
	win.webContents.setWindowOpenHandler(({ url }) => {
		if (url.startsWith(`${origin()}/`)) return { action: "allow" };
		if (/^https?:\/\//.test(url)) void shell.openExternal(url);
		return { action: "deny" };
	});
	win.webContents.on("will-navigate", (e, url) => {
		if (url.startsWith(`${origin()}/`)) return;
		e.preventDefault();
		if (/^https?:\/\//.test(url)) void shell.openExternal(url);
	});
}

/** Settings → Desktop, where the shortcut is recorded. */
async function showSettings(): Promise<void> {
	await showMain();
	main?.webContents.send("open-settings");
}

async function showMain(sessionKey?: string): Promise<void> {
	if (!main) {
		main = new BrowserWindow({
			width: 1280,
			height: 840,
			minWidth: 380,
			minHeight: 500,
			show: false,
			title: "pi-deck",
			icon: iconPath,
			backgroundColor: nativeTheme.shouldUseDarkColors ? "#101114" : "#f6f6f8",
			autoHideMenuBar: true,
			webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
		});
		guard(main);
		main.on("close", (e) => {
			// Closing hides: agents, notifications and phone access keep running. Quit is in the tray.
			if (quitting) return;
			e.preventDefault();
			main?.hide();
		});
		main.on("closed", () => (main = undefined));
		main.once("ready-to-show", () => main?.show());
		await main.loadURL(await startUrl());
	}
	if (main.isMinimized()) main.restore();
	main.show();
	main.focus();
	if (sessionKey) main.webContents.send("open-session", sessionKey);
}

function toggleQuick(): void {
	if (quick?.isVisible()) return quick.hide();
	if (!quick) {
		quick = new BrowserWindow({
			width: 680,
			height: 480,
			frame: false,
			resizable: true,
			alwaysOnTop: true,
			skipTaskbar: true,
			show: false,
			backgroundColor: nativeTheme.shouldUseDarkColors ? "#17181c" : "#ffffff",
			webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
		});
		guard(quick);
		quick.on("blur", () => quick?.hide());
		quick.on("closed", () => (quick = undefined));
		void quick.loadURL(`${origin()}/quick`);
	}
	quick.center();
	quick.show();
	quick.focus();
	quick.webContents.send("quick-shown");
}

// ---------------------------------------------------------------- tray, badge, shortcut

function color(): string | undefined {
	if (status.waiting) return "#e0a040";
	if (status.failed) return "#ff6b70";
	if (status.working) return "#8d76ff";
	return undefined;
}

function refreshTray(): void {
	if (!tray) return;
	const base = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 });
	const c = color();
	tray.setImage(c ? withDot(base, c) : base);
	const parts = [status.working && `${status.working} working`, status.waiting && `${status.waiting} need you`, status.failed && `${status.failed} failed`, status.done && `${status.done} done`].filter(Boolean);
	tray.setToolTip(parts.length ? `pi-deck: ${parts.join(", ")}` : "pi-deck");
	const active = status.sessions.filter((s) => s.status !== "idle").slice(0, 8);
	tray.setContextMenu(
		Menu.buildFromTemplate([
			{ label: "Open pi-deck", click: () => void showMain() },
			{ label: "Quick prompt", accelerator: settings.shortcut || undefined, click: toggleQuick },
			{ label: "Change shortcut…", click: () => void showSettings() },
			{ type: "separator" },
			...(active.length
				? active.map((s) => ({ label: `${s.status === "waiting" ? "● " : s.status === "error" ? "✕ " : s.status === "done" ? "✓ " : "… "}${s.title.slice(0, 48)}`, click: () => void showMain(s.key) }))
				: [{ label: "No agent is working", enabled: false }]),
			{ type: "separator" },
			{ label: "Start at login", type: "checkbox", checked: settings.openAtLogin, click: (i) => setOpenAtLogin(i.checked) },
			...(update ? [{ label: `Update to ${update.version}…`, click: () => void shell.openExternal(update!.url) }] : [{ label: "Check for updates", click: () => void checkUpdates(true) }]),
			{ type: "separator" },
			{ label: "Quit pi-deck", click: () => app.quit() },
		]),
	);
	// Badge: what needs you. Windows shows it as a dot on the taskbar button.
	const need = status.waiting + status.failed;
	if (process.platform === "win32") main?.setOverlayIcon(need ? dot(status.waiting ? "#e0a040" : "#ff6b70") : null, need ? `${need} need you` : "");
	else app.setBadgeCount(need);
}

function registerShortcut(): string | undefined {
	globalShortcut.unregisterAll();
	if (!settings.shortcut) return undefined;
	try {
		if (globalShortcut.register(settings.shortcut, toggleQuick)) return undefined;
	} catch {
		/* invalid accelerator */
	}
	return `${settings.shortcut} is taken by another app or not a valid shortcut.`;
}

function setOpenAtLogin(on: boolean): void {
	settings.openAtLogin = on;
	saveSettings();
	// Started at login, the app opens to the tray only. A development run (electron dist/…) would
	// register the bare Electron binary, so only the installed app does.
	if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
	refreshTray();
}

// ---------------------------------------------------------------- updates

async function checkUpdates(manual = false): Promise<string> {
	if (!app.isPackaged) return "Updates come with the installed app.";
	try {
		// macOS installs updates only for signed apps; there the tray links to the download.
		autoUpdater.autoDownload = process.platform !== "darwin";
		const r = await autoUpdater.checkForUpdates();
		const v = r?.updateInfo.version;
		if (v && v !== app.getVersion()) {
			update = { version: v, url: `https://github.com/depthark/pi-deck/releases/tag/v${v}` };
			refreshTray();
			return process.platform === "darwin" ? `Version ${v} is available: download it from GitHub.` : `Version ${v} is downloading; it installs when pi-deck quits.`;
		}
		return "pi-deck is up to date.";
	} catch (e) {
		if (manual) dialog.showErrorBox("Update check failed", (e as Error).message);
		return `Update check failed: ${(e as Error).message}`;
	}
}

// ---------------------------------------------------------------- bridge to the web app

/** Only pi-deck's own pages talk to the app; the navigation guard keeps others out, this too. */
const trusted = (e: IpcMainEvent | IpcMainInvokeEvent) => (e.senderFrame?.url ?? "").startsWith(`${origin()}/`);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

ipcMain.on("status", (e, s: Status) => {
	if (!trusted(e)) return;
	status = s;
	refreshTray();
});

ipcMain.on("notify", (e, n: { id: string; kind: string; title: string; body: string; sessionKey?: string; approvalId?: string }) => {
	if (!trusted(e) || !Notification.isSupported()) return;
	const approval = !!n.approvalId;
	const note = new Notification({
		title: text(n.title, 120),
		body: text(n.body, 400),
		icon: iconPath,
		silent: false,
		urgency: n.kind === "waiting" || n.kind === "error" ? "critical" : "normal",
		actions: approval ? [{ type: "button", text: "Allow" }, { type: "button", text: "Deny" }] : [],
		// Answer a finished or waiting agent right from the notification.
		hasReply: !approval && !!n.sessionKey && (n.kind === "done" || n.kind === "waiting"),
		replyPlaceholder: "Reply to the agent",
	});
	const sender = e.sender;
	const done = () => notifications.delete(note);
	note.on("click", () => {
		void showMain(n.sessionKey);
		done();
	});
	note.on("action", (details) => {
		if (n.approvalId) sender.send("approval", n.approvalId, details.actionIndex === 0);
		done();
	});
	note.on("reply", (details) => {
		if (n.sessionKey && details.reply.trim()) sender.send("reply", n.sessionKey, details.reply.trim());
		done();
	});
	note.on("close", done);
	notifications.add(note);
	note.show();
});

ipcMain.handle("settings", (e) => trusted(e) && ({ ...settings, version: app.getVersion(), platform: process.platform, update }));
ipcMain.handle("set-settings", (e, patch: Partial<Settings>) => {
	if (!trusted(e)) return { error: "Not allowed." };
	if (typeof patch.shortcut === "string") {
		const prev = settings.shortcut;
		settings.shortcut = patch.shortcut.trim().slice(0, 60);
		const error = registerShortcut();
		if (error) {
			settings.shortcut = prev;
			registerShortcut();
			return { error };
		}
		saveSettings();
	}
	if (typeof patch.openAtLogin === "boolean") setOpenAtLogin(patch.openAtLogin);
	refreshTray();
	return { ...settings };
});
ipcMain.handle("check-updates", (e) => (trusted(e) ? checkUpdates() : ""));
ipcMain.on("hide-quick", (e) => trusted(e) && quick?.hide());
ipcMain.on("open-main", (e, key?: string) => {
	if (!trusted(e)) return;
	quick?.hide();
	void showMain(typeof key === "string" ? key : undefined);
});

// ---------------------------------------------------------------- lifecycle

if (!app.requestSingleInstanceLock()) app.quit();
else {
	app.on("second-instance", () => void showMain());
	app.on("before-quit", (e) => {
		quitting = true;
		if (!server) return;
		// Let the server save its state and stop the agents, then quit; kill it after 3 s.
		e.preventDefault();
		const s = server;
		const force = setTimeout(() => s.kill(), 3000);
		s.once("exit", () => {
			clearTimeout(force);
			server = undefined;
			app.quit();
		});
		s.postMessage("stop");
	});
	app.on("will-quit", () => globalShortcut.unregisterAll());
	app.on("window-all-closed", () => {
		/* stays in the tray */
	});
	app.on("activate", () => void showMain());

	app.whenReady().then(async () => {
		app.setAppUserModelId("dev.pi-deck.desktop"); // Windows notifications need it
		try {
			await ensureServer();
		} catch (e) {
			dialog.showErrorBox("pi-deck", (e as Error).message);
			app.quit();
			return;
		}
		tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 }));
		tray.on("click", () => void showMain());
		if (firstRun) setOpenAtLogin(settings.openAtLogin);
		const taken = registerShortcut();
		refreshTray();
		if (!process.argv.includes("--hidden")) await showMain();
		if (taken) {
			const n = new Notification({ title: "pi-deck", body: `${taken} Click to pick another one.` });
			n.on("click", () => void showSettings());
			n.show();
		}
		void checkUpdates();
		setInterval(() => void checkUpdates(), 6 * 3600_000).unref();
	});
}
