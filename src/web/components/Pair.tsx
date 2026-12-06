import { useEffect, useState } from "react";
import { pairWith } from "../lib/actions.ts";
import { Mascot } from "./Mascot.tsx";
import { Button } from "./ui.tsx";

/** First screen on a new device: enter the one-time code from the PC. */
export function Pair() {
	const [code, setCode] = useState("");
	const [error, setError] = useState<string>();
	const [busy, setBusy] = useState(false);

	async function submit(c: string) {
		setBusy(true);
		setError(undefined);
		try {
			await pairWith(c);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	}

	// A link like /#pair=ABCD… pairs at once; the code is removed from the address right away.
	useEffect(() => {
		const m = /pair=([A-Za-z0-9-]+)/.exec(location.hash);
		if (!m) return;
		history.replaceState(null, "", location.pathname);
		setCode(m[1]!);
		void submit(m[1]!);
	}, []);

	return (
		<main className="flex min-h-full items-center justify-center safe-x safe-top safe-bottom">
			<form
				className="flex w-full max-w-sm flex-col items-center gap-5 py-10 text-center"
				onSubmit={(e) => {
					e.preventDefault();
					if (code.trim()) void submit(code);
				}}
			>
				<Mascot mood={busy ? "thinking" : error ? "error" : "idle"} size={88} />
				<div className="flex flex-col gap-1.5">
					<h1 className="text-2xl font-semibold tracking-tight">Connect to pi-deck</h1>
					<p className="text-muted">
						On the PC where pi-deck runs, use <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-[0.9em]">pi-deck pair</code>, or add a device under Settings in an already connected browser.
					</p>
				</div>
				<label htmlFor="pair-code" className="sr-only">
					Pairing code
				</label>
				<input
					id="pair-code"
					value={code}
					onChange={(e) => setCode(e.target.value.toUpperCase())}
					placeholder="CODE"
					autoComplete="one-time-code"
					autoCapitalize="characters"
					spellCheck={false}
					inputMode="text"
					maxLength={14}
					className="w-full rounded-[14px] border border-line bg-surface px-4 py-3 text-center font-mono text-xl tracking-[0.2em] outline-none focus:border-brand"
				/>
				{error && (
					<p role="alert" className="text-bad">
						{error}
					</p>
				)}
				<Button kind="primary" type="submit" disabled={busy || !code.trim()} className="w-full">
					{busy ? "Connecting…" : "Connect"}
				</Button>
				<p className="text-[13px] text-faint">The code works once and expires after 10 minutes.</p>
			</form>
		</main>
	);
}
