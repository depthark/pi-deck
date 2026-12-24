import qrcode from "qrcode-generator";
import { useEffect, useState } from "react";
import { loadSettings, saveSettings } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { desktop, type DesktopSettings } from "../lib/desktop.ts";
import { ago } from "../lib/format.ts";
import { PERSONAS } from "../lib/persona.ts";
import { setPrefs, usePrefs } from "../lib/prefs.ts";
import { disablePush, enablePush, pushSupport } from "../lib/push.ts";
import { play, unlockAudio } from "../lib/sound.ts";
import { setState, toast, useStore } from "../lib/store.ts";
import { ForgeSections } from "./Repo.tsx";
import { Button, Row, Section, Segmented, Sheet, Toggle } from "./ui.tsx";

interface DeviceInfo {
	id: string;
	name: string;
	kind: string;
	created: number;
	lastSeen: number;
	current: boolean;
	push: number;
}

const select = "min-h-9 rounded-lg bg-sunken px-2 text-[15px]";

function AddDevice({ onClose }: { onClose: () => void }) {
	const [code, setCode] = useState<{ code: string; expires: number; remoteUrls: string[] } | null>(null);
	const [error, setError] = useState<string>();
	useEffect(() => {
		api.post<{ code: string; expires: number; remoteUrls: string[] }>("/api/devices/code").then(setCode).catch((e) => setError(e.message));
	}, []);
	const base = location.protocol === "https:" ? `${location.origin}/` : code?.remoteUrls[0];
	const url = code && base ? `${base}#pair=${code.code}` : undefined;
	const svg = url
		? (() => {
				const qr = qrcode(0, "M");
				qr.addData(url);
				qr.make();
				return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
			})()
		: "";
	return (
		<Sheet title="Add a device" onClose={onClose}>
			{error ? (
				<p className="text-bad">{error}</p>
			) : !code ? (
				<p className="text-muted">Creating a code…</p>
			) : (
				<div className="flex flex-col items-center gap-4 text-center">
					{url ? (
						<>
							<div className="w-56 rounded-xl bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} />
							<p className="text-muted">Scan with the phone's camera, or open this link on the device:</p>
							<code className="break-all rounded-lg bg-sunken px-3 py-2 font-mono text-[13px]">{url}</code>
						</>
					) : (
						<p className="text-muted">
							Remote access is off, so only browsers on this PC can connect. Run <code className="font-mono">pi-deck remote enable</code> to reach pi-deck from your phone through Tailscale.
						</p>
					)}
					<div>
						<p className="text-[13px] text-muted">Or type this code on the device</p>
						<p className="font-mono text-2xl tracking-[0.2em]">{code.code}</p>
					</div>
					<p className="text-[13px] text-faint">Works once, for 10 minutes.</p>
				</div>
			)}
		</Sheet>
	);
}

/** An Electron accelerator from a key press: at least one modifier and one other key. */
function accelerator(e: React.KeyboardEvent): string | undefined {
	const key = e.key.length === 1 ? e.key.toUpperCase() : e.key === " " ? "Space" : /^(F\d{1,2}|Enter|Tab|Backspace|Delete|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(e.key) ? e.key.replace("Arrow", "") : undefined;
	const mods = [e.ctrlKey && "CommandOrControl", e.metaKey && !e.ctrlKey && "CommandOrControl", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean);
	if (!key || !mods.length) return undefined;
	return [...new Set(mods), key === " " ? "Space" : key].join("+");
}

const shown = (a: string, mac: boolean) => a.replace("CommandOrControl", mac ? "Cmd" : "Ctrl").replace("Command", "Cmd").replace("Control", "Ctrl").replaceAll("+", " + ");

/** Only in the desktop app: the quick-prompt shortcut, start at login, updates. */
function DesktopSection() {
	const [d, setD] = useState<DesktopSettings>();
	const [recording, setRecording] = useState(false);
	const [note, setNote] = useState<string>();
	useEffect(() => {
		void desktop?.settings().then(setD);
	}, []);
	if (!desktop || !d) return null;
	const mac = d.platform === "darwin";
	const set = async (p: Partial<Pick<DesktopSettings, "shortcut" | "openAtLogin">>) => {
		const r = await desktop!.setSettings(p);
		if (r.error) toast(r.error, "error");
		else setD({ ...d, ...r });
	};
	return (
		<Section title="Desktop" footer={note ?? `pi-deck ${d.version}. Closing the window keeps it in the tray, with agents and phone access running.`}>
			<Row label="Quick prompt" detail={recording ? "Press the new shortcut, Esc to cancel" : "Opens a small window from anywhere."} htmlFor="shortcut">
				<button
					id="shortcut"
					type="button"
					onClick={() => setRecording(true)}
					onBlur={() => setRecording(false)}
					onKeyDown={(e) => {
						if (!recording) return;
						e.preventDefault();
						if (e.key === "Escape") return setRecording(false);
						const a = accelerator(e);
						if (a) {
							setRecording(false);
							void set({ shortcut: a });
						}
					}}
					className={`min-h-9 rounded-lg px-3 font-mono text-[14px] ${recording ? "bg-brand text-brand-fg" : "bg-sunken"}`}
				>
					{recording ? "…" : d.shortcut ? shown(d.shortcut, mac) : "Off"}
				</button>
			</Row>
			<Row label="Start at login" detail="Opens to the tray." htmlFor="login">
				<Toggle id="login" label="Start at login" checked={d.openAtLogin} onChange={(openAtLogin) => void set({ openAtLogin })} />
			</Row>
			<Row label="Updates" detail={d.update ? `Version ${d.update.version} is available.` : mac ? "Checked every 6 hours; download new versions from GitHub." : "Checked every 6 hours, installed when pi-deck quits."}>
				<Button kind="plain" small onClick={() => void desktop!.checkUpdates().then(setNote)}>
					Check now
				</Button>
			</Row>
		</Section>
	);
}

export function Settings() {
	const prefs = usePrefs();
	const settings = useStore((s) => s.settings);
	const status = useStore((s) => s.status);
	const version = useStore((s) => s.version);
	const pushOn = useStore((s) => s.pushOn);
	const [devices, setDevices] = useState<DeviceInfo[]>([]);
	const [adding, setAdding] = useState(false);
	const [pushBusy, setPushBusy] = useState(false);
	const support = pushSupport();

	const loadDevices = () => api.get<{ devices: DeviceInfo[] }>("/api/devices").then((r) => setDevices(r.devices)).catch(() => {});
	useEffect(() => {
		void loadSettings().catch(() => {});
		void loadDevices();
	}, []);

	const togglePush = async (on: boolean) => {
		setPushBusy(true);
		try {
			if (on) await enablePush();
			else await disablePush();
		} catch (e) {
			toast((e as Error).message, "error");
		} finally {
			setPushBusy(false);
		}
	};

	return (
		<div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pt-2 pb-10">
			<Section title="Appearance">
				<Row label="Theme">
					<Segmented label="Theme" value={prefs.theme} onChange={(theme) => setPrefs({ theme })} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
				</Row>
				<Row label="Show reasoning" detail="Expand the model's thinking by default." htmlFor="pref-thinking">
					<Toggle id="pref-thinking" label="Show reasoning" checked={prefs.showThinking} onChange={(showThinking) => setPrefs({ showThinking })} />
				</Row>
			</Section>

			<Section title="π" footer="Short lines next to π while the agent works. Personality applies to all your devices.">
				<Row label="Status lines" htmlFor="pref-quips">
					<Toggle id="pref-quips" label="Status lines" checked={prefs.quips} onChange={(quips) => setPrefs({ quips })} />
				</Row>
				<Row label="Personality" htmlFor="persona">
					<select id="persona" className={select} value={settings?.persona ?? "default"} onChange={(e) => void saveSettings({ persona: e.target.value })}>
						{Object.entries(PERSONAS).map(([k, p]) => (
							<option key={k} value={k}>{p.label}</option>
						))}
					</select>
				</Row>
			</Section>

			<Section title="Sounds" footer="Plays when the app is open. Push notifications use the device's own sound.">
				<Row label="Sounds" htmlFor="pref-sound">
					<Toggle id="pref-sound" label="Sounds" checked={prefs.sound} onChange={(sound) => setPrefs({ sound })} />
				</Row>
				<Row label="Volume" htmlFor="pref-volume">
					<input id="pref-volume" type="range" min={0.1} max={1} step={0.05} value={prefs.volume} onChange={(e) => setPrefs({ volume: Number(e.target.value) })} className="w-32 accent-[var(--brand)]" />
				</Row>
				<Row label="Preview">
					<div className="flex gap-1">
						{(["done", "waiting", "error"] as const).map((k) => (
							<Button key={k} kind="plain" onClick={() => { unlockAudio(); play(k); }}>
								{k === "done" ? "Done" : k === "waiting" ? "Waiting" : "Error"}
							</Button>
						))}
					</div>
				</Row>
			</Section>

			<DesktopSection />

			<Section
				title="Notifications"
				footer={
					desktop
						? "The desktop app shows them as system notifications while its window is not in front."
						: support === "ios-needs-install"
						? "On iPhone, push works only for the app on the Home Screen: tap Share, then Add to Home Screen, and open pi-deck from there."
						: support === "insecure"
							? "Push needs HTTPS. Open pi-deck through its Tailscale address (pi-deck remote enable)."
							: support === "unsupported"
								? "This browser does not support push notifications."
								: undefined
				}
			>
				{!desktop && (
					<Row label="Push to this device" detail={pushOn ? "On" : "Off"} htmlFor="push">
						<Toggle id="push" label="Push to this device" checked={pushOn} onChange={(on) => !pushBusy && support === "ok" && void togglePush(on)} />
					</Row>
				)}
				{pushOn && !desktop && (
					<Row label="Send a test notification">
						<Button kind="plain" onClick={() => void api.post("/api/push/test").catch((e) => toast(e.message, "error"))}>Send</Button>
					</Row>
				)}
				{settings &&
					(
						[
							["done", "Finished runs"],
							["waiting", "Agent needs you"],
							["error", "Failures"],
							["info", "Messages from scripts"],
						] as const
					).map(([k, label]) => (
						<Row key={k} label={label} htmlFor={`notify-${k}`}>
							<Toggle id={`notify-${k}`} label={label} checked={settings.notify[k]} onChange={(v) => void saveSettings({ notify: { ...settings.notify, [k]: v } })} />
						</Row>
					))}
				{settings && (
					<Row label="Sessions run elsewhere" detail="Discord bridge, terminal and other watched folders." htmlFor="notify-external">
						<select id="notify-external" className={select} value={settings.notify.external} onChange={(e) => void saveSettings({ notify: { ...settings.notify, external: e.target.value as "followed" } })}>
							<option value="followed">Only followed</option>
							<option value="all">All</option>
							<option value="none">None</option>
						</select>
					</Row>
				)}
			</Section>

			{settings && (
				<Section title="Tool approvals" footer="When on, the agent stops before these tools and asks here (and by push). Sessions started outside pi-deck are not affected.">
					<Row label="Ask before running tools" htmlFor="approvals">
						<Toggle id="approvals" label="Ask before running tools" checked={settings.approvals} onChange={(approvals) => void saveSettings({ approvals })} />
					</Row>
					{settings.approvals && (
						<Row label="Tools" detail="Comma separated, e.g. bash, write, edit" htmlFor="approval-tools">
							<input
								id="approval-tools"
								defaultValue={settings.approvalTools.join(", ")}
								onBlur={(e) => void saveSettings({ approvalTools: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })}
								className="min-h-9 w-44 rounded-lg bg-sunken px-2 font-mono text-[14px]"
							/>
						</Row>
					)}
				</Section>
			)}

			<ForgeSections />

			<Section title="Voice">
				<Row label="Dictation language" detail="Used by the microphone button." htmlFor="dict-lang">
					<input id="dict-lang" value={prefs.dictationLang} onChange={(e) => setPrefs({ dictationLang: e.target.value })} className="min-h-9 w-28 rounded-lg bg-sunken px-2 font-mono text-[14px]" />
				</Row>
				<Row label="Voice messages" detail={status?.features.stt ? "Transcribed by the configured speech-to-text server." : "Off. Add integrations.stt in config.json to record voice messages."} />
				<Row label="Voice calls" detail={status?.features.stt && status.features.tts ? "On. Start one with the wave button next to the message box." : "Off. They need integrations.stt and integrations.tts in config.json."} />
			</Section>

			<Section title="Devices" footer="Removing a device signs it out and stops its push notifications.">
				{devices.map((d) => (
					<Row key={d.id} label={<>{d.name}{d.current && <span className="text-muted"> · this device</span>}</>} detail={`${d.kind === "cli" ? "Command line" : `Last used ${ago(d.lastSeen)}`}${d.push ? " · push on" : ""}`}>
						{d.kind !== "cli" && (
							<Button
								kind="danger"
								onClick={async () => {
									await api.del(`/api/devices/${d.id}`).catch((e) => toast(e.message, "error"));
									if (d.current) location.reload();
									else void loadDevices();
								}}
							>
								Remove
							</Button>
						)}
					</Row>
				))}
				<Row label="Add a phone or browser">
					<Button kind="plain" onClick={() => setAdding(true)}>Add</Button>
				</Row>
			</Section>

			<Section title="About">
				<Row label="pi-deck"><span className="text-muted tabular-nums">{version}</span></Row>
				<Row label="Source and docs"><a className="text-brand" href="https://github.com/depthark/pi-deck" target="_blank" rel="noreferrer">GitHub</a></Row>
			</Section>

			<Button
				kind="danger"
				onClick={async () => {
					await api.post("/api/logout").catch(() => {});
					setState({ auth: "unpaired" });
				}}
			>
				Disconnect this device
			</Button>
			{adding && <AddDevice onClose={() => { setAdding(false); void loadDevices(); }} />}
		</div>
	);
}
