import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./components/App.tsx";
import { loadMe, loadNotifications, loadSessions, loadSettings } from "./lib/actions.ts";
import { applyTheme } from "./lib/prefs.ts";
import { registerServiceWorker } from "./lib/push.ts";
import { initRouter, navigate } from "./lib/router.ts";
import { initDesktop } from "./lib/desktop.ts";
import { loadSeen } from "./lib/seen.ts";
import { connect } from "./lib/socket.ts";
import { unlockAudio } from "./lib/sound.ts";
import { setState, subscribe, getState } from "./lib/store.ts";

applyTheme();
setState({ seen: loadSeen() });
initRouter();
initDesktop();
void registerServiceWorker();
addEventListener("pointerdown", unlockAudio, { once: true });
addEventListener("keydown", unlockAudio, { once: true });

// Tapping a push notification focuses the app and opens its session.
navigator.serviceWorker?.addEventListener("message", (e) => {
	if (e.data?.type === "open" && typeof e.data.key === "string") navigate({ name: "session", key: e.data.key });
});

let started = false;
async function start(): Promise<void> {
	if (started) return;
	started = true;
	connect();
	await Promise.all([loadSessions(), loadSettings(), loadNotifications().then(() => setState({ unread: 0 }))]).catch(() => {});
}

async function boot(): Promise<void> {
	try {
		if (await loadMe()) await start();
	} catch {
		// The PC is unreachable (not a pairing problem): keep the splash and try again.
		setState({ conn: "closed" });
		setTimeout(() => void boot(), 3000);
	}
}

// Pairing on the first screen flips auth to "paired": start the live connection then.
subscribe(() => {
	if (getState().auth === "paired" && !started) void start();
});

void boot();

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
