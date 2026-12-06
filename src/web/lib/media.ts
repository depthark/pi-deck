// Images in (resized before upload), dictation (browser speech recognition) and voice notes
// (recorded here, transcribed by the server's speech-to-text integration, never stored).

export interface PendingImage {
	data: string;
	mimeType: string;
	preview: string;
}

const MAX_SIDE = 1600;

export async function readImage(file: File): Promise<PendingImage> {
	if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error(`${file.name} is not a PNG, JPEG, WebP or GIF image.`);
	const bitmap = await createImageBitmap(file);
	const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const w = Math.round(bitmap.width * scale);
	const h = Math.round(bitmap.height * scale);
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
	bitmap.close();
	const keepPng = file.type === "image/png" && w * h < 800_000; // screenshots stay sharp
	const mimeType = keepPng ? "image/png" : "image/jpeg";
	const url = canvas.toDataURL(mimeType, 0.86);
	return { data: url.slice(url.indexOf(",") + 1), mimeType, preview: url };
}

// ---------------------------------------------------------------- dictation

type Recognition = {
	lang: string;
	interimResults: boolean;
	continuous: boolean;
	start(): void;
	stop(): void;
	onresult: ((e: any) => void) | null;
	onerror: ((e: any) => void) | null;
	onend: (() => void) | null;
};

export const dictationSupported = () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window;

/** Safari on iPhone and iPad repeats earlier words in continuous mode; it gets one utterance. */
const touchWebKit = () => !("SpeechRecognition" in window) && /AppleWebKit/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;

/** Why dictation ended, when it was not the person stopping it. `unavailable` means the browser
 *  has no speech service here (iOS home-screen apps, some Chromium builds): record instead. */
export type DictationEnd = { error?: string; unavailable?: boolean };

/** Starts dictation; `onText` gets the whole transcript so far. Returns a stop function. */
export function dictate(lang: string, onText: (text: string) => void, onEnd: (end: DictationEnd) => void): () => void {
	const Ctor = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
	const rec: Recognition = new Ctor();
	rec.lang = lang;
	rec.interimResults = true;
	rec.continuous = !touchWebKit();
	let ended = false;
	const end = (e: DictationEnd) => {
		if (ended) return;
		ended = true;
		onEnd(e);
	};
	rec.onresult = (e: any) => {
		// Rebuilt from every result each time: browsers differ in what resultIndex covers, and
		// appending per event repeated words.
		let text = "";
		for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
		onText(text.replace(/\s+/g, " ").trim());
	};
	rec.onerror = (e: any) => {
		const code = String(e?.error ?? "");
		if (code === "no-speech" || code === "aborted") return end({});
		if (code === "not-allowed") return end({ error: "Microphone access was refused. Allow it in the browser's site settings." });
		if (code === "service-not-allowed" || code === "network" || code === "language-not-supported") return end({ unavailable: true, error: "This browser cannot dictate here." });
		end({ error: `Dictation stopped: ${code || "unknown error"}` });
	};
	rec.onend = () => end({});
	try {
		rec.start();
	} catch {
		setTimeout(() => end({ unavailable: true, error: "This browser cannot dictate here." }));
	}
	return () => rec.stop();
}

// ---------------------------------------------------------------- voice notes

export const recordingSupported = () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

/** Records from the microphone until stopped (the recording) or cancelled (nothing kept). */
export async function startRecording(): Promise<{ stop: () => Promise<Blob>; cancel: () => void }> {
	const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
	const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
	const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
	const chunks: Blob[] = [];
	const release = () => stream.getTracks().forEach((t) => t.stop());
	rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
	// Chunks every second: Safari otherwise hands over nothing when stopped early.
	rec.start(1000);
	return {
		stop: () =>
			new Promise<Blob>((resolve) => {
				rec.onstop = () => {
					release();
					resolve(new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }));
				};
				rec.stop();
			}),
		cancel: () => {
			rec.onstop = release;
			if (rec.state !== "inactive") rec.stop();
			else release();
			chunks.length = 0;
		},
	};
}
