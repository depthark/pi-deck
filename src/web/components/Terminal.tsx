// The terminal panel: real shells in the session's folder, as tabs. Full screen on phones (with a
// row of keys a touch keyboard lacks), a panel under the chat on wide screens. xterm.js loads only
// when the panel opens.
import { useEffect, useRef, useState } from "react";
import type { TerminalInfo } from "../../shared/protocol.ts";
import { api } from "../lib/api.ts";
import { toast } from "../lib/store.ts";
import { Close, Plus } from "./Icons.tsx";

type Xterm = import("@xterm/xterm").Terminal;

const KEYS: { label: string; send: string; aria?: string }[] = [
	{ label: "Esc", send: "\x1b" },
	{ label: "Tab", send: "\t" },
	{ label: "↑", send: "\x1b[A", aria: "Up" },
	{ label: "↓", send: "\x1b[B", aria: "Down" },
	{ label: "←", send: "\x1b[D", aria: "Left" },
	{ label: "→", send: "\x1b[C", aria: "Right" },
	{ label: "|", send: "|" },
	{ label: "~", send: "~" },
	{ label: "/", send: "/" },
	{ label: "-", send: "-" },
];

/** Colors from the design tokens, so the terminal follows the theme. */
function theme() {
	const css = getComputedStyle(document.documentElement);
	const v = (n: string) => css.getPropertyValue(n).trim();
	return { background: v("--code-bg"), foreground: v("--fg"), cursor: v("--brand"), cursorAccent: v("--code-bg"), selectionBackground: v("--brand-soft") };
}

function Screen({ term, active }: { term: TerminalInfo; active: boolean }) {
	const box = useRef<HTMLDivElement>(null);
	const x = useRef<Xterm | null>(null);
	const ws = useRef<WebSocket | null>(null);
	const ctrl = useRef(false);
	const [ctrlOn, setCtrlOn] = useState(false);
	const send = (d: string) => ws.current?.readyState === WebSocket.OPEN && ws.current.send(JSON.stringify({ t: "in", d }));

	useEffect(() => {
		let disposed = false;
		let fitTimer: number | undefined;
		const cleanup = { current: () => {} };
		void (async () => {
			const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/xterm/css/xterm.css")]);
			if (disposed || !box.current) return;
			const t = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--mono"), fontSize: 13, cursorBlink: true, scrollback: 5000, theme: theme(), allowProposedApi: false });
			const fit = new FitAddon();
			t.loadAddon(fit);
			t.open(box.current);
			x.current = t;
			const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/term/${term.id}`);
			ws.current = sock;
			const resize = () => {
				try {
					fit.fit();
				} catch {
					return;
				}
				if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: "resize", cols: t.cols, rows: t.rows }));
			};
			sock.onopen = resize;
			sock.onmessage = (m) => t.write(typeof m.data === "string" ? m.data : "");
			sock.onclose = (e) => !disposed && e.code !== 1000 && t.write("\r\n\x1b[2m[disconnected]\x1b[0m\r\n");
			t.onData((d) => {
				// The on-screen Ctrl key: the next letter becomes its control character.
				if (ctrl.current && d.length === 1 && /[a-z@[\\\]^_]/i.test(d)) {
					d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31);
					ctrl.current = false;
					setCtrlOn(false);
				}
				send(d);
			});
			const ro = new ResizeObserver(() => {
				clearTimeout(fitTimer);
				fitTimer = window.setTimeout(resize, 60);
			});
			ro.observe(box.current);
			const scheme = matchMedia("(prefers-color-scheme: dark)");
			const retheme = () => (t.options.theme = theme());
			scheme.addEventListener("change", retheme);
			cleanup.current = () => {
				ro.disconnect();
				scheme.removeEventListener("change", retheme);
				sock.close(1000);
				t.dispose();
			};
		})();
		return () => {
			disposed = true;
			clearTimeout(fitTimer);
			cleanup.current();
		};
	}, [term.id]);

	useEffect(() => {
		if (active) setTimeout(() => x.current?.focus(), 50);
	}, [active]);

	return (
		<div className={`min-h-0 flex-1 flex-col ${active ? "flex" : "hidden"}`}>
			<div ref={box} className="term min-h-0 flex-1 px-2 pt-1" />
			<div className="term-keys scroll-quiet flex flex-none gap-1 overflow-x-auto border-t border-line px-2 py-1.5" role="toolbar" aria-label="Terminal keys">
				<button
					type="button"
					aria-pressed={ctrlOn}
					onClick={() => {
						ctrl.current = !ctrl.current;
						setCtrlOn(ctrl.current);
						x.current?.focus();
					}}
					className={`min-h-10 min-w-11 flex-none rounded-lg px-2 font-mono text-[13px] ${ctrlOn ? "bg-brand text-brand-fg" : "bg-sunken"}`}
				>
					Ctrl
				</button>
				{KEYS.map((k) => (
					<button key={k.label} type="button" aria-label={k.aria} onClick={() => (send(k.send), x.current?.focus())} className="min-h-10 min-w-11 flex-none rounded-lg bg-sunken px-2 font-mono text-[13px]">
						{k.label}
					</button>
				))}
				<button
					type="button"
					onClick={async () => {
						try {
							send(await navigator.clipboard.readText());
						} catch {
							toast("Paste with the keyboard instead (the browser refused clipboard access).", "error");
						}
						x.current?.focus();
					}}
					className="min-h-10 flex-none rounded-lg bg-sunken px-3 text-[13px]"
				>
					Paste
				</button>
			</div>
		</div>
	);
}

export function TerminalPanel({ sessionKey, onClose }: { sessionKey: string; onClose: () => void }) {
	const [terms, setTerms] = useState<TerminalInfo[] | null>(null);
	const [active, setActive] = useState<string>();
	const [shells, setShells] = useState<{ id: string; label: string }[]>([]);
	const [busy, setBusy] = useState(false);

	async function open(shell?: string) {
		setBusy(true);
		try {
			const r = await api.post<{ terminal: TerminalInfo }>(`/api/sessions/${sessionKey}/terminals`, { shell });
			setTerms((t) => [...(t ?? []), r.terminal]);
			setActive(r.terminal.id);
		} catch (e) {
			toast((e as Error).message, "error");
		}
		setBusy(false);
	}

	useEffect(() => {
		void api.get<{ shells: { id: string; label: string }[] }>("/api/terminal/shells").then((r) => setShells(r.shells), () => {});
		void api.get<{ terminals: TerminalInfo[] }>(`/api/sessions/${sessionKey}/terminals`).then(
			(r) => {
				setTerms(r.terminals);
				if (r.terminals.length) setActive(r.terminals[r.terminals.length - 1]!.id);
				else void open();
			},
			(e) => toast((e as Error).message, "error"),
		);
	}, [sessionKey]); // eslint-disable-line react-hooks/exhaustive-deps

	async function close(id: string) {
		await api.del(`/api/sessions/${sessionKey}/terminals/${id}`).catch(() => {});
		const rest = (terms ?? []).filter((t) => t.id !== id);
		setTerms(rest);
		if (active === id) setActive(rest[rest.length - 1]?.id);
		if (!rest.length) onClose();
	}

	return (
		<section aria-label="Terminal" className="term-panel fixed inset-0 z-40 flex flex-col bg-[var(--code-bg)] md:static md:inset-auto md:z-auto md:h-[42dvh] md:flex-none md:border-t md:border-line">
			<div className="safe-top flex flex-none items-center gap-1 border-b border-line px-1.5 md:pt-0">
				<div role="tablist" aria-label="Terminals" className="scroll-quiet flex min-w-0 flex-1 gap-1 overflow-x-auto py-1">
					{(terms ?? []).map((t) => (
						<div key={t.id} className={`flex flex-none items-center rounded-lg ${t.id === active ? "bg-surface shadow-[var(--shadow)]" : ""}`}>
							<button type="button" role="tab" aria-selected={t.id === active} onClick={() => setActive(t.id)} className="min-h-9 px-2.5 text-[13px]">
								{t.title}
								{t.exited !== undefined && <span className="text-faint"> (ended)</span>}
							</button>
							<button type="button" aria-label={`Close ${t.title}`} onClick={() => void close(t.id)} className="flex h-9 w-8 items-center justify-center text-faint hover:text-fg">
								<Close size={14} />
							</button>
						</div>
					))}
				</div>
				<button type="button" aria-label="New terminal" disabled={busy} onClick={() => void open()} className="flex h-10 w-10 flex-none items-center justify-center rounded-lg text-muted hover:bg-sunken hover:text-fg">
					<Plus size={18} />
				</button>
				{shells.length > 1 && (
					<>
						<label htmlFor="term-shell" className="sr-only">
							Open a terminal with
						</label>
						<select id="term-shell" value="" onChange={(e) => e.target.value && void open(e.target.value)} className="min-h-9 max-w-36 flex-none rounded-lg bg-sunken px-2 text-[13px]">
							<option value="">Shell…</option>
							{shells.map((s) => (
								<option key={s.id} value={s.id}>
									{s.label}
								</option>
							))}
						</select>
					</>
				)}
				<button type="button" aria-label="Hide the terminal" onClick={onClose} className="flex h-10 w-10 flex-none items-center justify-center rounded-lg text-muted hover:bg-sunken hover:text-fg">
					<Close size={18} />
				</button>
			</div>
			{terms === null ? <p className="p-4 text-muted">Starting…</p> : terms.map((t) => <Screen key={t.id} term={t} active={t.id === active} />)}
		</section>
	);
}
