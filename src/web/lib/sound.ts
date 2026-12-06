// Three short tones made with Web Audio, no files. Browsers only allow sound after a tap,
// so the context is created on the first interaction.
import type { NotificationKind } from "../../shared/protocol.ts";
import { prefs } from "./prefs.ts";

let ctx: AudioContext | undefined;

export function unlockAudio(): void {
	if (ctx) return;
	try {
		ctx = new AudioContext();
	} catch {
		/* no Web Audio */
	}
}

function tone(freq: number, start: number, dur: number, gain: number, type: OscillatorType = "sine"): void {
	if (!ctx) return;
	const t = ctx.currentTime + start;
	const osc = ctx.createOscillator();
	const g = ctx.createGain();
	osc.type = type;
	osc.frequency.setValueAtTime(freq, t);
	g.gain.setValueAtTime(0, t);
	g.gain.linearRampToValueAtTime(gain, t + 0.012);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	osc.connect(g).connect(ctx.destination);
	osc.start(t);
	osc.stop(t + dur + 0.02);
}

export function play(kind: NotificationKind): void {
	const p = prefs();
	if (!p.sound || !ctx) return;
	if (ctx.state === "suspended") void ctx.resume();
	const v = 0.18 * p.volume;
	if (kind === "done") {
		// rising fifth: finished
		tone(659.25, 0, 0.18, v);
		tone(987.77, 0.11, 0.32, v);
	} else if (kind === "waiting") {
		// two equal soft knocks: your turn
		tone(784, 0, 0.14, v, "triangle");
		tone(784, 0.18, 0.2, v, "triangle");
	} else if (kind === "error") {
		// falling minor third, slightly rough
		tone(440, 0, 0.2, v * 0.9, "square");
		tone(370, 0.16, 0.34, v * 0.9, "square");
	} else {
		tone(880, 0, 0.16, v * 0.7);
	}
}
