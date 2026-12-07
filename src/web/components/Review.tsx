// Review: what changed, staged and not, hunk by hunk. Stage, unstage or revert a hunk or a file,
// comment on lines (the comments go to the agent as one message), commit with a suggested
// message, push, and open a pull / merge request.
import { useEffect, useMemo, useState } from "react";
import type { RepoInfo, ReviewFile, ReviewHunk } from "../../shared/protocol.ts";
import { sendPrompt } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { toast } from "../lib/store.ts";
import { Chevron, External } from "./Icons.tsx";
import { Button, Sheet } from "./ui.tsx";

type Comment = { file: string; line: number; code: string; text: string };
type PR = { url: string; number: number; title: string; state: string };

const mono = "font-mono text-[12.5px] leading-[1.55]";

/** A destructive action asks once more in place, for four seconds. */
function ConfirmButton({ label, confirm, onConfirm, disabled }: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
	const [armed, setArmed] = useState(false);
	useEffect(() => {
		if (!armed) return;
		const t = setTimeout(() => setArmed(false), 4000);
		return () => clearTimeout(t);
	}, [armed]);
	return (
		<button
			type="button"
			disabled={disabled}
			onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}
			className={`min-h-9 rounded-lg px-2.5 text-[13px] font-medium ${armed ? "bg-bad text-white" : "text-bad hover:bg-[var(--bad-soft)]"}`}
		>
			{armed ? confirm : label}
		</button>
	);
}

const small = "min-h-9 rounded-lg px-2.5 text-[13px] font-medium hover:bg-sunken disabled:opacity-40";

function Hunk({ file, hunk, staged, untracked, disabled, act, comments, onComment }: { file: string; hunk: ReviewHunk; staged: boolean; untracked: boolean; disabled: boolean; act: (a: "stage" | "unstage" | "revert") => void; comments: Comment[]; onComment: (c: Comment) => void }) {
	const [draft, setDraft] = useState<{ line: number; code: string; text: string } | null>(null);
	return (
		<div className="overflow-hidden rounded-lg border border-line">
			<div className="flex flex-wrap items-center gap-1 bg-sunken px-2 py-1">
				<span className={`min-w-0 flex-1 truncate ${mono} text-faint`}>{hunk.header}</span>
				{!untracked && (
					<>
						<button type="button" disabled={disabled} onClick={() => act(staged ? "unstage" : "stage")} className={small}>
							{staged ? "Unstage" : "Stage"}
						</button>
						{!staged && <ConfirmButton label="Revert" confirm="Revert this change" disabled={disabled} onConfirm={() => act("revert")} />}
					</>
				)}
			</div>
			<div className={`max-h-[60dvh] overflow-auto py-1 ${mono}`}>
				{hunk.lines.map((l, i) => {
					const n = l.new ?? l.old ?? 0;
					const mine = comments.filter((c) => c.file === file && c.line === n && l.t !== "del");
					return (
						<div key={i}>
							<button
								type="button"
								onClick={() => l.t !== "del" && setDraft({ line: n, code: l.s, text: "" })}
								aria-label={l.t === "del" ? undefined : `Comment on line ${n}`}
								className={`flex w-full text-left whitespace-pre-wrap break-all ${l.t === "add" ? "bg-[var(--diff-add)] text-[var(--diff-add-fg)]" : l.t === "del" ? "bg-[var(--diff-del)] text-[var(--diff-del-fg)]" : "text-muted"} ${l.t !== "del" ? "hover:outline hover:outline-1 hover:outline-brand" : "cursor-default"}`}
							>
								<span aria-hidden="true" className="w-11 flex-none pr-2 text-right text-faint select-none tabular-nums">
									{l.t === "del" ? "" : n}
								</span>
								<span aria-hidden="true" className="w-4 flex-none select-none">
									{l.t === "add" ? "+" : l.t === "del" ? "−" : " "}
								</span>
								<span className="min-w-0 flex-1 pr-2">{l.s || " "}</span>
							</button>
							{mine.map((c, j) => (
								<p key={j} className="ml-11 border-l-2 border-brand bg-brand-soft px-2 py-1 font-sans text-[13px] text-fg">
									{c.text}
								</p>
							))}
							{draft && draft.line === n && l.t !== "del" && (
								<form
									className="ml-11 flex flex-col gap-1.5 border-l-2 border-brand bg-surface p-2 font-sans"
									onSubmit={(e) => {
										e.preventDefault();
										if (!draft.text.trim()) return;
										onComment({ file, line: draft.line, code: draft.code, text: draft.text.trim() });
										setDraft(null);
									}}
								>
									<label className="sr-only" htmlFor={`c-${hunk.id}-${n}`}>
										Comment on line {n}
									</label>
									<textarea id={`c-${hunk.id}-${n}`} autoFocus rows={2} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} placeholder="What should the agent change here?" className="min-h-16 rounded-lg border border-line bg-bg px-2 py-1.5 text-[14px] outline-none focus:border-brand" />
									<div className="flex gap-2">
										<Button kind="primary" type="submit" disabled={!draft.text.trim()}>
											Add comment
										</Button>
										<Button onClick={() => setDraft(null)}>Cancel</Button>
									</div>
								</form>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);
}

function FileRow({ f, staged, disabled, open, toggle, onFile, onHunk, comments, onComment }: { f: ReviewFile; staged: boolean; disabled: boolean; open: boolean; toggle: () => void; onFile: (a: "stage" | "unstage" | "revert") => void; onHunk: (h: ReviewHunk, a: "stage" | "unstage" | "revert") => void; comments: Comment[]; onComment: (c: Comment) => void }) {
	const hunks = staged ? f.staged : f.unstaged;
	const untracked = f.status === "untracked";
	let add = 0;
	let del = 0;
	for (const h of hunks) for (const l of h.lines) l.t === "add" ? add++ : l.t === "del" && del++;
	const badge = untracked ? "New" : f.status === "added" ? "A" : f.status === "deleted" ? "D" : "M";
	return (
		<li className="flex flex-col gap-1.5">
			<div className="flex items-center gap-1">
				<button type="button" aria-expanded={open} onClick={toggle} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 text-left hover:bg-sunken">
					<Chevron size={15} className={`flex-none text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
					<span className={`w-8 flex-none text-center font-mono text-[12px] font-semibold ${f.status === "deleted" ? "text-bad" : badge === "M" ? "text-warn" : "text-ok"}`}>{badge}</span>
					<span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={f.path}>
						{f.path}
					</span>
					<span className="flex-none font-mono text-[12px] tabular-nums">
						{!!add && <span className="text-[var(--diff-add-fg)]">+{add} </span>}
						{!!del && <span className="text-[var(--diff-del-fg)]">−{del}</span>}
					</span>
				</button>
				<button type="button" disabled={disabled} onClick={() => onFile(staged ? "unstage" : "stage")} className={small}>
					{staged ? "Unstage" : "Stage"}
				</button>
				{!staged && <ConfirmButton label={untracked ? "Delete" : "Revert"} confirm={untracked ? "Delete file" : "Revert file"} disabled={disabled} onConfirm={() => onFile("revert")} />}
			</div>
			{open && (
				<div className="flex flex-col gap-2 pl-2">
					{f.binary && !hunks.length ? <p className="px-2 text-[13px] text-muted">Binary file.</p> : hunks.map((h) => <Hunk key={h.id} file={f.path} hunk={h} staged={staged} untracked={untracked} disabled={disabled} act={(a) => onHunk(h, a)} comments={comments} onComment={onComment} />)}
					{!f.binary && !hunks.length && <p className="px-2 text-[13px] text-muted">Too large or unreadable to show.</p>}
				</div>
			)}
		</li>
	);
}

export function ReviewSheet({ sessionKey, busy, onClose, onRepo }: { sessionKey: string; busy: boolean; onClose: () => void; onRepo: (r: RepoInfo) => void }) {
	const [files, setFiles] = useState<ReviewFile[] | null>(null);
	const [repo, setRepo] = useState<RepoInfo>();
	const [error, setError] = useState<string>();
	const [working, setWorking] = useState(false);
	const [open, setOpen] = useState<Record<string, boolean>>({});
	const [comments, setComments] = useState<Comment[]>([]);
	const [message, setMessage] = useState("");
	const [suggesting, setSuggesting] = useState(false);
	const [pr, setPr] = useState<PR | null | undefined>(undefined);
	const [prForm, setPrForm] = useState<{ title: string; body: string } | null>(null);

	const load = () =>
		api.get<{ repo: RepoInfo; files: ReviewFile[] }>(`/api/sessions/${sessionKey}/review`).then(
			(r) => {
				setFiles(r.files);
				setRepo(r.repo);
				// Few files: open them all; many: let the reader pick.
				if (r.files.length <= 4) setOpen(Object.fromEntries(r.files.map((f) => [f.path, true])));
			},
			(e) => setError((e as Error).message),
		);
	useEffect(() => {
		void load();
		void api.get<{ pr?: PR }>(`/api/sessions/${sessionKey}/review/pr`).then((r) => setPr(r.pr ?? null), () => setPr(null));
	}, [sessionKey]); // eslint-disable-line react-hooks/exhaustive-deps

	async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
		setWorking(true);
		setError(undefined);
		try {
			return await fn();
		} catch (e) {
			setError((e as Error).message);
			await load();
		} finally {
			setWorking(false);
		}
	}
	const post = (p: string, body: unknown = {}) => run(async () => (await api.post<{ files?: ReviewFile[]; repo?: RepoInfo }>(`/api/sessions/${sessionKey}/review/${p}`, body)));
	const applyResult = (r?: { files?: ReviewFile[]; repo?: RepoInfo }) => {
		if (r?.files) setFiles(r.files);
		if (r?.repo) (setRepo(r.repo), onRepo(r.repo));
	};

	const staged = useMemo(() => (files ?? []).filter((f) => f.staged.length || (f.status === "added" && !f.unstaged.length)), [files]);
	const unstaged = useMemo(() => (files ?? []).filter((f) => f.unstaged.length || f.status === "untracked" || (f.binary && !f.staged.length)), [files]);
	const disabled = busy || working;

	const section = (title: string, list: ReviewFile[], isStaged: boolean) =>
		list.length > 0 && (
			<section className="flex flex-col gap-1">
				<h3 className="px-2 pt-1 text-[13px] font-medium text-muted">
					{title} <span className="tabular-nums">({list.length})</span>
				</h3>
				<ul className="flex flex-col gap-1">
					{list.map((f) => (
						<FileRow
							key={`${isStaged}-${f.path}`}
							f={f}
							staged={isStaged}
							disabled={disabled}
							open={!!open[f.path]}
							toggle={() => setOpen({ ...open, [f.path]: !open[f.path] })}
							onFile={(a) => void post("file", { file: f.path, action: a }).then(applyResult)}
							onHunk={(h, a) => void post("hunk", { file: f.path, id: h.id, action: a }).then(applyResult)}
							comments={comments}
							onComment={(c) => setComments([...comments, c])}
						/>
					))}
				</ul>
			</section>
		);

	async function sendComments() {
		const text = `Review comments on the current changes:\n\n${comments.map((c) => `\`${c.file}\` line ${c.line}:\n> ${c.code.trim() || "(empty line)"}\n\n${c.text}`).join("\n\n")}`;
		if (await sendPrompt(sessionKey, text, [])) {
			toast(`Sent ${comments.length} comment${comments.length === 1 ? "" : "s"} to the agent.`);
			setComments([]);
			onClose();
		}
	}

	return (
		<Sheet title="Review" onClose={onClose} wide>
			{error && <p role="alert" className="mb-3 text-bad">{error}</p>}
			{!files ? (
				!error && <p className="text-muted">Loading…</p>
			) : (
				<div className="flex flex-col gap-4">
					{repo && (
						<p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
							<span className="font-mono text-fg">{repo.branch ?? "detached"}</span>
							{repo.upstream ? <span>tracks {repo.upstream}</span> : <span>not pushed yet</span>}
							{!!repo.ahead && <span className="tabular-nums">↑{repo.ahead} to push</span>}
							{!!repo.behind && <span className="tabular-nums">↓{repo.behind} behind</span>}
						</p>
					)}
					{busy && <p className="rounded-lg bg-sunken px-3 py-2 text-[14px] text-muted">The agent is working; changes wait until it finishes. You can still read and comment.</p>}
					{!files.length && <p className="text-muted">No changes against the last commit.</p>}
					{section("Staged", staged, true)}
					{section("Changes", unstaged, false)}

					{comments.length > 0 && (
						<div className="flex items-center gap-2 rounded-xl bg-brand-soft px-3 py-2">
							<span className="flex-1 text-[14px]">
								{comments.length} comment{comments.length === 1 ? "" : "s"} for the agent
							</span>
							<Button onClick={() => setComments([])}>Discard</Button>
							<Button kind="primary" disabled={busy} onClick={() => void sendComments()}>
								Send
							</Button>
						</div>
					)}

					{files.length > 0 && (
						<form
							className="flex flex-col gap-2 border-t border-line pt-4"
							onSubmit={(e) => {
								e.preventDefault();
							}}
						>
							<div className="flex items-center justify-between gap-2">
								<label htmlFor="commit-msg" className="text-[13px] font-medium text-muted">
									Commit message
								</label>
								<button
									type="button"
									disabled={suggesting}
									onClick={async () => {
										setSuggesting(true);
										try {
											setMessage((await api.post<{ message: string }>(`/api/sessions/${sessionKey}/review/suggest`)).message);
										} catch (e) {
											toast((e as Error).message, "error");
										}
										setSuggesting(false);
									}}
									className={`${small} text-brand`}
								>
									{suggesting ? "Writing…" : "Suggest"}
								</button>
							</div>
							<textarea id="commit-msg" value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder="What changed and why" className="rounded-xl border border-line bg-bg px-3 py-2 text-[15px] outline-none focus:border-brand" />
							<div className="flex flex-wrap gap-2">
								{!staged.length && unstaged.length > 0 && (
									<Button disabled={disabled} onClick={() => void post("stage-all").then(applyResult)}>
										Stage all
									</Button>
								)}
								<Button kind="primary" disabled={disabled || !message.trim() || !staged.length} onClick={() => void post("commit", { message, push: false }).then((r) => r && (applyResult(r), setMessage(""), toast("Committed.")))}>
									Commit
								</Button>
								<Button disabled={disabled || !message.trim() || !staged.length} onClick={() => void post("commit", { message, push: true }).then((r) => r && (applyResult(r), setMessage(""), toast("Committed and pushed.")))}>
									Commit and push
								</Button>
							</div>
						</form>
					)}

					{repo && (!!repo.ahead || !repo.upstream) && !files.length && (
						<Button disabled={disabled} onClick={() => void post("push").then((r) => r && (applyResult(r), toast("Pushed.")))}>
							Push {repo.branch}
						</Button>
					)}

					{pr ? (
						<a href={pr.url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-2 rounded-xl bg-sunken px-3 text-[14px] hover:bg-brand-soft">
							<External size={16} />
							<span className="min-w-0 flex-1 truncate">
								#{pr.number} {pr.title}
							</span>
							<span className="text-[12px] text-muted">{pr.state}</span>
						</a>
					) : pr === null && repo?.remote?.forge ? (
						prForm ? (
							<form
								className="flex flex-col gap-2 rounded-xl border border-line p-3"
								onSubmit={(e) => {
									e.preventDefault();
									void run(async () => {
										const r = await api.post<{ pr: PR; repo: RepoInfo }>(`/api/sessions/${sessionKey}/review/pr`, prForm);
										setPr(r.pr);
										setPrForm(null);
										applyResult(r);
										toast(`Opened #${r.pr.number}.`);
									});
								}}
							>
								<label htmlFor="pr-title" className="text-[13px] font-medium text-muted">
									Title
								</label>
								<input id="pr-title" value={prForm.title} onChange={(e) => setPrForm({ ...prForm, title: e.target.value })} className="min-h-11 rounded-xl border border-line bg-bg px-3 text-[15px] outline-none focus:border-brand" />
								<label htmlFor="pr-body" className="text-[13px] font-medium text-muted">
									Description
								</label>
								<textarea id="pr-body" rows={4} value={prForm.body} onChange={(e) => setPrForm({ ...prForm, body: e.target.value })} className="rounded-xl border border-line bg-bg px-3 py-2 text-[15px] outline-none focus:border-brand" />
								<p className="text-[13px] text-muted">Pushes {repo.branch} first{repo.worktree ? `, then asks to merge it into ${repo.worktree.base}` : ""}.</p>
								<div className="flex gap-2">
									<Button kind="primary" type="submit" disabled={disabled || !prForm.title.trim()}>
										{repo.remote.forge === "gitlab" ? "Open merge request" : "Open pull request"}
									</Button>
									<Button onClick={() => setPrForm(null)}>Cancel</Button>
								</div>
							</form>
						) : (
							<Button disabled={disabled || !repo.branch} onClick={() => setPrForm({ title: message.split("\n")[0] ?? "", body: "" })}>
								{repo.remote.forge === "gitlab" ? "Create merge request" : "Create pull request"}
							</Button>
						)
					) : null}
				</div>
			)}
		</Sheet>
	);
}
