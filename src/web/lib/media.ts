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

/** Starts dictation; `onText` gets the full transcript so far. Returns a stop function. */
export function dictate(lang: string, onText: (text: string, final: boolean) => void, onEnd: (error?: string) => void): () => void {
	const Ctor = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
	const rec: Recognition = new Ctor();
	rec.lang = lang;
	rec.interimResults = true;
	rec.continuous = true;
	let finalText = "";
	rec.onresult = (e: any) => {
		let interim = "";
		for (let i = e.resultIndex; i < e.results.length; i++) {
			const r = e.results[i];
			if (r.isFinal) finalText += r[0].transcript;
			else interim += r[0].transcript;
		}
		onText((finalText + interim).trim(), !interim);
	};
	rec.onerror = (e: any) =>
		onEnd(e?.error === "not-allowed" ? "Microphone access was refused. Allow it in the browser's site settings." : e?.error === "no-speech" ? undefined : `Dictation stopped: ${e?.error ?? "unknown error"}`);
	rec.onend = () => onEnd();
	rec.start();
	return () => rec.stop();
}

// ---------------------------------------------------------------- voice notes

export const recordingSupported = () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

export async function startRecording(): Promise<() => Promise<Blob>> {
	const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
	const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
	const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
	const chunks: Blob[] = [];
	rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
	rec.start();
	return () =>
		new Promise<Blob>((resolve) => {
			rec.onstop = () => {
				stream.getTracks().forEach((t) => t.stop());
				resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
			};
			rec.stop();
		});
}
