// Optional integrations, each switched on only when it answers: a llama.cpp server or router,
// an NVIDIA GPU (nvidia-smi), WattLlama (power metering) and a speech-to-text endpoint.
// Plus user-defined actions from config.json.
import { execFile, spawn } from "node:child_process";
import type { IntegrationStatus } from "../shared/protocol.ts";
import { emit } from "./bus.ts";
import type { ActionConfig, Config } from "./config.ts";

let config: Config;
let latest: IntegrationStatus[] = [];
let timer: NodeJS.Timeout | undefined;
let statusWatchers = 0;

/** Power samples (W) for per-answer energy; kept 2 hours. */
const power: { t: number; w: number }[] = [];

export function initIntegrations(c: Config): void {
	config = c;
	void poll();
	// Power is sampled continuously (cheap, local) so every answer gets its Wh.
	setInterval(() => void samplePower(), 2000).unref();
}

export function watchStatus(delta: 1 | -1): void {
	statusWatchers = Math.max(0, statusWatchers + delta);
	if (statusWatchers && !timer) {
		timer = setInterval(() => void poll(), 5000);
		void poll();
	} else if (!statusWatchers && timer) {
		clearInterval(timer);
		timer = undefined;
	}
}

export const integrations = () => latest;

async function getJson(url: string, ms = 2500): Promise<any> {
	const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

async function poll(): Promise<void> {
	const out = await Promise.all([llama(), gpu(), watt(), endpoint("stt", "Speech to text"), endpoint("tts", "Voice")]);
	latest = out.filter((x): x is IntegrationStatus => !!x);
	emit({ t: "integrations", integrations: latest });
}

async function llama(): Promise<IntegrationStatus | null> {
	const c = config.integrations.llamacpp;
	if (!c) return null;
	try {
		const base = c.url.replace(/\/$/, "");
		await getJson(`${base}/health`);
		let models: { id: string; status: string }[] = [];
		try {
			const m = await getJson(`${base}/models`);
			models = (m.data ?? []).map((x: any) => ({ id: x.id, status: typeof x.status === "object" ? x.status.value : x.status ?? "loaded" }));
		} catch {
			/* single-model server: /models may be missing */
		}
		const router = models.some((m) => m.status && m.status !== "loaded");
		const loaded = models.filter((m) => m.status === "loaded").map((m) => m.id);
		return {
			id: "llamacpp",
			name: router ? "llama.cpp router" : "llama.cpp",
			ok: true,
			detail: loaded.length ? `${loaded.length} loaded: ${loaded.join(", ")}` : models.length ? "no model loaded" : "running",
			data: { url: base, router, models },
		};
	} catch (e) {
		return { id: "llamacpp", name: "llama.cpp", ok: false, detail: `not reachable at ${c.url}` };
	}
}

function nvidiaSmi(): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(
			"nvidia-smi",
			["--query-gpu=name,memory.used,memory.total,utilization.gpu,power.draw,temperature.gpu", "--format=csv,noheader,nounits"],
			{ timeout: 3000, windowsHide: true },
			(err, stdout) => (err ? reject(err) : resolve(stdout)),
		);
	});
}

let gpuMissing = false;
async function gpu(): Promise<IntegrationStatus | null> {
	if (!config.integrations.gpu || gpuMissing) return null;
	try {
		const rows = (await nvidiaSmi()).trim().split("\n").map((l) => l.split(",").map((x) => x.trim()));
		const gpus = rows.map(([name, used, total, util, watts, temp]) => ({
			name,
			vramUsed: Number(used),
			vramTotal: Number(total),
			util: Number(util),
			watts: Number(watts),
			temp: Number(temp),
		}));
		const g = gpus[0]!;
		return { id: "gpu", name: g.name ?? "GPU", ok: true, detail: `${(g.vramUsed / 1024).toFixed(1)} / ${(g.vramTotal / 1024).toFixed(1)} GB VRAM · ${g.util}% · ${Math.round(g.watts)} W`, data: { gpus } };
	} catch (e: any) {
		if (e?.code === "ENOENT") gpuMissing = true; // no NVIDIA driver: stop asking
		return null;
	}
}

async function watt(): Promise<IntegrationStatus | null> {
	const c = config.integrations.wattllama;
	if (!c) return null;
	try {
		const live = await getJson(`${c.url.replace(/\/$/, "")}/api/live`);
		return { id: "wattllama", name: "WattLlama", ok: true, detail: `${Math.round(live.sysW ?? 0)} W whole PC`, data: { sysW: live.sysW } };
	} catch {
		return null;
	}
}

async function samplePower(): Promise<void> {
	const c = config.integrations.wattllama;
	if (!c) return;
	try {
		const live = await getJson(`${c.url.replace(/\/$/, "")}/api/live`, 1500);
		if (typeof live.sysW === "number") {
			const now = Date.now();
			power.push({ t: now, w: live.sysW });
			while (power.length && now - power[0]!.t > 2 * 3600_000) power.shift();
		}
	} catch {
		/* WattLlama not running */
	}
}

/** Mean whole-PC power between two times, or undefined without samples. */
export function averagePower(from: number, to: number): number | undefined {
	const s = power.filter((p) => p.t >= from - 2000 && p.t <= to + 2000);
	if (!s.length) return undefined;
	return s.reduce((a, p) => a + p.w, 0) / s.length;
}

async function endpoint(id: "stt" | "tts", name: string): Promise<IntegrationStatus | null> {
	const c = config.integrations[id];
	if (!c) return null;
	try {
		const u = new URL(c.url);
		await fetch(`${u.origin}/`, { signal: AbortSignal.timeout(2000) });
		return { id, name, ok: true, detail: u.host };
	} catch {
		return { id, name, ok: false, detail: `not reachable at ${c.url}` };
	}
}

// ---------------------------------------------------------------- llama.cpp router control

export async function llamaModel(action: "load" | "unload", model: string): Promise<void> {
	const c = config.integrations.llamacpp;
	if (!c) throw new Error("llama.cpp integration is off.");
	if (!/^[\w.:/@+-]{1,200}$/.test(model)) throw new Error("Invalid model id.");
	const res = await fetch(`${c.url.replace(/\/$/, "")}/models/${action}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ model }),
		signal: AbortSignal.timeout(action === "load" ? 300_000 : 60_000),
	});
	if (!res.ok) throw new Error(`llama.cpp: ${res.status} ${(await res.text()).slice(0, 200)}`);
	void poll();
}

// ---------------------------------------------------------------- speech to text

export async function transcribe(audio: Buffer, mime: string): Promise<string> {
	const c = config.integrations.stt;
	if (!c) throw new Error("Speech to text is not configured.");
	const key = c.apiKey ?? (c.apiKeyEnv ? process.env[c.apiKeyEnv] : undefined);
	const auth: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
	// The recording lives only in memory: it is never written to disk.
	let res: Response;
	if (c.format === "raw") {
		res = await fetch(c.url, { method: "POST", body: new Uint8Array(audio), headers: { "Content-Type": mime, ...auth }, signal: AbortSignal.timeout(120_000) });
	} else {
		const form = new FormData();
		const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm";
		form.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `voice.${ext}`);
		form.append("model", c.model ?? "whisper-1");
		if (c.language) form.append("language", c.language);
		res = await fetch(c.url, { method: "POST", body: form, headers: auth, signal: AbortSignal.timeout(120_000) });
	}
	if (!res.ok) throw new Error(`Speech to text failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
	const j: any = await res.json().catch(() => ({}));
	// OpenAI-style servers answer { text }; some wrappers nest it ({ text: { text, language } }).
	const text = typeof j.text === "string" ? j.text : typeof j.text?.text === "string" ? j.text.text : "";
	return text.trim();
}

// ---------------------------------------------------------------- text to speech

const MAX_SPEECH_BYTES = 32 * 1024 * 1024;

export async function speak(text: string): Promise<{ data: Buffer; mime: string }> {
	const c = config.integrations.tts;
	if (!c) throw new Error("Text to speech is not configured.");
	const key = c.apiKey ?? (c.apiKeyEnv ? process.env[c.apiKeyEnv] : undefined);
	const res = await fetch(c.url, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
		body: JSON.stringify({ model: c.model ?? "tts-1", voice: c.voice ?? "alloy", input: text, response_format: "wav", ...(c.language ? { language: c.language } : {}) }),
		signal: AbortSignal.timeout(60_000),
	});
	if (!res.ok) throw new Error(`Text to speech failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
	const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
	if (!/^audio\/[a-z0-9.+-]+$/.test(mime)) throw new Error("Text to speech did not answer with audio.");
	const data = Buffer.from(await res.arrayBuffer());
	if (data.length > MAX_SPEECH_BYTES) throw new Error("Text to speech answered with too much audio.");
	return { data, mime };
}

/** Told to the model on spoken turns, next to the message and not shown in the chat. */
export function voiceNote(): string {
	const code = config.integrations.tts?.language;
	let language = "the language the person speaks";
	try {
		if (code) language = new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? language;
	} catch {
		/* not a language code */
	}
	return `The last message was spoken in a voice call and transcribed, so words may be misheard. Your answer is read aloud: write it only in ${language}, usually in one to three short, natural sentences and at most ten when asked for something long, without markdown, lists, code or links.`;
}

// ---------------------------------------------------------------- actions

const running = new Set<string>();

/** Runs a configured action. No shell: command and args go to the OS as they are in config.json. */
export function runAction(a: ActionConfig): Promise<{ code: number | null; output: string }> {
	if (running.has(a.id)) return Promise.reject(new Error(`${a.label} is already running.`));
	running.add(a.id);
	return new Promise((resolve) => {
		let output = "";
		const child = spawn(a.command, a.args ?? [], { cwd: a.cwd, windowsHide: true, shell: false });
		const add = (d: Buffer) => {
			output = (output + d.toString()).slice(-20_000);
		};
		child.stdout.on("data", add);
		child.stderr.on("data", add);
		const kill = setTimeout(() => child.kill(), (a.timeoutSec ?? 120) * 1000);
		child.on("error", (e) => {
			clearTimeout(kill);
			running.delete(a.id);
			resolve({ code: -1, output: e.message });
		});
		child.on("close", (code) => {
			clearTimeout(kill);
			running.delete(a.id);
			resolve({ code, output });
		});
	});
}
