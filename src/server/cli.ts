#!/usr/bin/env node
// pi-deck command line: starts the server, or talks to a running one (notify, pair).
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ensureCliToken, newPairCode } from "./auth.ts";
import { flushState, HOME, loadConfig, paths } from "./config.ts";
import { disableRemote, enableRemote } from "./remote.ts";
import { installService, uninstallService } from "./service.ts";
// The server modules load the pi SDK (seconds), so they are imported only by the commands that
// need them; `git-credential` runs on every push and must start fast.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const VERSION: string = (() => {
	try {
		return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
	} catch {
		return "0.0.0";
	}
})();
const TOKEN_FILE = path.join(HOME, "cli-token");

const HELP = `pi-deck ${VERSION}: a web control deck for the pi coding agent

Usage:
  pi-deck                      Start the server (http://127.0.0.1:4317)
  pi-deck --open               Start and open the browser
  pi-deck pair                 Print a one-time code to add a browser or phone
  pi-deck notify <text>        Send a notification [--title T] [--kind done|waiting|error|info]
  pi-deck remote enable        Publish over HTTPS in your tailnet (tailscale serve)
  pi-deck remote disable       Stop publishing
  pi-deck service install      Start pi-deck at login
  pi-deck service uninstall    Remove the login item
  pi-deck doctor               Check the setup
  pi-deck git-credential get   git credential helper for the connected GitLab and GitHub (set up by pi-deck)
  pi-deck --version

Config: ${paths.config}`;

function flag(args: string[], name: string): string | undefined {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
}

async function callRunning(pathname: string, body: unknown): Promise<any> {
	const config = loadConfig();
	let token: string;
	try {
		token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
	} catch {
		throw new Error("pi-deck has not been started yet on this machine.");
	}
	const res = await fetch(`http://127.0.0.1:${config.port}${pathname}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Pi-Deck": "1" },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(10_000),
	}).catch(() => {
		throw new Error(`pi-deck is not running on port ${config.port}. Start it with: pi-deck`);
	});
	const j: any = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
	return j;
}

function openBrowser(url: string): void {
	const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
	execFile(cmd as string, args as string[], { windowsHide: true }, () => {});
}

async function serve(args: string[]): Promise<void> {
	const config = loadConfig();
	const [{ disposeAll, initHub }, { createServer }, { initIntegrations }, { initNotifications }, { piVersion }, { initWatcher }, { killAll: killTerminals }, { startPreview }] = await Promise.all([
		import("./hub.ts"),
		import("./http.ts"),
		import("./integrations.ts"),
		import("./notify.ts"),
		import("./pi.ts"),
		import("./watcher.ts"),
		import("./terminal.ts"),
		import("./preview.ts"),
	]);
	initNotifications();
	ensureCliToken(
		() => {
			try {
				return fs.readFileSync(TOKEN_FILE, "utf8").trim();
			} catch {
				return undefined;
			}
		},
		(t) => fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 }),
	);
	initHub(config);
	initWatcher(config);
	initIntegrations(config);

	const server = createServer(config, VERSION);
	server.on("error", (e: NodeJS.ErrnoException) => {
		console.error(e.code === "EADDRINUSE" ? `Port ${config.port} is in use. Is pi-deck already running? Change "port" in ${paths.config}.` : e.message);
		process.exit(1);
	});
	server.listen(config.port, config.host, () => {
		const { code } = newPairCode();
		const url = `http://127.0.0.1:${config.port}/`;
		console.log(`pi-deck ${VERSION} (pi ${piVersion()}) on ${url}`);
		console.log(`Pairing code for a new browser (10 min): ${code}   or open ${url}#pair=${code}`);
		if (args.includes("--open")) openBrowser(`${url}#pair=${code}`);
	});

	const preview = startPreview(config);

	const stop = () => {
		console.log("Stopping pi-deck…");
		flushState();
		disposeAll();
		killTerminals();
		server.close();
		preview?.close();
		setTimeout(() => process.exit(0), 1500).unref();
	};
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	// In the desktop app the server is a utility process; Windows has no SIGTERM, so the app asks.
	(process as unknown as { parentPort?: { on(e: "message", f: (m: { data: unknown }) => void): void } }).parentPort?.on("message", (m) => m.data === "stop" && stop());
	process.on("unhandledRejection", (e) => console.error("[unhandled]", e));
}

async function doctor(): Promise<void> {
	const lines: string[] = [];
	const ok = (s: string) => lines.push(`  ok    ${s}`);
	const bad = (s: string) => lines.push(`  FAIL  ${s}`);
	const [major, minor] = process.versions.node.split(".").map(Number);
	(major! > 22 || (major === 22 && minor! >= 19) ? ok : bad)(`Node.js ${process.versions.node} (needs 22.19+, like pi)`);
	try {
		const c = loadConfig();
		ok(`config ${paths.config}`);
		ok(`pi SDK ${(await import("./pi.ts")).piVersion()}`);
		const res = await fetch(`http://127.0.0.1:${c.port}/api/me`, { signal: AbortSignal.timeout(2000) }).catch(() => null);
		(res ? ok : bad)(res ? `server answers on port ${c.port}` : `server is not running on port ${c.port}`);
		if (c.allowedHosts.length) ok(`remote names: ${c.allowedHosts.join(", ")}`);
		else lines.push("  info  remote access is off (pi-deck remote enable)");
		for (const w of c.watch) (fs.existsSync(w.dir) ? ok : bad)(`watch "${w.label}": ${w.dir}`);
	} catch (e) {
		bad((e as Error).message);
	}
	console.log(`pi-deck ${VERSION} doctor\n${lines.join("\n")}`);
}

/** git credential helper protocol: key=value lines on stdin, answer on stdout. Only "get" is
 *  answered; tokens are kept and refreshed by the server, so "store" and "erase" do nothing. */
async function gitCredential(op: string | undefined): Promise<void> {
	// Read stdin to the end for every operation: exiting while git still writes breaks its pipe,
	// and git then reports a successful push as failed.
	let input = "";
	for await (const chunk of process.stdin) input += chunk;
	if (op !== "get") return;
	const fields = Object.fromEntries(
		input
			.split(/\r?\n/)
			.map((l) => l.split("="))
			.filter((kv) => kv.length >= 2)
			.map(([k, ...v]) => [k!.trim(), v.join("=")]),
	);
	try {
		const cred = await callRunning("/api/git/credential", { protocol: fields.protocol ?? "", host: fields.host ?? "" });
		if (cred.username && cred.password) process.stdout.write(`username=${cred.username}\npassword=${cred.password}\n`);
	} catch (e) {
		// No answer lets git try the next helper; the message says why pushing may fail.
		process.stderr.write(`pi-deck: ${(e as Error).message}\n`);
	}
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const cmd = args[0];
	if (args.includes("--version") || args.includes("-v")) return void console.log(VERSION);
	if (args.includes("--help") || args.includes("-h") || cmd === "help") return void console.log(HELP);

	switch (cmd) {
		case undefined:
		case "start":
		case "--open":
		case "--dev":
			return serve(args);
		case "notify": {
			const body = args.slice(1).filter((a, i, all) => !a.startsWith("--") && !(all[i - 1] ?? "").startsWith("--")).join(" ");
			await callRunning("/api/notify", { body, title: flag(args, "--title") ?? "pi-deck", kind: flag(args, "--kind") ?? "info" });
			return void console.log("Sent.");
		}
		case "pair": {
			const { code } = await callRunning("/api/devices/code", {});
			const c = loadConfig();
			console.log(`Code (10 min): ${code}`);
			console.log(`On this PC:  http://127.0.0.1:${c.port}/#pair=${code}`);
			for (const h of c.allowedHosts) console.log(`On a phone:  https://${h}/#pair=${code}`);
			return;
		}
		case "remote": {
			const c = loadConfig();
			if (args[1] === "enable") {
				const url = await enableRemote(c);
				return void console.log(`pi-deck is published in your tailnet at ${url}\nRestart pi-deck, then run "pi-deck pair" to add your phone.`);
			}
			if (args[1] === "disable") {
				await disableRemote(c);
				return void console.log("Remote access is off. Restart pi-deck.");
			}
			break;
		}
		case "service":
			if (args[1] === "install") return void console.log(installService());
			if (args[1] === "uninstall") return void console.log(uninstallService());
			break;
		case "doctor":
			return doctor();
		case "git-credential":
			return gitCredential(args[1]);
	}
	console.log(HELP);
	process.exitCode = 1;
}

main().catch((e) => {
	console.error(e instanceof Error ? e.message : e);
	process.exit(1);
});
