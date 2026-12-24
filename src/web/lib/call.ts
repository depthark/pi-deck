// A hands-free voice call with a session: the microphone stays open, a pause ends what you say, the
// server transcribes it, and the answer is read aloud sentence by sentence while it streams.
// Talking over the answer stops it. Audio stays in memory, here and on the server.
import { isEcho, takeSpeech } from "../../shared/speech.ts";
import { api } from "./api.ts";
import { sendPrompt } from "./actions.ts";
import { getState, setState, subscribe, toast } from "./store.ts";

export type CallPhase = "connecting" | "listening" | "hearing" | "thinking" | "speaking";
export interface CallState {
	key: string;
	phase: CallPhase;
	muted: boolean;
	/** What you said last, as it was understood. */
	heard?: string;
}

const RATE = 16_000;
const START_MS = 120; // sound this long is speech, not a click
const BARGE_MS = 200; // while the answer plays, wait longer: its echo may leak in
const SILENCE_MS = 800;
const BEFORE_MS = 500; // kept from before the start, so first syllables are not lost
const MIN_MS = 250;
const MAX_MS = 60_000;

export const callSupported = () => typeof AudioWorkletNode !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

let end: (() => void) | undefined;
export const endCall = () => end?.();

let muteNow: ((on: boolean) => void) | undefined;
export const muteCall = (on: boolean) => muteNow?.(on);

/** Mono samples at any rate to a 16 kHz 16-bit WAV, averaging what falls into one output sample. */
export function toWav(blocks: Float32Array[], rate: number): Blob {
	const total = blocks.reduce((n, b) => n + b.length, 0);
	const all = new Float32Array(total);
	let at = 0;
	for (const b of blocks) {
		all.set(b, at);
		at += b.length;
	}
	const step = rate / RATE;
	const n = Math.floor(total / step);
	const view = new DataView(new ArrayBuffer(44 + n * 2));
	const ascii = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
	ascii(0, "RIFF");
	view.setUint32(4, 36 + n * 2, true);
	ascii(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, RATE, true);
	view.setUint32(28, RATE * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	ascii(36, "data");
	view.setUint32(40, n * 2, true);
	for (let i = 0; i < n; i++) {
		const from = Math.floor(i * step);
		const to = Math.max(from + 1, Math.min(total, Math.floor((i + 1) * step)));
		let sum = 0;
		for (let j = from; j < to; j++) sum += all[j]!;
		view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum / (to - from))) * 32767, true);
	}
	return new Blob([view], { type: "audio/wav" });
}

/** Call from a tap: browsers allow sound and the microphone only then. */
export async function startCall(key: string): Promise<void> {
	endCall();
	const ctx = new AudioContext();
	void ctx.resume();
	let over = false;
	let stream: MediaStream | undefined;
	let lock: { release(): Promise<void> } | undefined;
	let unsubscribe = () => {};
	const set = (patch: Partial<CallState>) => {
		const cur = getState().call;
		if (over || cur?.key !== key) return;
		if (Object.entries(patch).some(([k, v]) => cur[k as keyof CallState] !== v)) setState({ call: { ...cur, ...patch } });
	};
	const stop = () => {
		if (over) return;
		over = true;
		end = muteNow = undefined;
		unsubscribe();
		document.removeEventListener("visibilitychange", keepAwake);
		stream?.getTracks().forEach((t) => t.stop());
		void lock?.release().catch(() => {});
		void ctx.close().catch(() => {});
		setState({ call: undefined });
	};
	// The screen going dark would cut the microphone on a phone.
	function keepAwake() {
		if (document.visibilityState !== "visible") return;
		void (navigator as any).wakeLock?.request("screen").then(
			(l: typeof lock) => (over ? void l?.release() : (lock = l)),
			() => {},
		);
	}
	end = stop;
	setState({ call: { key, phase: "connecting", muted: false } });

	try {
		stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
	} catch {
		stop();
		return toast("Microphone access was refused. Allow it in the browser's site settings.", "error");
	}
	try {
		if (over) return stream.getTracks().forEach((t) => t.stop());
		await ctx.audioWorklet.addModule("/voice-worklet.js");
		if (over) return;
	} catch {
		stop();
		return toast("This browser cannot run a voice call.", "error");
	}
	keepAwake();
	document.addEventListener("visibilitychange", keepAwake);
	stream.getAudioTracks()[0]!.onended = () => {
		if (!over) toast("The microphone was disconnected.", "error");
		stop();
	};

	// ------------------------------------------------------------ speaking

	const out = ctx.createGain();
	out.connect(ctx.destination);
	let queue: string[] = [];
	let round = 0; // raised when the answer is cut off: audio still on its way is dropped
	let fetching = false;
	let playing: { node: AudioBufferSourceNode; text: string }[] = [];
	let playUntil = 0;
	let lastSpoken = "";

	async function pump(): Promise<void> {
		if (fetching || over || !queue.length || playing.length >= 2) return;
		fetching = true;
		const mine = round;
		const text = queue.shift()!;
		try {
			const audio = await ctx.decodeAudioData(await api.audio("/api/tts", { text }));
			if (mine === round && !over) {
				const node = ctx.createBufferSource();
				node.buffer = audio;
				node.connect(out);
				playUntil = Math.max(ctx.currentTime + 0.02, playUntil);
				node.start(playUntil);
				playUntil += audio.duration;
				const entry = { node, text };
				playing.push(entry);
				lastSpoken = playing.map((p) => p.text).join(" ");
				node.onended = () => {
					playing = playing.filter((p) => p !== entry);
					void pump();
					update();
				};
			}
		} catch (e) {
			if (mine === round && !over) {
				queue = [];
				toast(`Could not read the answer aloud: ${(e as Error).message}`, "error");
			}
		} finally {
			fetching = false;
			update();
			void pump();
		}
	}

	function hush(): void {
		round++;
		queue = [];
		for (const p of playing) {
			p.node.onended = null;
			p.node.stop();
		}
		playing = [];
		playUntil = 0;
	}

	// How far each answer has been read. What was there before the call, or before you last spoke, is not.
	const read = new Map<string, number>();
	const silent = new Set<string>();
	const silenceAll = () => {
		for (const i of getState().views[key]?.items ?? []) if (i.kind === "assistant") silent.add(i.id);
	};
	silenceAll();

	function follow(): void {
		for (const item of getState().views[key]?.items ?? []) {
			if (item.kind !== "assistant" || silent.has(item.id)) continue;
			item.blocks.forEach((b, n) => {
				if (b?.type !== "text") return;
				const id = `${item.id}:${n}`;
				const from = read.get(id) ?? 0;
				const { parts, next } = takeSpeech(b.text, from, !item.streaming || n < item.blocks.length - 1);
				read.set(id, next);
				queue.push(...parts);
			});
		}
		void pump();
	}

	// ------------------------------------------------------------ listening

	let speech: Float32Array[] | null = null; // the utterance being recorded
	let before: Float32Array[] = [];
	let loud = 0;
	let quiet = 0;
	let floor = 0.004; // the room's own noise, followed slowly
	let sending = 0;
	let muted = false;
	const blockMs = (1024 / ctx.sampleRate) * 1000;

	function update(): void {
		if (over) return;
		const st = getState().views[key]?.state?.status;
		const busy = st === "thinking" || st === "tool" || st === "waiting";
		set({ phase: speech ? "hearing" : playing.length || fetching || queue.length ? "speaking" : sending || busy ? "thinking" : "listening" });
	}

	async function utterance(blocks: Float32Array[]): Promise<void> {
		sending++;
		update();
		const during = playing.length ? lastSpoken : "";
		try {
			const { text } = await api.upload<{ text: string }>("/api/stt", toWav(blocks, ctx.sampleRate), "audio/wav");
			if (over) return;
			// Noise, or the loudspeaker heard by the microphone: the answer goes on.
			if (!/[\p{L}\p{N}]/u.test(text) || (during && isEcho(text, during))) return;
			hush();
			silenceAll();
			set({ heard: text });
			// While the agent works, what you say reaches it at its next step instead of stopping it.
			await sendPrompt(key, text, [], "steer", true);
		} catch (e) {
			if (!over) toast((e as Error).message, "error");
		} finally {
			sending--;
			if (!over && !speech) out.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
			update();
		}
	}

	function heard(block: Float32Array): void {
		if (over || muted) return;
		let sum = 0;
		for (const v of block) sum += v * v;
		const level = Math.sqrt(sum / block.length);
		const answering = playing.length > 0;
		const threshold = Math.max(answering ? 0.02 : 0.01, floor * (answering ? 4 : 3));
		if (!speech) {
			if (!answering) floor = Math.min(0.05, level < floor ? floor * 0.9 + level * 0.1 : floor * 0.995 + level * 0.005);
			before.push(block);
			if (before.length > (BEFORE_MS + BARGE_MS) / blockMs) before.shift();
			loud = level > threshold ? loud + blockMs : Math.max(0, loud - blockMs / 2);
			if (loud < (answering ? BARGE_MS : START_MS)) return;
			speech = before;
			before = [];
			quiet = 0;
			// Lower the voice at once; it stops for good when words were recognized.
			out.gain.setTargetAtTime(0.15, ctx.currentTime, 0.03);
			return update();
		}
		speech.push(block);
		quiet = level > threshold * 0.7 ? 0 : quiet + blockMs;
		const ms = speech.length * blockMs;
		if (quiet < SILENCE_MS && ms < MAX_MS) return;
		const done = speech;
		speech = null;
		loud = 0;
		if (ms - quiet >= MIN_MS) void utterance(done);
		else out.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
		update();
	}

	const mic = ctx.createMediaStreamSource(stream);
	const worklet = new AudioWorkletNode(ctx, "pi-deck-capture", { numberOfOutputs: 0 });
	worklet.port.onmessage = (e) => heard(e.data as Float32Array);
	mic.connect(worklet);

	muteNow = (on) => {
		muted = on;
		stream!.getAudioTracks().forEach((t) => (t.enabled = !on));
		speech = null;
		before = [];
		loud = 0;
		out.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
		set({ muted: on });
		update();
	};
	let view = getState().views[key];
	unsubscribe = subscribe(() => {
		const v = getState().views[key];
		if (v === view) return;
		view = v;
		follow();
		update();
	});
	update();
}
