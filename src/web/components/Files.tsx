// The session folder's files: browse, search, read (code highlighted, Markdown previewed, images
// shown), edit and save, and mention a file or a line in the composer (`@path`, `path:line`).
import { useEffect, useMemo, useRef, useState } from "react";
import type { FileEntry, FileView } from "../../shared/protocol.ts";
import { api } from "../lib/api.ts";
import { highlightIn, renderMarkdown } from "../lib/markdown.ts";
import { setState, toast } from "../lib/store.ts";
import { Back, FileText, Folder, Search } from "./Icons.tsx";
import { Button, Sheet } from "./ui.tsx";

const size = (n?: number) => (n === undefined ? "" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

const LANG: Record<string, string> = { ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", json: "json", md: "markdown", css: "css", html: "xml", xml: "xml", svg: "xml", py: "python", rs: "rust", go: "go", java: "java", kt: "kotlin", swift: "swift", rb: "ruby", php: "php", sh: "bash", bash: "bash", ps1: "powershell", yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", sql: "sql", c: "c", h: "c", cpp: "cpp", cs: "csharp", dart: "dart", lua: "lua" };

function Viewer({ sessionKey, path, onBack, onMention }: { sessionKey: string; path: string; onBack: () => void; onMention: (text: string) => void }) {
	const [file, setFile] = useState<FileView | null>(null);
	const [error, setError] = useState<string>();
	const [editing, setEditing] = useState<string | null>(null);
	const [preview, setPreview] = useState(path.toLowerCase().endsWith(".md"));
	const [saving, setSaving] = useState(false);
	const code = useRef<HTMLDivElement>(null);
	const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();

	const load = () => {
		setError(undefined);
		api.get<FileView>(`/api/sessions/${sessionKey}/fs/file?path=${encodeURIComponent(path)}`).then(setFile, (e) => setError((e as Error).message));
	};
	useEffect(load, [sessionKey, path]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (code.current && file?.kind === "text" && editing === null && !preview) highlightIn(code.current);
	}, [file, editing, preview]);

	const lines = useMemo(() => (file?.kind === "text" ? file.text.replace(/\n$/, "").split("\n").length : 0), [file]);

	async function save() {
		if (editing === null || file?.kind !== "text") return;
		setSaving(true);
		try {
			const r = await api.post<{ mtime: number }>(`/api/sessions/${sessionKey}/fs/file`, { path, text: editing, mtime: file.mtime });
			setFile({ ...file, text: editing, mtime: r.mtime, size: new Blob([editing]).size });
			setEditing(null);
			toast("Saved.");
		} catch (e) {
			setError((e as Error).message);
		}
		setSaving(false);
	}

	return (
		<div className="flex min-h-0 flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<button type="button" onClick={onBack} aria-label="Back to the folder" className="flex h-9 w-9 flex-none items-center justify-center rounded-lg text-muted hover:bg-sunken hover:text-fg">
					<Back size={20} />
				</button>
				<span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={path}>
					{path}
				</span>
				<span className="text-[12px] text-faint tabular-nums">{size(file?.size)}</span>
			</div>
			<div className="flex flex-wrap gap-1.5">
				<Button small onClick={() => onMention(`@${path}`)}>Mention in chat</Button>
				{file?.kind === "text" && editing === null && <Button small onClick={() => setEditing(file.text)}>Edit</Button>}
				{file?.kind === "text" && ext === "md" && editing === null && <Button small onClick={() => setPreview(!preview)}>{preview ? "Source" : "Preview"}</Button>}
				{editing !== null && (
					<>
						<Button small kind="primary" disabled={saving} onClick={() => void save()}>
							{saving ? "Saving…" : "Save"}
						</Button>
						<Button small onClick={() => (setEditing(null), setError(undefined))}>Cancel</Button>
					</>
				)}
			</div>
			{error && (
				<p role="alert" className="text-bad">
					{error}{" "}
					<button type="button" className="underline" onClick={load}>
						Reload
					</button>
				</p>
			)}
			{!file ? (
				!error && <p className="text-muted">Loading…</p>
			) : file.kind === "image" ? (
				<img src={file.url} alt={path} className="max-h-[70dvh] max-w-full self-start rounded-lg border border-line object-contain" />
			) : file.kind === "binary" ? (
				<p className="text-muted">{file.tooLarge ? "This file is over 1 MB; open it in the terminal or an editor." : "A binary file."}</p>
			) : editing !== null ? (
				<textarea
					aria-label={`Edit ${path}`}
					value={editing}
					onChange={(e) => setEditing(e.target.value)}
					spellCheck={false}
					autoCapitalize="off"
					autoCorrect="off"
					className="min-h-[55dvh] w-full resize-y rounded-lg border border-line bg-[var(--code-bg)] p-3 font-mono text-[13px] leading-[1.55] outline-none focus:border-brand"
				/>
			) : preview ? (
				<div className="md rounded-lg border border-line p-4" dangerouslySetInnerHTML={{ __html: renderMarkdown(file.text) }} />
			) : (
				<div ref={code} className="flex max-h-[65dvh] overflow-auto rounded-lg bg-[var(--code-bg)] font-mono text-[13px] leading-[1.55]">
					{/* Tap a line number to mention that line: path:line. */}
					<div className="sticky left-0 flex flex-none flex-col bg-[var(--code-bg)] py-3 pl-2 text-right" aria-label="Line numbers">
						{Array.from({ length: Math.min(lines, 5000) }, (_, i) => (
							<button key={i} type="button" tabIndex={-1} onClick={() => onMention(`${path}:${i + 1}`)} className="px-2 text-faint tabular-nums hover:text-brand" title={`Mention line ${i + 1}`}>
								{i + 1}
							</button>
						))}
					</div>
					<pre className="m-0 min-w-0 flex-1 py-3 pr-4">
						<code className={LANG[ext] ? `language-${LANG[ext]}` : "nohighlight"}>{file.text}</code>
					</pre>
				</div>
			)}
		</div>
	);
}

export function FilesSheet({ sessionKey, onClose }: { sessionKey: string; onClose: () => void }) {
	const [dir, setDir] = useState("");
	const [entries, setEntries] = useState<FileEntry[] | null>(null);
	const [error, setError] = useState<string>();
	const [open, setOpen] = useState<string>();
	const [q, setQ] = useState("");
	const [hits, setHits] = useState<string[] | null>(null);

	useEffect(() => {
		setEntries(null);
		api.get<{ entries: FileEntry[] }>(`/api/sessions/${sessionKey}/fs?path=${encodeURIComponent(dir)}`).then(
			(r) => setEntries(r.entries),
			(e) => setError((e as Error).message),
		);
	}, [sessionKey, dir]);

	useEffect(() => {
		if (!q.trim()) return setHits(null);
		const t = setTimeout(() => void api.get<{ files: string[] }>(`/api/sessions/${sessionKey}/files?q=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.files), () => setHits([])), 150);
		return () => clearTimeout(t);
	}, [q, sessionKey]);

	const mention = (text: string) => {
		setState({ insert: { key: sessionKey, text } });
		onClose();
	};
	const crumbs = dir ? dir.split("/") : [];
	const row = "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-sunken";

	return (
		<Sheet title="Files" onClose={onClose} wide>
			{open ? (
				<Viewer sessionKey={sessionKey} path={open} onBack={() => setOpen(undefined)} onMention={mention} />
			) : (
				<div className="flex flex-col gap-2">
					<label className="flex items-center gap-2 rounded-xl bg-sunken px-3 focus-within:ring-2 focus-within:ring-brand">
						<Search size={17} className="text-faint" />
						<span className="sr-only">Find a file</span>
						<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a file" className="min-h-10 w-full bg-transparent text-[16px] outline-none placeholder:text-faint" />
					</label>
					{hits ? (
						<ul className="flex flex-col">
							{hits.length ? (
								hits.map((f) => (
									<li key={f}>
										<button type="button" onClick={() => setOpen(f)} className={row}>
											<FileText size={17} className="flex-none text-faint" />
											<span className="min-w-0 flex-1 truncate font-mono text-[13px]">{f}</span>
										</button>
									</li>
								))
							) : (
								<li className="px-2 text-muted">No file matches.</li>
							)}
						</ul>
					) : (
						<>
							<nav aria-label="Folder" className="flex flex-wrap items-center gap-1 text-[14px]">
								<button type="button" onClick={() => setDir("")} className="min-h-9 rounded-lg px-2 font-medium hover:bg-sunken">
									Session folder
								</button>
								{crumbs.map((c, i) => (
									<span key={i} className="flex items-center gap-1">
										<span className="text-faint">/</span>
										<button type="button" onClick={() => setDir(crumbs.slice(0, i + 1).join("/"))} className="min-h-9 rounded-lg px-2 font-mono text-[13px] hover:bg-sunken">
											{c}
										</button>
									</span>
								))}
							</nav>
							{error && <p role="alert" className="text-bad">{error}</p>}
							{!entries ? (
								!error && <p className="text-muted">Loading…</p>
							) : (
								<ul className="flex flex-col">
									{entries.map((e) => (
										<li key={e.name}>
											<button type="button" onClick={() => (e.dir ? setDir(dir ? `${dir}/${e.name}` : e.name) : setOpen(dir ? `${dir}/${e.name}` : e.name))} className={row}>
												{e.dir ? <Folder size={18} className="flex-none text-brand" /> : <FileText size={17} className="flex-none text-faint" />}
												<span className="min-w-0 flex-1 truncate text-[14px]">{e.name}</span>
												{!e.dir && <span className="flex-none text-[12px] text-faint tabular-nums">{size(e.size)}</span>}
											</button>
										</li>
									))}
									{!entries.length && <li className="px-2 text-muted">Empty folder.</li>}
								</ul>
							)}
						</>
					)}
				</div>
			)}
		</Sheet>
	);
}
