// Start pi-deck at login: a Scheduled Task on Windows, a LaunchAgent on macOS, a systemd user
// unit on Linux. All run as the current user; nothing needs admin rights.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HOME } from "./config.ts";

const NAME = "pi-deck";

function command(): { node: string; script: string } {
	return { node: process.execPath, script: path.resolve(process.argv[1]!) };
}

export function installService(): string {
	const { node, script } = command();
	const log = path.join(HOME, "pi-deck.log");
	if (process.platform === "win32") {
		// A tiny VBScript starts node without a console window and appends to the log. The task
		// runs only while the user is logged in, so no password is stored.
		const launcher = path.join(HOME, "start-hidden.vbs");
		const cmd = `cmd.exe /c ""${node}" "${script}" >> "${log}" 2>&1"`;
		fs.writeFileSync(launcher, `CreateObject("WScript.Shell").Run "${cmd.replace(/"/g, '""')}", 0, False\r\n`);
		const action = `wscript.exe "${launcher}"`;
		execFileSync("schtasks", ["/Create", "/F", "/TN", NAME, "/SC", "ONLOGON", "/RL", "LIMITED", "/TR", action], { stdio: "pipe" });
		execFileSync("schtasks", ["/Run", "/TN", NAME], { stdio: "pipe" });
		return `Scheduled Task "${NAME}" created and started. Log: ${log}`;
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
		execFileSync("schtasks", ["/Delete", "/F", "/TN", NAME], { stdio: "pipe" });
		fs.rmSync(path.join(HOME, "start-hidden.vbs"), { force: true });
		return "Scheduled Task removed.";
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
