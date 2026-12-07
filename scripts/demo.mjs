// A separate pi-deck with made-up sessions, for screenshots and UI work: nothing from your own
// pi setup is read or shown. Run `npm run build` first, then `npm run demo`; it prints a link
// that pairs the browser. Everything lives in a temp folder that is rebuilt on every run.
//
//   PI_DECK_DEMO_PORT=4399 (default)
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PI_DECK_DEMO_PORT || 4399);
const BASE = path.join(os.tmpdir(), "pi-deck-demo");
const HOME = path.join(BASE, "home");
const AGENT = path.join(BASE, "agent");
const WORKSPACE = path.join(BASE, "workspace");
const APP = path.join(WORKSPACE, "acme-web");

fs.rmSync(BASE, { recursive: true, force: true });
for (const d of [HOME, AGENT, APP]) fs.mkdirSync(d, { recursive: true });

// ---------------------------------------------------------------- a small repository with changes

const git = (...a) => execFileSync("git", ["-c", "core.autocrlf=false", ...a], { cwd: APP, env: { ...process.env, GIT_AUTHOR_NAME: "Demo", GIT_AUTHOR_EMAIL: "demo@example.com", GIT_COMMITTER_NAME: "Demo", GIT_COMMITTER_EMAIL: "demo@example.com" } });
const write = (rel, text) => {
	fs.mkdirSync(path.dirname(path.join(APP, rel)), { recursive: true });
	fs.writeFileSync(path.join(APP, rel), text);
};
const SETTINGS_BEFORE = `import { Section, Toggle } from "../ui";

export function Settings({ prefs, update }) {
  return (
    <Section title="Appearance">
      <Toggle label="Compact list" checked={prefs.compact} onChange={(v) => update({ compact: v })} />
    </Section>
  );
}
`;
const SETTINGS_AFTER = `import { Section, Toggle } from "../ui";
import { applyTheme } from "../theme";

export function Settings({ prefs, update }) {
  return (
    <Section title="Appearance">
      <Toggle label="Compact list" checked={prefs.compact} onChange={(v) => update({ compact: v })} />
      <Toggle
        label="Dark mode"
        checked={prefs.theme === "dark"}
        onChange={(v) => {
          update({ theme: v ? "dark" : "light" });
          applyTheme(v ? "dark" : "light");
        }}
      />
    </Section>
  );
}
`;
const THEME = `const KEY = "acme:theme";

/** The saved theme, or the system's when nothing was chosen. */
export function savedTheme() {
  return localStorage.getItem(KEY) ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

export function applyTheme(theme) {
  localStorage.setItem(KEY, theme);
  document.documentElement.dataset.theme = theme;
}
`;
git("init", "-q", "--initial-branch=main");
write("README.md", "# acme-web\n\nThe Acme storefront.\n");
write("src/settings/Settings.tsx", SETTINGS_BEFORE);
write("package.json", `{ "name": "acme-web", "private": true, "scripts": { "test": "vitest run" } }\n`);
git("add", "-A");
git("commit", "-qm", "Storefront skeleton");
write("src/settings/Settings.tsx", SETTINGS_AFTER);
write("src/theme.ts", THEME);

// ---------------------------------------------------------------- sessions

const now = Date.now();
const iso = (t) => new Date(t).toISOString();
const id = () => crypto.randomBytes(4).toString("hex");
const MODEL = "gpt-oss-120b";

/** Writes a pi session file; `steps` are messages, each with `at` (minutes before now). */
function session({ title, minutesAgo, cwd = APP, steps }) {
	const sid = crypto.randomUUID();
	const dir = path.join(AGENT, "sessions", `--demo-${path.basename(cwd)}--`);
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, `${iso(now - minutesAgo * 60_000).replace(/[:.]/g, "-")}_${sid}.jsonl`);
	const lines = [{ type: "session", version: 3, id: sid, timestamp: iso(now - minutesAgo * 60_000), cwd }];
	let parent = null;
	const push = (e) => {
		const entry = { id: id(), parentId: parent, ...e };
		parent = entry.id;
		lines.push(entry);
	};
	push({ type: "model_change", timestamp: iso(now - minutesAgo * 60_000), provider: "local", modelId: MODEL });
	if (title) push({ type: "session_info", timestamp: iso(now - minutesAgo * 60_000), name: title });
	for (const s of steps) {
		const t = now - s.at * 60_000;
		push({ type: "message", timestamp: iso(t), message: { ...s.m, timestamp: t } });
	}
	fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
	fs.utimesSync(file, new Date(now - steps.at(-1).at * 60_000), new Date(now - steps.at(-1).at * 60_000));
	return { file, sid };
}

const user = (at, text) => ({ at, m: { role: "user", content: [{ type: "text", text }] } });
const say = (at, text, output = 180) => ({ at, m: { role: "assistant", content: [{ type: "text", text }], provider: "local", model: MODEL, stopReason: "stop", usage: { input: 9000, output, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } } });
const calls = (at, text, list) => ({
	at,
	m: { role: "assistant", content: [...(text ? [{ type: "text", text }] : []), ...list.map(([cid, name, args]) => ({ type: "toolCall", id: cid, name, arguments: args }))], provider: "local", model: MODEL, stopReason: "toolUse", usage: { input: 9000, output: 60, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } },
});
const result = (at, cid, name, text, isError = false) => ({ at, m: { role: "toolResult", toolCallId: cid, toolName: name, content: [{ type: "text", text }], isError } });

const dark = session({
	title: "Dark mode toggle in settings",
	minutesAgo: 14,
	steps: [
		user(14, "Add a dark mode toggle to the settings page. It should remember the choice after a reload."),
		calls(13.8, "I'll look at how the settings page and preferences work first.", [
			["c1", "read", { path: "src/settings/Settings.tsx" }],
			["c2", "grep", { pattern: "prefers-color-scheme", path: "src" }],
		]),
		result(13.7, "c1", "read", SETTINGS_BEFORE),
		result(13.7, "c2", "grep", "No matches."),
		calls(13, "There is no theme handling yet. I'll add a small `theme.ts` and a toggle next to the existing one.", [
			["c3", "write", { path: "src/theme.ts", content: THEME }],
			["c4", "edit", { path: "src/settings/Settings.tsx", edits: [{ oldText: SETTINGS_BEFORE, newText: SETTINGS_AFTER }] }],
		]),
		result(12.8, "c3", "write", "Wrote 12 lines to src/theme.ts"),
		result(12.8, "c4", "edit", "Applied 1 edit to src/settings/Settings.tsx"),
		calls(12, "", [["c5", "bash", { command: "npm test -- settings" }]]),
		result(11.6, "c5", "bash", " RUN  v3.2.4 /acme-web\n\n ✓ src/settings/Settings.test.tsx (3 tests) 41ms\n ✓ src/theme.test.ts (2 tests) 6ms\n\n Test Files  2 passed (2)\n      Tests  5 passed (5)\n   Duration  812ms"),
		say(
			11,
			"Done. **Settings → Appearance** now has a *Dark mode* switch.\n\n- `src/theme.ts` saves the choice in `localStorage` and falls back to the system setting when nothing was chosen.\n- The switch applies the theme at once; a reload keeps it.\n\nAll 5 tests pass. To apply the saved theme before the first paint, call `applyTheme(savedTheme())` in `main.tsx`; want me to add that?",
			240,
		),
	],
});

const flaky = session({
	title: "Flaky checkout test",
	minutesAgo: 95,
	steps: [
		user(95, "The checkout test fails about one run in five on CI. Find out why."),
		calls(94, "Let me run it a few times to see the failure.", [["d1", "bash", { command: "for i in 1 2 3 4 5; do npx vitest run checkout --reporter=dot || break; done" }]]),
		result(92, "d1", "bash", "·····\n·····\n··×··\n\nFAIL src/checkout/total.test.ts > applies the discount before tax\nAssertionError: expected 107.99 to be 108 // Object.is equality\n\nTests  1 failed | 14 passed (15)", true),
		calls(91, "A rounding difference, so this depends on the order of the cart. Checking how totals are computed:", [["d2", "read", { path: "src/checkout/total.ts" }]]),
		result(91, "d2", "read", "export const total = (items, discount) =>\n  items.reduce((s, i) => s + i.price * i.qty * (1 - discount), 0) * 1.08;"),
		calls(90, "", [["d3", "edit", { path: "src/checkout/total.ts", edits: [{ oldText: "export const total = (items, discount) =>\n  items.reduce((s, i) => s + i.price * i.qty * (1 - discount), 0) * 1.08;", newText: "const cents = (n) => Math.round(n * 100);\n\n/** In whole cents, so the order of the items cannot change the result. */\nexport const total = (items, discount) =>\n  cents(items.reduce((s, i) => s + cents(i.price) * i.qty, 0) / 100 * (1 - discount) * 1.08) / 100;" }] }]]),
		result(90, "d3", "edit", "Applied 1 edit to src/checkout/total.ts"),
		calls(89, "", [["d4", "bash", { command: "for i in $(seq 20); do npx vitest run checkout --reporter=dot || exit 1; done && echo 20/20" }]]),
		result(86, "d4", "bash", "····················\n20/20"),
		say(85, "Found it: the total added floating-point prices in cart order, so `0.1 + 0.2`-style errors showed up only for some orders, and the test shuffles the cart. Totals are now computed in whole cents. **20 runs in a row pass.**", 160),
	],
});

const profile = session({
	title: "Speed up image uploads",
	minutesAgo: 3,
	steps: [
		user(3, "Uploads of large photos take 6 seconds. Profile the upload endpoint and make it faster."),
		calls(2.6, "I'll start the dev server and time an upload.", [["p1", "bash", { command: "npm run dev > dev.log 2>&1 &" }]]),
		result(2.5, "p1", "bash", ""),
		user(0.2, "Use the 20 MB test photo in fixtures/."),
	],
});

const notes = session({
	minutesAgo: 60 * 26,
	cwd: WORKSPACE,
	steps: [user(60 * 26, "Write release notes for 2.4 from the merged pull requests."), say(60 * 26 - 2, "## 2.4\n\n- Saved carts sync across devices.\n- Checkout totals are exact to the cent.\n- Faster product search (about 3× on large catalogs).", 120)],
});

// ---------------------------------------------------------------- pi-deck home

fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({ port: PORT, workspace: WORKSPACE, liveWindowHours: 72, integrations: { llamacpp: false, wattllama: false, gpu: false, stt: null } }, null, 2));
fs.writeFileSync(
	path.join(HOME, "state.json"),
	JSON.stringify({
		deckSessions: [dark.file, flaky.file, profile.file],
		recentCwds: [APP, WORKSPACE],
		sessionMeta: { [dark.sid]: { pinned: true, color: "blue" }, [flaky.sid]: { color: "orange" } },
		// The dark mode run finished unseen (Done on the board); the flaky test was looked at (Idle).
		seenSince: Date.now() - 2 * 3600_000,
		seen: { ["s" + crypto.createHash("sha1").update(path.resolve(flaky.file).toLowerCase()).digest("hex").slice(0, 16)]: Date.now() },
	}),
);
void notes;

const env = { ...process.env, PI_DECK_HOME: HOME, PI_CODING_AGENT_DIR: AGENT };
const cli = path.join(ROOT, "dist", "server", "cli.js");
if (!fs.existsSync(cli)) {
	console.error("Run `npm run build` first.");
	process.exit(1);
}
const server = spawn(process.execPath, [cli], { env, stdio: ["ignore", "pipe", "inherit"] });
server.stdout.on("data", () => {});
// Ready once it has written its command-line token.
for (let i = 0; i < 100 && !fs.existsSync(path.join(HOME, "cli-token")); i++) await new Promise((r) => setTimeout(r, 200));
await new Promise((r) => setTimeout(r, 500));
const pair = execFileSync(process.execPath, [cli, "pair"], { env }).toString();
const link = /http:\/\/127\.0\.0\.1:\d+\/#pair=\w+/.exec(pair)?.[0];
console.log(`pi-deck demo on http://127.0.0.1:${PORT} (data in ${BASE})`);
console.log(`Pair this browser: ${link}`);
console.log("Ctrl+C stops it.");
process.on("SIGINT", () => {
	server.kill();
	process.exit(0);
});
