// The app being built, live next to the chat (full screen on phones). The page comes from pi-deck's
// preview listener, an origin of its own, inside a sandboxed frame: it can neither read pi-deck
// nor navigate it away.
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { PreviewServer } from "../../shared/protocol.ts";
import { api } from "../lib/api.ts";
import { Close, External, Phone, Reload } from "./Icons.tsx";
import { Button, IconButton } from "./ui.tsx";

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
/** An installed iPhone app opens links in a browser that is not paired. */
const canPopOut = !(navigator as { standalone?: boolean }).standalone;

export function Preview({ sessionKey, pane, onClose }: { sessionKey: string; pane: boolean; onClose: () => void }) {
	const [servers, setServers] = useState<PreviewServer[] | null>(null);
	const [port, setPort] = useState<number>();
	const [path, setPath] = useState("/");
	const [src, setSrc] = useState<string>();
	const [error, setError] = useState<string>();
	const [narrow, setNarrow] = useState(false);
	const asked = useRef(0);

	const show = useCallback(async (p: number, at: string) => {
		const n = ++asked.current;
		setPort(p);
		setError(undefined);
		try {
			const r = await api.post<{ url: string }>("/api/preview", { port: p, path: at });
			if (n === asked.current) setSrc(r.url);
		} catch (e) {
			if (n !== asked.current) return;
			setSrc(undefined);
			setError((e as Error).message);
		}
	}, []);

	/** `auto` opens the only server found; when the user came back to choose, it does not. */
	const find = useCallback(async (auto: boolean) => {
		setServers(null);
		setError(undefined);
		try {
			const r = await api.get<{ servers: PreviewServer[] }>(`/api/sessions/${sessionKey}/servers`);
			setServers(r.servers);
			if (auto && r.servers.length === 1) void show(r.servers[0]!.port, "/");
		} catch (e) {
			setServers([]);
			setError((e as Error).message);
		}
	}, [sessionKey, show]);

	useEffect(() => {
		void find(true);
		return () => void asked.current++;
	}, [find]);

	const at = path.startsWith("/") ? path : `/${path}`;

	function choose(p: number) {
		setPath("/");
		void show(p, "/");
	}

	async function popOut() {
		if (!port) return;
		// On the computer itself the server can be opened directly.
		if (LOOPBACK.test(location.hostname)) return void window.open(`http://localhost:${port}${at}`, "_blank", "noopener");
		// Opened before the request: browsers block windows that do not follow a tap at once.
		const w = window.open("", "_blank");
		try {
			const { url } = await api.post<{ url: string }>("/api/preview", { port, path: at });
			if (w) {
				w.opener = null;
				w.location.href = url;
			}
		} catch (e) {
			w?.close();
			setError((e as Error).message);
		}
	}

	return (
		<section aria-label="Preview" className={`safe-top fixed inset-0 z-40 flex min-w-0 flex-col bg-bg ${pane ? "" : "lg:static lg:z-auto lg:w-1/2 lg:flex-none lg:border-l lg:border-line"}`}>
			<div className="flex min-h-14 flex-none items-center gap-1 border-b border-line px-2">
				{port ? (
					<form
						className="flex min-w-0 flex-1 items-center gap-1"
						onSubmit={(e: FormEvent) => {
							e.preventDefault();
							void show(port, at);
						}}
					>
						<Button small onClick={() => (asked.current++, setPort(undefined), setSrc(undefined), void find(false))}>
							:{port}
						</Button>
						<input
							aria-label="Page on this server"
							value={path}
							onChange={(e) => setPath(e.target.value)}
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							enterKeyHint="go"
							className="min-h-10 min-w-0 flex-1 rounded-full bg-sunken px-3 font-mono text-[16px] md:min-h-9 md:text-[13px]"
						/>
						<IconButton label="Reload the page" onClick={() => void show(port, at)}>
							<Reload size={18} />
						</IconButton>
						<IconButton label={narrow ? "Full width" : "Phone width"} onClick={() => setNarrow(!narrow)} active={narrow} className="max-sm:hidden">
							<Phone size={18} />
						</IconButton>
						{canPopOut && (
							<IconButton label="Open in a new tab" onClick={() => void popOut()}>
								<External size={18} />
							</IconButton>
						)}
					</form>
				) : (
					<h2 className="flex-1 px-2 font-semibold">Preview</h2>
				)}
				<IconButton label="Close the preview" onClick={onClose}>
					<Close />
				</IconButton>
			</div>

			{port && src ? (
				<div className="flex min-h-0 flex-1 justify-center bg-sunken">
					{/* A new frame per address: a reload is a fresh start, with no entry in the back history. */}
					<iframe
						key={src}
						src={src}
						title={`App on port ${port}`}
						sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
						referrerPolicy="no-referrer"
						className={`h-full w-full border-0 bg-white ${narrow ? "max-w-[390px]" : ""}`}
					/>
				</div>
			) : (
				<div className="safe-bottom flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
					{error && (
						<p role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-[14px] text-bad">
							{error}
						</p>
					)}
					{port ? (
						!error && <p className="text-muted">Opening…</p>
					) : (
						<Choose servers={servers} onChoose={choose} onRefresh={() => void find(false)} />
					)}
				</div>
			)}
		</section>
	);
}

function Choose({ servers, onChoose, onRefresh }: { servers: PreviewServer[] | null; onChoose: (port: number) => void; onRefresh: () => void }) {
	const [text, setText] = useState("");
	const typed = Number(text);
	return (
		<>
			{!servers ? (
				<p className="text-muted" role="status">
					Looking for servers…
				</p>
			) : servers.length ? (
				<ul className="flex flex-col gap-2">
					{servers.map((s) => (
						<li key={s.port}>
							<button type="button" onClick={() => onChoose(s.port)} className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-sunken px-3 py-2 text-left hover:bg-line">
								<span className="flex-none font-semibold tabular-nums">:{s.port}</span>
								<span className="min-w-0 truncate font-mono text-[13px] text-muted">{s.command}</span>
							</button>
						</li>
					))}
				</ul>
			) : (
				<p className="text-muted">No running server found for this session. Ask the agent to start the app, then look again.</p>
			)}
			<form
				className="flex flex-wrap items-center gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					if (typed) onChoose(typed);
				}}
			>
				<input
					aria-label="Port"
					placeholder="Port, e.g. 5173"
					inputMode="numeric"
					value={text}
					onChange={(e) => setText(e.target.value.replace(/\D/g, "").slice(0, 5))}
					className="min-h-11 w-40 rounded-full bg-sunken px-4 text-[16px] md:min-h-9 md:text-[14px]"
				/>
				<Button type="submit" disabled={!typed}>
					Open
				</Button>
				<Button kind="plain" onClick={onRefresh} disabled={!servers}>
					Look again
				</Button>
			</form>
		</>
	);
}
