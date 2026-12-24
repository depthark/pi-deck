// Remote access through Tailscale: `tailscale serve` publishes pi-deck over HTTPS inside the
// tailnet (needed for push on iPhone), and pi-deck learns the name and login to accept.
import { execFile } from "node:child_process";
import { type Config, saveConfig } from "./config.ts";
import { previewPort } from "./preview.ts";

const PREVIEW_HTTPS = 8443;

function run(cmd: string, args: string[], timeout = 30_000): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
			const out = `${stdout}${stderr}`.trim();
			if (err) reject(new Error(out || err.message));
			else resolve(out);
		});
	});
}

export async function enableRemote(config: Config): Promise<string> {
	let status: any;
	try {
		status = JSON.parse(await run("tailscale", ["status", "--json"]));
	} catch (e) {
		throw new Error(`Tailscale is not installed or not running: ${(e as Error).message}`);
	}
	const dns = String(status?.Self?.DNSName ?? "").replace(/\.$/, "").toLowerCase();
	if (!dns) throw new Error("Tailscale has no DNS name for this machine. Turn on MagicDNS in the Tailscale admin console.");
	const userId = status?.Self?.UserID;
	const login = String(status?.User?.[userId]?.LoginName ?? "").toLowerCase();

	// When Serve or HTTPS is off for the tailnet, tailscale prints an admin URL and waits.
	const out = await run("tailscale", ["serve", "--bg", "--https=443", `http://127.0.0.1:${config.port}`], 20_000).catch((e: Error) => e.message);
	if (/not enabled|visit:|https:\/\/login\.tailscale\.com/i.test(out)) {
		throw new Error(`Tailscale needs one setting first:
${out}
Open that link, allow Serve (and HTTPS certificates), then run "pi-deck remote enable" again.`);
	}

	await publishPreview(config, dns);
	if (!config.allowedHosts.includes(dns)) config.allowedHosts.push(dns);
	if (login && !config.remote.allowedLogins.includes(login)) config.remote.allowedLogins.push(login);
	saveConfig(config);
	return `https://${dns}/`;
}

/** The preview gets a port of its own, unless something else is already published there. */
async function publishPreview(config: Config, dns: string): Promise<void> {
	if (!config.preview) return;
	const target = `http://127.0.0.1:${previewPort(config)}`;
	const https = config.preview.httpsPort || PREVIEW_HTTPS;
	try {
		const serve = JSON.parse((await run("tailscale", ["serve", "status", "--json"])) || "{}");
		const used = serve?.Web?.[`${dns}:${https}`]?.Handlers?.["/"]?.Proxy;
		if ((used && used !== target) || (!used && serve?.TCP?.[https])) {
			console.error(`Port ${https} is already published for something else, so the preview stays on this computer. Set preview.httpsPort in config.json to a free port.`);
			config.preview.httpsPort = 0;
			return;
		}
		await run("tailscale", ["serve", "--bg", `--https=${https}`, target], 20_000);
		config.preview.httpsPort = https;
	} catch (e) {
		console.error(`The preview could not be published: ${(e as Error).message}`);
		config.preview.httpsPort = 0;
	}
}

export async function disableRemote(config: Config): Promise<void> {
	if (config.preview && config.preview.httpsPort) {
		await run("tailscale", ["serve", `--https=${config.preview.httpsPort}`, "off"]).catch(() => {});
		config.preview.httpsPort = 0;
	}
	await run("tailscale", ["serve", "--https=443", "off"]).catch(() => {});
	config.allowedHosts = [];
	saveConfig(config);
}
