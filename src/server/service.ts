// Start pi-deck at login: the Startup folder on Windows, a LaunchAgent on macOS, a systemd user
// unit on Linux. All run as the current user; nothing needs admin rights.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HOME } from "./config.ts";

const startupDir = () => path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup");

function command(): { node: string; script: string } {
	return { node: process.execPath, script: path.resolve(process.argv[1]!) };
}

export function installService(): string {
	const { node, script } = command();
	const log = path.join(HOME, "pi-deck.log");
	if (process.platform === "win32") {
		// A tiny VBScript in the Startup folder starts node without a console window at login.
		// (A logon Scheduled Task would need admin rights; the Startup folder does not.)
		const cmd = `cmd.exe /c ""${node}" "${script}" >> "${log}" 2>&1"`;
		const launcher = path.join(startupDir(), "pi-deck.vbs");
		fs.writeFileSync(launcher, `CreateObject("WScript.Shell").Run "${cmd.replace(/"/g, '""')}", 0, False
`);
		execFileSync("wscript.exe", [launcher]);
		return `Starts at login (${launcher}) and is running now. Log: ${log}`;
	}
	if (process.platform === "darwin") {
		const plist = path.join(os.homedir(), "Library", "LaunchAgents", "dev.pi-deck.plist");
		fs.mkdirSync(path.dirname(plist), { recursive: true });
		fs.writeFileSync(
			plist,
			`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>dev.pi-deck</string>
<key>ProgramArguments</key><array><string>${node}</string><string>${script}</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${log}</string><key>StandardErrorPath</key><string>${log}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${process.env.PATH}</string></dict>
</dict></plist>
`,
		);
		execFileSync("launchctl", ["unload", plist], { stdio: "ignore" });
		execFileSync("launchctl", ["load", "-w", plist]);
		return `LaunchAgent installed: ${plist}. Log: ${log}`;
	}
	const unit = path.join(os.homedir(), ".config", "systemd", "user", "pi-deck.service");
	fs.mkdirSync(path.dirname(unit), { recursive: true });
	fs.writeFileSync(
		unit,
		`[Unit]
Description=pi-deck
After=network-online.target

[Service]
ExecStart=${node} ${script}
Restart=on-failure
Environment=PATH=${process.env.PATH}

[Install]
WantedBy=default.target
`,
	);
	execFileSync("systemctl", ["--user", "daemon-reload"]);
	execFileSync("systemctl", ["--user", "enable", "--now", "pi-deck.service"]);
	return `systemd user unit installed: ${unit}. Logs: journalctl --user -u pi-deck`;
}

export function uninstallService(): string {
	if (process.platform === "win32") {
		fs.rmSync(path.join(startupDir(), "pi-deck.vbs"), { force: true });
		return "Removed from the Startup folder. pi-deck keeps running until you log out or stop it.";
	}
	if (process.platform === "darwin") {
		const plist = path.join(os.homedir(), "Library", "LaunchAgents", "dev.pi-deck.plist");
		execFileSync("launchctl", ["unload", plist], { stdio: "ignore" });
		fs.rmSync(plist, { force: true });
		return "LaunchAgent removed.";
	}
	execFileSync("systemctl", ["--user", "disable", "--now", "pi-deck.service"], { stdio: "ignore" });
	fs.rmSync(path.join(os.homedir(), ".config", "systemd", "user", "pi-deck.service"), { force: true });
	return "systemd user unit removed.";
}
