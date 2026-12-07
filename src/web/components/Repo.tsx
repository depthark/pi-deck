// Repositories: the picker for where a session runs, the repo bar under the composer (repo, branch,
// publish to GitHub or GitLab) and the GitHub and GitLab connections in Settings.
import { useEffect, useRef, useState } from "react";
import type { ForgeId, ForgeStatus, LocalRepo, RemoteOwner, RemoteProject, RepoInfo, SessionTarget } from "../../shared/protocol.ts";
import { connectForge, createSession, disconnectForge, FORGE_IDS, FORGE_LABEL, loadForges, loadStatus } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { folder } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { toast, useStore } from "../lib/store.ts";
import { ReviewSheet } from "./Review.tsx";
import { Branch, Check, Copy, Diff, External, Folder, Layers, Plus, Repo, Search, Upload } from "./Icons.tsx";
import { Button, Row, Section, Segmented, Sheet } from "./ui.tsx";

export type Choice = SessionTarget & { label: string; cloned?: boolean };

const field = "min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-[15px] outline-none focus:border-brand";

function sameChoice(a: Choice | undefined, b: Choice): boolean {
	if (!a || a.kind !== b.kind) return false;
	if (a.kind === "remote" && b.kind === "remote") return a.forge === b.forge && a.id === b.id;
	if (a.kind === "folder" && b.kind === "folder") return a.path.toLowerCase() === b.path.toLowerCase();
	return a.kind === "new";
}

function Option({ selected, onPick, icon, title, detail, badge }: { selected: boolean; onPick: () => void; icon: React.ReactNode; title: string; detail?: string; badge?: string }) {
	return (
		<li>
			<button type="button" aria-pressed={selected} onClick={onPick} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-1.5 text-left ${selected ? "bg-brand-soft" : "hover:bg-sunken"}`}>
				<span className={`flex-none ${selected ? "text-brand" : "text-faint"}`}>{icon}</span>
				<span className="min-w-0 flex-1">
					<span className="block truncate font-medium">{title}</span>
					{detail && <span className="block truncate text-[13px] text-muted">{detail}</span>}
				</span>
				{badge && <span className="flex-none rounded-full bg-sunken px-2 py-0.5 text-[12px] text-muted">{badge}</span>}
				{selected && <Check size={18} className="flex-none text-brand" />}
			</button>
		</li>
	);
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<section>
			<h3 className="px-3 pt-3 pb-1 text-[13px] font-medium text-muted">{title}</h3>
			<ul className="flex flex-col">{children}</ul>
		</section>
	);
}

/** GitHub and GitLab connections, loaded once per mount when the store has none yet. */
function useForges(): Partial<Record<ForgeId, ForgeStatus>> {
	const forges = useStore((s) => s.forges);
	useEffect(() => {
		if (FORGE_IDS.some((id) => !forges[id])) void loadForges().catch(() => {});
	}, []); // eslint-disable-line react-hooks/exhaustive-deps
	return forges;
}

const connectedForges = (forges: Partial<Record<ForgeId, ForgeStatus>>) => FORGE_IDS.filter((id) => forges[id]?.connected);

/** GitHub and GitLab repositories, local repositories, recent folders, a new local project or any folder. */
export function RepoPicker({ value, onChange }: { value?: Choice; onChange: (c: Choice) => void }) {
	const recent = useStore((s) => s.recentCwds);
	const forges = useForges();
	const linked = connectedForges(forges);
	const [q, setQ] = useState("");
	const [data, setData] = useState<{ workspace: string; local: LocalRepo[]; projects: RemoteProject[]; errors: Partial<Record<ForgeId, string>> } | null>(null);
	const [newName, setNewName] = useState(value?.kind === "new" ? value.name : "");
	const [other, setOther] = useState("");

	useEffect(() => {
		let stale = false;
		const t = setTimeout(
			() =>
				void api
					.get<typeof data & {}>(`/api/git/repos${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`)
					.then((r) => !stale && setData(r))
					.catch((e) => !stale && toast((e as Error).message, "error")),
			q ? 250 : 0,
		);
		return () => {
			stale = true;
			clearTimeout(t);
		};
	}, [q, linked.join()]); // eslint-disable-line react-hooks/exhaustive-deps

	const needle = q.trim().toLowerCase();
	const recentDirs = recent.filter((c) => !needle || c.toLowerCase().includes(needle)).slice(0, 5);
	const shown = new Set(recentDirs.map((c) => c.toLowerCase()));
	const local = (data?.local ?? []).filter((r) => !shown.has(r.path.toLowerCase()));

	return (
		<div className="flex flex-col gap-2">
			<label className="flex items-center gap-2 rounded-xl bg-sunken px-3 focus-within:ring-2 focus-within:ring-brand">
				<Search size={17} className="text-faint" />
				<span className="sr-only">Search repositories</span>
				<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={linked.length ? `Search ${linked.map((id) => FORGE_LABEL[id]).join(", ")} and local repositories` : "Search local repositories"} className="min-h-10 w-full bg-transparent text-[16px] outline-none placeholder:text-faint" />
			</label>

			<div className="-mx-2 max-h-[46dvh] overflow-y-auto">
				<Group title="New">
					<li className="flex items-center gap-3 px-3 py-1.5">
						<Plus size={20} className={`flex-none ${value?.kind === "new" ? "text-brand" : "text-faint"}`} />
						<label htmlFor="new-project" className="sr-only">
							New local project name
						</label>
						<input
							id="new-project"
							value={newName}
							onChange={(e) => {
								setNewName(e.target.value);
								onChange({ kind: "new", name: e.target.value, label: e.target.value });
							}}
							onFocus={() => newName && onChange({ kind: "new", name: newName, label: newName })}
							placeholder="New local project, type a name"
							spellCheck={false}
							className={`min-h-10 flex-1 rounded-lg border bg-bg px-2.5 text-[15px] outline-none focus:border-brand ${value?.kind === "new" ? "border-brand" : "border-line"}`}
						/>
					</li>
				</Group>

				{recentDirs.length > 0 && (
					<Group title="Recent">
						{recentDirs.map((c) => {
							const ch: Choice = { kind: "folder", path: c, label: folder(c) };
							return <Option key={c} selected={sameChoice(value, ch)} onPick={() => onChange(ch)} icon={<Folder />} title={folder(c)} detail={c} />;
						})}
					</Group>
				)}

				{linked.map((id) => {
					const list = data?.projects.filter((p) => p.forge === id);
					const error = data?.errors[id];
					return (
						<Group key={id} title={`${FORGE_LABEL[id]} · ${forges[id]?.user?.username ?? ""}`}>
							{error ? (
								<li className="px-3 py-2 text-[14px] text-bad">{error}</li>
							) : !list ? (
								<li className="px-3 py-2 text-[14px] text-muted">Loading repositories…</li>
							) : list.length ? (
								list.map((p) => {
									const ch: Choice = { kind: "remote", forge: id, id: p.id, label: p.name, cloned: !!p.local };
									return <Option key={p.id} selected={sameChoice(value, ch)} onPick={() => onChange(ch)} icon={<Repo />} title={p.name} detail={p.pathWithNamespace} badge={p.local ? "cloned" : undefined} />;
								})
							) : (
								<li className="px-3 py-2 text-[14px] text-muted">{needle ? `No ${FORGE_LABEL[id]} repository matches.` : `No ${FORGE_LABEL[id]} repositories yet.`}</li>
							)}
						</Group>
					);
				})}
				{!linked.length && (
					<Group title="GitHub and GitLab">
						<li className="flex items-center justify-between gap-2 px-3 py-1.5 text-[14px] text-muted">
							<span>Connect GitHub or GitLab to pick your repositories here.</span>
							<Button kind="plain" onClick={() => navigate({ name: "settings" })}>
								Connect
							</Button>
						</li>
					</Group>
				)}

				{local.length > 0 && (
					<Group title={`In ${data ? folder(data.workspace) : "workspace"}`}>
						{local.map((r) => {
							const ch: Choice = { kind: "folder", path: r.path, label: r.name };
							return <Option key={r.path} selected={sameChoice(value, ch)} onPick={() => onChange(ch)} icon={<Repo />} title={r.name} detail={r.remote ?? "local only"} />;
						})}
					</Group>
				)}

				<Group title="Other folder">
					<li className="flex items-center gap-3 px-3 py-1.5">
						<Folder size={20} className="flex-none text-faint" />
						<label htmlFor="other-folder" className="sr-only">
							Folder path
						</label>
						<input
							id="other-folder"
							value={other}
							onChange={(e) => {
								setOther(e.target.value);
								onChange({ kind: "folder", path: e.target.value, label: folder(e.target.value) });
							}}
							placeholder={data?.workspace ?? "Full path to a folder"}
							spellCheck={false}
							className="min-h-10 flex-1 rounded-lg border border-line bg-bg px-2.5 font-mono text-[14px] outline-none focus:border-brand"
						/>
					</li>
				</Group>
			</div>
		</div>
	);
}

/** Button text for starting a session on a choice. */
export function startLabel(c: Choice | undefined, busy: boolean): string {
	if (!busy) return c?.kind === "new" ? "Create and start" : "Start session";
	return c?.kind === "remote" && !c.cloned ? "Cloning…" : c?.kind === "new" ? "Creating…" : "Starting…";
}

export const choiceReady = (c: Choice | undefined) => !!c && (c.kind === "remote" || (c.kind === "new" ? !!c.name.trim() : !!c.path.trim()));

export function toTarget(c: Choice): SessionTarget {
	if (c.kind === "remote") return { kind: "remote", forge: c.forge, id: c.id };
	if (c.kind === "new") return { kind: "new", name: c.name.trim() };
	return { kind: "folder", path: c.path.trim() };
}

/** "Isolated worktree" for a new session: its own branch and folder, so parallel work on one
 *  repository does not collide. Off by default. */
export function WorktreeOption({ value, onChange, disabled }: { value: { on: boolean; name: string }; onChange: (v: { on: boolean; name: string }) => void; disabled?: boolean }) {
	return (
		<div className="flex flex-col gap-2 rounded-xl bg-sunken px-3 py-2.5">
			<label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[15px]">
				<input type="checkbox" checked={value.on} disabled={disabled} onChange={(e) => onChange({ ...value, on: e.target.checked })} className="h-5 w-5 accent-[var(--brand)]" />
				Isolated worktree
			</label>
			{value.on && (
				<>
					<label htmlFor="worktree-name" className="sr-only">
						Worktree name
					</label>
					<input id="worktree-name" value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder="Name (optional), e.g. fix-login" spellCheck={false} maxLength={60} className={`${field} font-mono`} />
				</>
			)}
			<p className="text-[13px] text-muted">{value.on ? "A new branch pi/<name> in its own folder. Merge it back or remove it from the bar under the chat." : "Work on the branch that is checked out."}</p>
		</div>
	);
}

export const withWorktree = (t: SessionTarget, w: { on: boolean; name: string }): SessionTarget => (w.on ? { ...t, worktree: { name: w.name.trim() || undefined } } : t);

// ---------------------------------------------------------------- repo bar

const chip = "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full px-2.5 text-[13px] text-muted";

/** Under the composer: repository, branch, sync state and publishing. */
export function RepoBar({ sessionKey, deck, busy, empty, model }: { sessionKey: string; deck: boolean; busy: boolean; empty: boolean; model?: string }) {
	const [repo, setRepo] = useState<RepoInfo | null>(null);
	const [sheet, setSheet] = useState<"repo" | "branch" | "publish" | "changes" | "worktree" | null>(null);
	const linked = connectedForges(useForges());

	const refresh = () =>
		void api
			.get<{ repo: RepoInfo }>(`/api/sessions/${sessionKey}/repo`)
			.then((r) => setRepo(r.repo))
			.catch(() => {});
	// Again whenever a run ends: the agent may have committed, pushed or switched branches.
	useEffect(refresh, [sessionKey, busy]); // eslint-disable-line react-hooks/exhaustive-deps

	if (!repo) return <div className="h-8" />;
	const canChange = deck && empty && !busy;
	const sync = [repo.ahead ? `↑${repo.ahead}` : "", repo.behind ? `↓${repo.behind}` : ""].filter(Boolean).join(" ");
	return (
		<>
			<div className="-mx-1 mt-1.5 flex flex-wrap items-center gap-x-0.5 whitespace-nowrap">
				{canChange ? (
					<button type="button" onClick={() => setSheet("repo")} className={`${chip} hover:bg-sunken hover:text-fg`} title={`${repo.root}. Change before the first message.`}>
						<Repo size={16} />
						<span className="truncate font-medium">{repo.name}</span>
					</button>
				) : (
					<span className={chip} title={repo.root}>
						<Repo size={16} />
						<span className="truncate font-medium">{repo.name}</span>
					</span>
				)}
				{repo.git && (
					<button
						type="button"
						disabled={!deck || busy}
						onClick={() => setSheet("branch")}
						className={`${chip} ${deck && !busy ? "hover:bg-sunken hover:text-fg" : ""}`}
						title={deck ? (busy ? "Wait until the agent finishes to switch branches." : "Switch or create a branch") : "Branch"}
					>
						<Branch size={16} />
						<span className="truncate font-mono">{repo.detached ? "detached" : (repo.branch ?? "no commits")}</span>
						{sync && <span className="tabular-nums text-faint">{sync}</span>}
					</button>
				)}
				{repo.worktree && (
					<button type="button" disabled={!deck} onClick={() => setSheet("worktree")} className={`${chip} text-brand ${deck ? "hover:bg-brand-soft" : ""}`} title={`Worktree of ${repo.worktree.repo}, from ${repo.worktree.base}`}>
						<Layers size={15} />
						<span className="truncate">worktree · {repo.worktree.base}</span>
					</button>
				)}
				{!!repo.changes && (
					<button type="button" onClick={() => setSheet("changes")} className={`${chip} hover:bg-sunken hover:text-fg`} title="Review, stage and commit the changes">
						<Diff size={15} />
						<span className="tabular-nums">{repo.changes} changed</span>
					</button>
				)}
				{repo.remote?.web ? (
					<a href={repo.remote.web} target="_blank" rel="noreferrer" className={`${chip} hover:bg-sunken hover:text-fg`} title={repo.remote.url}>
						<External size={15} />
						<span>{repo.remote.forge ? FORGE_LABEL[repo.remote.forge] : repo.remote.host}</span>
					</a>
				) : (
					deck && (
						<button type="button" disabled={busy} onClick={() => setSheet("publish")} className={`${chip} text-brand hover:bg-brand-soft`}>
							<Upload size={16} />
							<span className="font-medium">{linked.length === 1 ? `Create ${FORGE_LABEL[linked[0]!]} repo` : "Create repo"}</span>
						</button>
					)
				)}
			</div>
			{sheet === "repo" && <ChangeRepo sessionKey={sessionKey} model={model} onClose={() => setSheet(null)} />}
			{sheet === "changes" && <ReviewSheet sessionKey={sessionKey} busy={busy} onClose={() => (setSheet(null), refresh())} onRepo={setRepo} />}
			{sheet === "worktree" && repo.worktree && <WorktreeSheet sessionKey={sessionKey} repo={repo} busy={busy} onClose={() => setSheet(null)} onDone={(r) => (r ? setRepo(r) : refresh())} />}
			{sheet === "branch" && repo.git && <BranchSheet sessionKey={sessionKey} onClose={() => setSheet(null)} onDone={setRepo} />}
			{sheet === "publish" && <PublishSheet sessionKey={sessionKey} defaultName={repo.name} onClose={() => setSheet(null)} onDone={setRepo} />}
		</>
	);
}

function WorktreeSheet({ sessionKey, repo, busy, onClose, onDone }: { sessionKey: string; repo: RepoInfo; busy: boolean; onClose: () => void; onDone: (r?: RepoInfo) => void }) {
	const w = repo.worktree!;
	const [working, setWorking] = useState(false);
	const [error, setError] = useState<string>();
	const [confirmRemove, setConfirmRemove] = useState<string>();

	async function run(fn: () => Promise<void>) {
		setWorking(true);
		setError(undefined);
		try {
			await fn();
		} catch (e) {
			setError((e as Error).message);
		}
		setWorking(false);
	}

	return (
		<Sheet title="Worktree" onClose={onClose}>
			<div className="flex flex-col gap-4">
				<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[14px]">
					<dt className="text-muted">Branch</dt>
					<dd className="truncate font-mono">{w.branch}</dd>
					<dt className="text-muted">Merges into</dt>
					<dd className="truncate font-mono">{w.base}</dd>
					<dt className="text-muted">Repository</dt>
					<dd className="truncate" title={w.repo}>
						{w.repo}
					</dd>
					<dt className="text-muted">This folder</dt>
					<dd className="truncate" title={repo.root}>
						{repo.root}
					</dd>
				</dl>
				{busy && <p className="text-[14px] text-muted">Wait until the agent finishes to merge or remove.</p>}
				{error && <p role="alert" className="text-bad">{error}</p>}
				<Button
					kind="primary"
					disabled={busy || working}
					onClick={() =>
						void run(async () => {
							const r = await api.post<{ message: string; repo: RepoInfo }>(`/api/sessions/${sessionKey}/worktree/merge`);
							toast(r.message);
							onDone(r.repo);
						})
					}
				>
					Merge into {w.base}
				</Button>
				<p className="-mt-2 text-[13px] text-muted">Commit first. The merge runs in the main repository, which has to be on {w.base}.</p>
				{confirmRemove ? (
					<div className="flex flex-col gap-2 rounded-xl border border-bad/40 p-3">
						<p className="text-[14px]">{confirmRemove}</p>
						<div className="flex gap-2">
							<Button kind="danger" disabled={working} onClick={() => void run(async () => (await api.post(`/api/sessions/${sessionKey}/worktree/remove`, { force: true }), onDone(), onClose()))} className="flex-1">
								Remove and lose it
							</Button>
							<Button onClick={() => setConfirmRemove(undefined)} className="flex-1">
								Keep
							</Button>
						</div>
					</div>
				) : (
					<Button
						kind="danger"
						disabled={busy || working}
						onClick={() =>
							void run(async () => {
								try {
									await api.post(`/api/sessions/${sessionKey}/worktree/remove`, { force: false });
									toast(`Removed the worktree and ${w.branch}.`);
									onDone();
									onClose();
								} catch (e) {
									// Unmerged commits or uncommitted changes: say what would be lost, then ask.
									setConfirmRemove((e as Error).message);
								}
							})
						}
					>
						Remove worktree
					</Button>
				)}
			</div>
		</Sheet>
	);
}

function ChangeRepo({ sessionKey, model, onClose }: { sessionKey: string; model?: string; onClose: () => void }) {
	const [choice, setChoice] = useState<Choice>();
	const [worktree, setWorktree] = useState({ on: false, name: "" });
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	return (
		<Sheet title="Work in" onClose={onClose} wide>
			<form
				className="flex flex-col gap-3"
				onSubmit={async (e) => {
					e.preventDefault();
					if (!choice) return;
					setBusy(true);
					setError(undefined);
					try {
						await createSession(withWorktree(toTarget(choice), worktree), model, sessionKey);
						onClose();
					} catch (err) {
						setError((err as Error).message);
						setBusy(false);
					}
				}}
			>
				<RepoPicker value={choice} onChange={setChoice} />
				<WorktreeOption value={worktree} onChange={setWorktree} disabled={choice?.kind === "new"} />
				{error && <p role="alert" className="text-bad">{error}</p>}
				<Button kind="primary" type="submit" disabled={busy || !choiceReady(choice)}>
					{busy ? startLabel(choice, true) : "Use this"}
				</Button>
			</form>
		</Sheet>
	);
}

function BranchSheet({ sessionKey, onClose, onDone }: { sessionKey: string; onClose: () => void; onDone: (r: RepoInfo) => void }) {
	const [list, setList] = useState<{ current?: string; local: string[]; remote: string[] } | null>(null);
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();

	useEffect(() => {
		api.get<typeof list & {}>(`/api/sessions/${sessionKey}/branches`).then(setList).catch((e) => setError(e.message));
	}, [sessionKey]);

	async function go(branch: string, create: boolean) {
		setBusy(true);
		setError(undefined);
		try {
			const r = await api.post<{ repo: RepoInfo }>(`/api/sessions/${sessionKey}/branch`, { name: branch, create });
			onDone(r.repo);
			onClose();
		} catch (e) {
			setError((e as Error).message);
			setBusy(false);
		}
	}

	return (
		<Sheet title="Branch" onClose={onClose}>
			<div className="flex flex-col gap-3">
				<form
					className="flex gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						if (name.trim()) void go(name.trim(), true);
					}}
				>
					<label htmlFor="new-branch" className="sr-only">
						New branch
					</label>
					<input id="new-branch" value={name} onChange={(e) => setName(e.target.value)} placeholder="New branch from here" spellCheck={false} className={`${field} font-mono`} />
					<Button kind="primary" type="submit" disabled={busy || !name.trim()}>
						Create
					</Button>
				</form>
				{error && <p role="alert" className="text-bad">{error}</p>}
				{!list ? (
					!error && <p className="text-muted">Loading branches…</p>
				) : (
					<div className="-mx-2">
						<Group title="Local">
							{list.local.map((b) => (
								<Option key={b} selected={b === list.current} onPick={() => b !== list.current && !busy && void go(b, false)} icon={<Branch />} title={b} />
							))}
						</Group>
						{list.remote.length > 0 && (
							<Group title="Only on the remote">
								{list.remote.map((b) => (
									<Option key={b} selected={false} onPick={() => !busy && void go(b, false)} icon={<Branch />} title={b} detail="Check out and track" />
								))}
							</Group>
						)}
					</div>
				)}
				<p className="text-[13px] text-muted">The agent works and pushes on the branch that is checked out. Uncommitted changes move with you, unless they conflict.</p>
			</div>
		</Sheet>
	);
}

function PublishSheet({ sessionKey, defaultName, onClose, onDone }: { sessionKey: string; defaultName: string; onClose: () => void; onDone: (r: RepoInfo) => void }) {
	const forges = useForges();
	const linked = connectedForges(forges);
	const [forge, setForge] = useState<ForgeId>();
	const [name, setName] = useState(defaultName);
	const [owners, setOwners] = useState<RemoteOwner[] | null>(null);
	const [owner, setOwner] = useState<string>();
	const [visibility, setVisibility] = useState<"private" | "internal" | "public">("private");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	const target = forge ?? linked[0];

	useEffect(() => {
		if (!target) return;
		let stale = false;
		setOwners(null);
		setOwner(undefined);
		api
			.get<{ owners: RemoteOwner[] }>(`/api/git/${target}/owners`)
			.then((r) => {
				if (stale) return;
				setOwners(r.owners);
				setOwner(r.owners.find((n) => n.kind === "user")?.id ?? r.owners[0]?.id);
			})
			.catch((e) => !stale && setError(e.message));
		return () => {
			stale = true;
		};
	}, [target]);

	if (!target) {
		const loaded = FORGE_IDS.every((id) => forges[id]);
		return (
			<Sheet title="Create repo" onClose={onClose}>
				<div className="flex flex-col gap-3">
					<p className="text-muted">{loaded ? "Connect GitHub or GitLab first. It takes a minute, once." : "Loading…"}</p>
					{loaded && (
						<Button kind="primary" onClick={() => navigate({ name: "settings" })}>
							Open settings
						</Button>
					)}
				</div>
			</Sheet>
		);
	}

	const visibilities = target === "gitlab" ? (["private", "internal", "public"] as const) : (["private", "public"] as const);
	return (
		<Sheet title={`Create ${FORGE_LABEL[target]} repo`} onClose={onClose}>
			<form
				className="flex flex-col gap-4"
				onSubmit={async (e) => {
					e.preventDefault();
					setBusy(true);
					setError(undefined);
					try {
						const r = await api.post<{ repo: RepoInfo; pathWithNamespace: string; branch: string }>(`/api/sessions/${sessionKey}/publish`, { forge: target, name, owner, visibility });
						onDone(r.repo);
						toast(`Pushed ${r.branch} to ${r.pathWithNamespace}.`);
						onClose();
					} catch (err) {
						setError((err as Error).message);
						setBusy(false);
					}
				}}
			>
				{linked.length > 1 && (
					<div className="flex flex-col gap-1.5">
						<span className="text-[13px] font-medium text-muted">Where</span>
						<Segmented
							label="Where"
							value={target}
							onChange={(id) => {
								setForge(id);
								setVisibility("private");
								setError(undefined);
							}}
							options={linked.map((id) => ({ value: id, label: FORGE_LABEL[id] }))}
						/>
					</div>
				)}
				<div className="flex flex-col gap-1.5">
					<label htmlFor="pub-name" className="text-[13px] font-medium text-muted">
						Name
					</label>
					<input id="pub-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} spellCheck={false} className={field} />
				</div>
				<div className="flex flex-col gap-1.5">
					<label htmlFor="pub-owner" className="text-[13px] font-medium text-muted">
						Owner
					</label>
					<select id="pub-owner" value={owner ?? ""} onChange={(e) => setOwner(e.target.value)} disabled={!owners} className={field}>
						{!owners && <option>Loading…</option>}
						{owners?.map((n) => (
							<option key={n.id} value={n.id}>
								{n.fullPath}
								{n.kind === "user" ? " (you)" : ""}
							</option>
						))}
					</select>
				</div>
				<div className="flex flex-col gap-1.5">
					<span className="text-[13px] font-medium text-muted">Visibility</span>
					<Segmented label="Visibility" value={visibility} onChange={setVisibility} options={visibilities.map((v) => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }))} />
				</div>
				<p className="text-[13px] text-muted">pi-deck creates the repository and pushes the current branch (master in a new folder). A folder without commits first gets an “Initial commit” of everything .gitignore does not exclude.</p>
				{error && <p role="alert" className="text-bad">{error}</p>}
				<Button kind="primary" type="submit" disabled={busy || !name.trim() || !owner}>
					{busy ? "Creating and pushing…" : "Create and push"}
				</Button>
			</form>
		</Sheet>
	);
}

// ---------------------------------------------------------------- settings

function CopyLine({ text }: { text: string }) {
	return (
		<div className="flex items-center gap-1 rounded-lg bg-sunken pl-2.5">
			<code className="min-w-0 flex-1 truncate py-1.5 font-mono text-[13px]">{text}</code>
			<button
				type="button"
				aria-label="Copy"
				title="Copy"
				onClick={() => void navigator.clipboard?.writeText(text).then(() => toast("Copied."), () => toast("Copy did not work. Select the text instead.", "error"))}
				className="inline-flex min-h-9 min-w-9 flex-none items-center justify-center rounded-lg text-muted hover:text-fg"
			>
				<Copy size={16} />
			</button>
		</div>
	);
}

/** GitHub and GitLab, each with its own OAuth application. */
export function ForgeSections() {
	useEffect(() => {
		void loadForges().catch(() => {});
		// The login may finish in another window (iPhone opens it in Safari).
		const onVisible = () => document.visibilityState === "visible" && void loadForges().catch(() => {});
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	}, []);
	return (
		<>
			{FORGE_IDS.map((id) => (
				<ForgeSection key={id} id={id} />
			))}
		</>
	);
}

function ForgeSection({ id }: { id: ForgeId }) {
	const f = useStore((s) => s.forges[id]);
	const label = FORGE_LABEL[id];
	const [base, setBase] = useState("");
	const [clientId, setClientId] = useState("");
	const [secret, setSecret] = useState("");
	const [busy, setBusy] = useState(false);
	const handled = useRef(false);

	useEffect(() => {
		// Back from the forge: say how it went, then drop the query from the address.
		const p = new URLSearchParams(location.search);
		if (!handled.current && p.has(id)) {
			handled.current = true;
			if (p.get(id) === "connected") toast(`${label} is connected.`);
			else toast(p.get("message") || `${label} did not connect.`, "error");
			history.replaceState(null, "", location.pathname);
			void loadStatus().catch(() => {});
		}
	}, [id, label]);

	useEffect(() => {
		if (f && !base) setBase(f.base);
		if (f?.clientId && !clientId) setClientId(f.clientId);
	}, [f]); // eslint-disable-line react-hooks/exhaustive-deps

	if (!f) return null;
	if (f.connected) {
		return (
			<Section title={label} footer={`pi-deck keeps the token on this PC and gives it to git only for this ${label}, so the agent can clone and push.`}>
				<Row label={<>Connected as <span className="font-medium">@{f.user?.username}</span></>} detail={f.base}>
					<Button
						kind="danger"
						disabled={busy}
						onClick={async () => {
							setBusy(true);
							await disconnectForge(id).catch((e) => toast(e.message, "error"));
							setBusy(false);
						}}
					>
						Disconnect
					</Button>
				</Row>
			</Section>
		);
	}

	const root = (() => {
		try {
			return new URL(base || f.base).toString().replace(/\/+$/, "");
		} catch {
			return undefined;
		}
	})();
	const link = (path: string, text: string) =>
		root ? (
			<a href={`${root}${path}`} target="_blank" rel="noreferrer" className="text-brand">
				{text}
			</a>
		) : (
			text
		);
	const secretMissing = f.needsSecret && !secret.trim() && !(f.hasSecret && clientId.trim() === f.clientId);
	return (
		<Section title={label}>
			<div className="flex flex-col gap-4 px-4 py-4">
				{f.error && <p role="alert" className="text-bad">{f.error}</p>}
				<p className="text-[14px] text-muted">Pick your {label} repositories under the chat, clone them, and turn local folders into new repositories. pi-deck signs in through your own {label} application:</p>
				{id === "github" ? (
					<ol className="flex list-decimal flex-col gap-3 pl-5 text-[14px]">
						<li>
							In GitHub, open {link("/settings/applications/new", "Settings → Developer settings → OAuth Apps → New OAuth App")} and name it <b>pi-deck</b>.
						</li>
						<li className="flex flex-col gap-1.5">
							<span>Homepage URL:</span>
							<CopyLine text={new URL(f.redirectUris[0]!).origin} />
							<span>Authorization callback URL:</span>
							<CopyLine text={f.redirectUris[0]!} />
							<span className="text-muted">GitHub takes one callback URL, so connect from this address. After that, every device can use the connection.</span>
						</li>
						<li>
							Register the application, then <b>Generate a new client secret</b>.
						</li>
						<li>Copy the Client ID and the secret here and connect. pi-deck asks for access to your repositories and organizations.</li>
					</ol>
				) : (
					<ol className="flex list-decimal flex-col gap-3 pl-5 text-[14px]">
						<li>In GitLab, open {link("/-/user_settings/applications", "Preferences → Applications")} and add a new application named <b>pi-deck</b>.</li>
						<li className="flex flex-col gap-1.5">
							<span>Paste these as the Redirect URI, one per line:</span>
							{f.redirectUris.map((u) => (
								<CopyLine key={u} text={u} />
							))}
						</li>
						<li>
							Untick <b>Confidential</b>, tick the scope <b className="font-mono">api</b>, and save.
						</li>
						<li>Copy the Application ID here and connect.</li>
					</ol>
				)}
				<form
					className="flex flex-col gap-3"
					onSubmit={async (e) => {
						e.preventDefault();
						setBusy(true);
						try {
							await connectForge(id, { base, clientId, clientSecret: secret.trim() || undefined });
						} catch (err) {
							toast((err as Error).message, "error");
							setBusy(false);
						}
					}}
				>
					<div className="flex flex-col gap-1.5">
						<label htmlFor={`${id}-base`} className="text-[13px] font-medium text-muted">
							{label} address{id === "github" ? " (github.com or your Enterprise Server)" : ""}
						</label>
						<input id={`${id}-base`} type="url" value={base} onChange={(e) => setBase(e.target.value)} spellCheck={false} className={field} />
					</div>
					<div className="flex flex-col gap-1.5">
						<label htmlFor={`${id}-client`} className="text-[13px] font-medium text-muted">
							{f.needsSecret ? "Client ID" : "Application ID"}
						</label>
						<input id={`${id}-client`} value={clientId} onChange={(e) => setClientId(e.target.value)} spellCheck={false} autoComplete="off" className={`${field} font-mono`} />
					</div>
					{f.needsSecret && (
						<div className="flex flex-col gap-1.5">
							<label htmlFor={`${id}-secret`} className="text-[13px] font-medium text-muted">
								Client secret
							</label>
							<input
								id={`${id}-secret`}
								type="password"
								value={secret}
								onChange={(e) => setSecret(e.target.value)}
								placeholder={f.hasSecret ? "Saved. Leave empty to keep it." : undefined}
								spellCheck={false}
								autoComplete="off"
								className={`${field} font-mono`}
							/>
						</div>
					)}
					<Button kind="primary" type="submit" disabled={busy || !base.trim() || !clientId.trim() || secretMissing}>
						{busy ? `Opening ${label}…` : `Connect ${label}`}
					</Button>
				</form>
			</div>
		</Section>
	);
}
