// The strip above the composer while a spoken message is recorded or transcribed.
import { useEffect, useState } from "react";
import { Check, Close } from "./Icons.tsx";

export function VoiceStrip({ started, transcribing, onCancel, onDone }: { started?: number; transcribing: boolean; onCancel: () => void; onDone: () => void }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (transcribing) return;
		const t = setInterval(() => setNow(Date.now()), 250);
		return () => clearInterval(t);
	}, [transcribing]);
	const s = started ? Math.max(0, Math.floor((now - started) / 1000)) : 0;
	return (
		<div className="mb-2 flex min-h-12 items-center gap-3 rounded-2xl border border-line bg-surface px-3" role="status" aria-live="polite">
			{transcribing ? <span className="spinner flex-none text-brand" aria-hidden="true" /> : <span aria-hidden="true" className="rec-dot h-2.5 w-2.5 flex-none rounded-full bg-bad" />}
			<span className="min-w-0 flex-1 text-[14px]">
				{transcribing ? (
					"Transcribing…"
				) : (
					<>
						Listening <span className="text-muted tabular-nums">{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</span>
					</>
				)}
			</span>
			{!transcribing && (
				<>
					<button type="button" onClick={onCancel} aria-label="Cancel recording" className="flex h-11 w-11 flex-none items-center justify-center rounded-full text-muted hover:bg-sunken hover:text-fg">
						<Close size={20} />
					</button>
					<button type="button" onClick={onDone} aria-label="Done, transcribe" className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-brand text-brand-fg">
						<Check size={20} />
					</button>
				</>
			)}
		</div>
	);
}
