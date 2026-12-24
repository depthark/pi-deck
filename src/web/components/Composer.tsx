import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Command } from "../../shared/protocol.ts";
import { LIMITS } from "../../shared/protocol.ts";
import { abortSession, sendPrompt } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { dictate, dictationSupported, type PendingImage, readImage, recordingSupported, startRecording } from "../lib/media.ts";
import { callSupported, endCall, startCall } from "../lib/call.ts";
import { CallStrip, VoiceStrip } from "./Voice.tsx";
import { usePrefs } from "../lib/prefs.ts";
import { getState, setState, toast, useStore } from "../lib/store.ts";
import { Clip, Close, Mic, Send, Stop, Wave } from "./Icons.tsx";
import { IconButton } from "./ui.tsx";

const DRAFT_KEY = (k: string) => `pi-deck:draft:${k}`;

export function Composer({ sessionKey, busy, deck, footer, status }: { sessionKey: string; busy: boolean; deck: boolean; footer?: ReactNode; status?: ReactNode }) {
	const sttOn = useStore((s) => s.status?.features.stt ?? false);
	const canCall = useStore((s) => !!s.status?.features.stt && !!s.status.features.tts) && deck && callSupported();
	const call = useStore((s) => (s.call?.key === sessionKey ? s.call : undefined));
	const { dictationLang } = usePrefs();
	// Leaving the chat hangs up: nobody expects an open microphone behind another screen.
	useEffect(
		() => () => {
			if (getState().call?.key === sessionKey) endCall();
		},
		[sessionKey],
	);
	const [text, setText] = useState(() => {
		try {
			return localStorage.getItem(DRAFT_KEY(sessionKey)) ?? "";
		} catch {
			return "";
		}
	});
	const [images, setImages] = useState<PendingImage[]>([]);
	const [sending, setSending] = useState(false);
	const [steer, setSteer] = useState(false);
	const [listening, setListening] = useState<(() => void) | null>(null);
	const [recording, setRecording] = useState<{ stop: () => Promise<Blob>; cancel: () => void; started: number } | null>(null);
	const [transcribing, setTranscribing] = useState(false);
	const [commands, setCommands] = useState<Command[] | null>(null);
	const [pick, setPick] = useState(0);
	const area = useRef<HTMLTextAreaElement>(null);
	const file = useRef<HTMLInputElement>(null);
	const base = useRef("");

	// Keep an unsent draft per session.
	useEffect(() => {
		const t = setTimeout(() => {
			try {
				if (text) localStorage.setItem(DRAFT_KEY(sessionKey), text);
				else localStorage.removeItem(DRAFT_KEY(sessionKey));
			} catch {
				/* storage unavailable */
			}
		}, 300);
		return () => clearTimeout(t);
	}, [text, sessionKey]);

	// Grow with the text up to a third of the screen.
	useEffect(() => {
		const el = area.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(el.scrollHeight, innerHeight * 0.33)}px`;
	}, [text]);

	const slash = text.startsWith("/") && !text.includes(" ") && deck;
	useEffect(() => {
		if (slash && commands === null) {
			void api
				.get<{ commands: Command[] }>(`/api/sessions/${sessionKey}/commands`)
				.then((r) => setCommands(r.commands))
				.catch(() => setCommands([]));
		}
	}, [slash, commands, sessionKey]);
	const matches = slash && commands ? commands.filter((c) => c.name.toLowerCase().startsWith(text.slice(1).toLowerCase())).slice(0, 8) : [];

	// `@` before the caret: suggest project files; picking one writes `@path `.
	const [caret, setCaret] = useState(0);
	const mention = useMemo(() => {
		const before = text.slice(0, caret);
		const m = /(?:^|\s)@([^\s@]{0,120})$/.exec(before);
		return m ? { q: m[1]!, start: before.length - m[1]!.length - 1 } : null;
	}, [text, caret]);
	const [fileHits, setFileHits] = useState<string[]>([]);
	useEffect(() => {
		if (!mention) return setFileHits([]);
		let stale = false;
		const t = setTimeout(
			() =>
				void api.get<{ files: string[] }>(`/api/sessions/${sessionKey}/files?q=${encodeURIComponent(mention.q)}`).then(
					(r) => !stale && setFileHits(r.files.slice(0, 8)),
					() => !stale && setFileHits([]),
				),
			120,
		);
		return () => {
			stale = true;
			clearTimeout(t);
		};
	}, [mention?.q, mention === null, sessionKey]); // eslint-disable-line react-hooks/exhaustive-deps
	const files = mention ? fileHits : [];

	function pickFile(f: string) {
		if (!mention) return;
		const end = mention.start + 1 + mention.q.length;
		const next = `${text.slice(0, mention.start)}@${f} ${text.slice(end)}`;
		setText(next);
		const at = mention.start + f.length + 2;
		setCaret(at);
		requestAnimationFrame(() => area.current?.setSelectionRange(at, at));
	}

	// Text another screen asked to add (a path from the file browser).
	const insert = useStore((s) => s.insert);
	useEffect(() => {
		if (!insert || insert.key !== sessionKey) return;
		setText((cur) => (insert.replace ? insert.text : cur && !/\s$/.test(cur) ? `${cur} ${insert.text} ` : `${cur}${insert.text} `));
		setState({ insert: undefined });
		area.current?.focus();
	}, [insert, sessionKey]);

	async function addFiles(files: FileList | File[]) {
		for (const f of [...files].slice(0, LIMITS.images - images.length)) {
			try {
				const img = await readImage(f);
				setImages((cur) => [...cur, img]);
			} catch (e) {
				toast((e as Error).message, "error");
			}
		}
	}

	async function submit() {
		const t = text.trim();
		if ((!t && !images.length) || sending) return;
		listening?.();
		setSending(true);
		const ok = await sendPrompt(sessionKey, t, images.map(({ data, mimeType }) => ({ data, mimeType })), busy && steer ? "steer" : "followUp");
		setSending(false);
		if (ok) {
			setText("");
			setImages([]);
			setSteer(false);
		}
	}

	// One microphone button. With speech to text on the server (Whisper and friends) it records and
	// transcribes: that works in every browser, including iPhone home-screen apps. Without it, the
	// browser's own dictation types as you speak.
	const canRecord = sttOn && recordingSupported();
	const canDictate = dictationSupported();

	function startDictation() {
		base.current = text ? `${text.trimEnd()} ` : "";
		const stop = dictate(
			dictationLang,
			(t) => setText(base.current + t),
			(end) => {
				setListening(null);
				if (end.error) toast(end.error, "error");
			},
		);
		setListening(() => stop);
	}

	async function startVoice() {
		try {
			const r = await startRecording();
			setRecording({ ...r, started: Date.now() });
		} catch {
			toast("Microphone access was refused. Allow it in the browser's site settings.", "error");
		}
	}

	async function finishVoice() {
		if (!recording) return;
		const { stop } = recording;
		setRecording(null);
		setTranscribing(true);
		try {
			const blob = await stop();
			if (blob.size < 1200) return toast("That was too short to transcribe.");
			const r = await api.upload<{ text: string }>("/api/stt", blob, blob.type || "audio/webm");
			if (r.text) {
				setText((cur) => (cur ? `${cur.trimEnd()} ${r.text}` : r.text));
				area.current?.focus();
			} else toast("No speech was recognized.");
		} catch (e) {
			toast((e as Error).message, "error");
		} finally {
			setTranscribing(false);
		}
	}

	function micPressed() {
		if (listening) return listening();
		if (recording) return void finishVoice();
		if (canRecord) return void startVoice();
		startDictation();
	}

	const canSend = (text.trim() || images.length) && !sending;
	return (
		<div className="safe-bottom flex-none border-t border-line bg-bg">
			<div className="mx-auto w-full max-w-3xl px-3 pt-2 pb-2 md:px-6">
				{files.length > 0 && (
					<ul role="listbox" aria-label="Files" className="mb-2 max-h-64 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-[var(--shadow)]">
						{files.map((f, i) => (
							<li key={f} role="option" aria-selected={i === pick}>
								<button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pickFile(f)} className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left ${i === pick ? "bg-sunken" : ""}`}>
									<span className="min-w-0 flex-1 truncate font-mono text-[14px]">
										{f.slice(f.lastIndexOf("/") + 1)}
										<span className="text-faint"> {f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""}</span>
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
				{matches.length > 0 && (
					<ul role="listbox" aria-label="Commands" className="mb-2 max-h-64 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-[var(--shadow)]">
						{matches.map((c, i) => (
							<li key={c.name} role="option" aria-selected={i === pick}>
								<button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setText(`/${c.name} `)} className={`flex w-full min-h-11 flex-col items-start rounded-lg px-3 py-1.5 text-left ${i === pick ? "bg-sunken" : ""}`}>
									<span className="font-mono text-[14px]">/{c.name}{c.argumentHint ? <span className="text-faint"> {c.argumentHint}</span> : null}</span>
									{c.description && <span className="line-clamp-1 text-[13px] text-muted">{c.description}</span>}
								</button>
							</li>
						))}
					</ul>
				)}
				{images.length > 0 && (
					<div className="mb-2 flex gap-2 overflow-x-auto">
						{images.map((img, i) => (
							<div key={i} className="relative flex-none">
								<img src={img.preview} alt={`Attachment ${i + 1}`} className="h-16 w-16 rounded-lg object-cover" />
								<button type="button" aria-label="Remove image" onClick={() => setImages(images.filter((_, j) => j !== i))} className="absolute -top-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-fg text-bg">
									<Close size={14} />
								</button>
							</div>
						))}
					</div>
				)}
				{status}
				{call && <CallStrip call={call} />}
				{(recording || transcribing) && <VoiceStrip started={recording?.started} transcribing={transcribing} onCancel={() => (recording?.cancel(), setRecording(null))} onDone={() => void finishVoice()} />}
				{busy && !!text.trim() && (
					<label className="mb-1.5 inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-[13px] text-muted">
						<input type="checkbox" checked={steer} onChange={(e) => setSteer(e.target.checked)} className="accent-[var(--brand)]" />
						Interrupt the agent with this message (otherwise it waits until the agent is done)
					</label>
				)}
				<div
					className="flex items-end gap-1 rounded-[22px] border border-line bg-surface p-1 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/30"
					onDragOver={(e) => e.preventDefault()}
					onDrop={(e) => {
						e.preventDefault();
						void addFiles(e.dataTransfer.files);
					}}
				>
					<IconButton label="Attach image" onClick={() => file.current?.click()} disabled={images.length >= LIMITS.images}>
						<Clip />
					</IconButton>
					<input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={(e) => e.target.files && void addFiles(e.target.files)} />
					<label htmlFor={`composer-${sessionKey}`} className="sr-only">
						Message
					</label>
					<textarea
						id={`composer-${sessionKey}`}
						ref={area}
						value={text}
						rows={1}
						maxLength={LIMITS.promptChars}
						placeholder={transcribing ? "Transcribing…" : listening ? "Listening…" : busy ? "Add a follow-up" : "Message pi"}
						onChange={(e) => {
							setText(e.target.value);
							setCaret(e.target.selectionStart ?? e.target.value.length);
							setPick(0);
						}}
						onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
						onPaste={(e) => {
							const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
							if (files.length) {
								e.preventDefault();
								void addFiles(files);
							}
						}}
						onKeyDown={(e) => {
							if (files.length) {
								if (e.key === "ArrowDown") return e.preventDefault(), setPick((pick + 1) % files.length);
								if (e.key === "ArrowUp") return e.preventDefault(), setPick((pick - 1 + files.length) % files.length);
								if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) return e.preventDefault(), pickFile(files[pick]!);
								if (e.key === "Escape") return e.preventDefault(), setFileHits([]);
							}
							if (matches.length) {
								if (e.key === "ArrowDown") return e.preventDefault(), setPick((pick + 1) % matches.length);
								if (e.key === "ArrowUp") return e.preventDefault(), setPick((pick - 1 + matches.length) % matches.length);
								if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) return e.preventDefault(), setText(`/${matches[pick]!.name} `);
							}
							// Enter sends on a keyboard; on touch screens Enter is a new line and the button sends.
							if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(hover: hover)").matches) {
								e.preventDefault();
								void submit();
							}
						}}
						className="max-h-[33dvh] min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1 py-[10px] text-[16px] leading-6 outline-none placeholder:text-faint"
					/>
					{canCall && !call && !text && !recording && !listening && !transcribing && (
						<IconButton label="Start a voice call" onClick={() => void startCall(sessionKey)}>
							<Wave />
						</IconButton>
					)}
					{!call && (canRecord || canDictate) && (
						<IconButton label={listening ? "Stop dictation" : recording ? "Stop and transcribe" : canRecord ? "Speak a message" : "Dictate"} onClick={micPressed} active={!!listening || !!recording} disabled={transcribing}>
							<Mic />
						</IconButton>
					)}
					{busy && !canSend ? (
						<button type="button" aria-label="Stop" onClick={() => void abortSession(sessionKey)} className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-fg text-bg md:h-9 md:w-9">
							<Stop size={18} />
						</button>
					) : (
						<button type="button" aria-label="Send" disabled={!canSend} onClick={() => void submit()} className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-brand text-brand-fg md:h-9 md:w-9">
							<Send size={19} />
						</button>
					)}
				</div>
				{footer}
			</div>
		</div>
	);
}
