// Repositories: the picker for where a session runs, the repo bar under the composer (repo, branch,
// publish to GitLab) and the GitLab connection in Settings.
import { useEffect, useRef, useState } from "react";
import type { GitLabNamespace, GitLabProject, LocalRepo, RepoInfo, SessionTarget } from "../../shared/protocol.ts";
import { connectGitLab, createSession, disconnectGitLab, loadGitLab, loadStatus } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { folder } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { toast, useStore } from "../lib/store.ts";
import { Branch, Check, Copy, External, Folder, Plus, Repo, Search, Upload } from "./Icons.tsx";
import { Button, Row, Section, Segmented, Sheet } from "./ui.tsx";

export type Choice = SessionTarget & { label: string; cloned?: boolean };

const field = "min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-[15px] outline-none focus:border-brand";

function sameChoice(a: Choice | undefined, b: Choice): boolean {
	if (!a || a.kind !== b.kind) return false;
	if (a.kind === "gitlab" && b.kind === "gitlab") return a.projectId === b.projectId;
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

/** GitLab projects, local repositories, recent folders, a new local project or any folder. */
export function RepoPicker({ value, onChange }: { value?: Choice; onChange: (c: Choice) => void }) {
	const recent = useStore((s) => s.recentCwds);
	const gl = useStore((s) => s.gitlab);
	const [q, setQ] = useState("");
	const [data, setData] = useState<{ workspace: string; local: LocalRepo[]; projects: GitLabProject[]; gitlabError?: string } | null>(null);
	const [newName, setNewName] = useState(value?.kind === "new" ? value.name : "");
	const [other, setOther] = useState("");

	useEffect(() => {
		if (!gl) void loadGitLab().catch(() => {});
	}, [gl]);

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
	}, [q]);

	const needle = q.trim().toLowerCase();
	const recentDirs = recent.filter((c) => !needle || c.toLowerCase().includes(needle)).slice(0, 5);
	const shown = new Set(recentDirs.map((c) => c.toLowerCase()));
	const local = (data?.local ?? []).filter((r) => !shown.has(r.path.toLowerCase()));

	return (
		<div className="flex flex-col gap-2">
			<label className="flex items-center gap-2 rounded-xl bg-sunken px-3 focus-within:ring-2 focus-within:ring-brand">
				<Search size={17} className="text-faint" />
				<span className="sr-only">Search repositories</span>
				<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={gl?.connected ? "Search GitLab and local repositories" : "Search local repositories"} className="min-h-10 w-full bg-transparent text-[16px] outline-none placeholder:text-faint" />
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

				{gl?.connected ? (
					<Group title={`GitLab · ${gl.user?.username ?? ""}`}>
						{data?.gitlabError ? (
							<li className="px-3 py-2 text-[14px] text-bad">{data.gitlabError}</li>
						) : !data ? (
							<li className="px-3 py-2 text-[14px] text-muted">Loading projects…</li>
						) : data.projects.length ? (
							data.projects.map((p) => {
								const ch: Choice = { kind: "gitlab", projectId: p.id, label: p.name, cloned: !!p.local };
								return <Option key={p.id} selected={sameChoice(value, ch)} onPick={() => onChange(ch)} icon={<Repo />} title={p.name} detail={p.pathWithNamespace} badge={p.local ? "cloned" : undefined} />;
							})
						) : (
							<li className="px-3 py-2 text-[14px] text-muted">{needle ? "No GitLab project matches." : "No GitLab projects yet."}</li>
						)}
					</Group>
				) : (
					<Group title="GitLab">
						<li className="flex items-center justify-between gap-2 px-3 py-1.5 text-[14px] text-muted">
							<span>Connect GitLab to pick your projects here.</span>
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
	return c?.kind === "gitlab" && !c.cloned ? "Cloning…" : c?.kind === "new" ? "Creating…" : "Starting…";
}

export const choiceReady = (c: Choice | undefined) => !!c && (c.kind === "gitlab" || (c.kind === "new" ? !!c.name.trim() : !!c.path.trim()));

export function toTarget(c: Choice): SessionTarget {
	if (c.kind === "gitlab") return { kind: "gitlab", projectId: c.projectId };
	if (c.kind === "new") return { kind: "new", name: c.name.trim() };
	return { kind: "folder", path: c.path.trim() };
}

// ---------------------------------------------------------------- repo bar

const chip = "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full px-2.5 text-[13px] text-muted";

/** Under the composer: repository, branch, sync state and publishing. */
export function RepoBar({ sessionKey, deck, busy, empty, model }: { sessionKey: string; deck: boolean; busy: boolean; empty: boolean; model?: string }) {
	const [repo, setRepo] = useState<RepoInfo | null>(null);
	const [sheet, setSheet] = useState<"repo" | "branch" | "publish" | null>(null);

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
			<div className="-mx-1 mt-1.5 flex items-center gap-0.5 overflow-x-auto whitespace-nowrap">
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
				{!!repo.changes && <span className={`${chip} text-faint`}>{repo.changes} changed</span>}
				{repo.remote?.web ? (
					<a href={repo.remote.web} target="_blank" rel="noreferrer" className={`${chip} hover:bg-sunken hover:text-fg`} title={repo.remote.url}>
						<External size={15} />
						<span>{repo.remote.gitlab ? "GitLab" : repo.remote.host}</span>
					</a>
				) : (
					deck && (
						<button type="button" disabled={busy} onClick={() => setSheet("publish")} className={`${chip} text-brand hover:bg-brand-soft`}>
							<Upload size={16} />
							<span className="font-medium">Create GitLab repo</span>
						</button>
					)
				)}
			</div>
			{sheet === "repo" && <ChangeRepo sessionKey={sessionKey} model={model} onClose={() => setSheet(null)} />}
			{sheet === "branch" && repo.git && <BranchSheet sessionKey={sessionKey} onClose={() => setSheet(null)} onDone={setRepo} />}
			{sheet === "publish" && <PublishSheet sessionKey={sessionKey} defaultName={repo.name} onClose={() => setSheet(null)} onDone={setRepo} />}
		</>
	);
}

function ChangeRepo({ sessionKey, model, onClose }: { sessionKey: string; model?: string; onClose: () => void }) {
	const [choice, setChoice] = useState<Choice>();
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
						await createSession(toTarget(choice), model, sessionKey);
						onClose();
					} catch (err) {
						setError((err as Error).message);
						setBusy(false);
					}
				}}
			>
				<RepoPicker value={choice} onChange={setChoice} />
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
	const gl = useStore((s) => s.gitlab);
	const [name, setName] = useState(defaultName);
	const [namespaces, setNamespaces] = useState<GitLabNamespace[] | null>(null);
	const [ns, setNs] = useState<number>();
	const [visibility, setVisibility] = useState<"private" | "internal" | "public">("private");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();

	useEffect(() => {
		if (!gl) void loadGitLab().catch(() => {});
		else if (gl.connected && !namespaces)
			api
				.get<{ namespaces: GitLabNamespace[] }>("/api/git/gitlab/namespaces")
				.then((r) => {
					setNamespaces(r.namespaces);
					setNs(r.namespaces.find((n) => n.kind === "user")?.id ?? r.namespaces[0]?.id);
				})
				.catch((e) => setError(e.message));
	}, [gl, namespaces]);

	if (gl && !gl.connected) {
		return (
			<Sheet title="Create GitLab repo" onClose={onClose}>
				<div className="flex flex-col gap-3">
					<p className="text-muted">Connect GitLab first. It takes a minute, once.</p>
					<Button kind="primary" onClick={() => navigate({ name: "settings" })}>
						Open GitLab settings
					</Button>
				</div>
			</Sheet>
		);
	}

	return (
		<Sheet title="Create GitLab repo" onClose={onClose}>
			<form
				className="flex flex-col gap-4"
				onSubmit={async (e) => {
					e.preventDefault();
					setBusy(true);
					setError(undefined);
					try {
						const r = await api.post<{ repo: RepoInfo; pathWithNamespace: string; branch: string }>(`/api/sessions/${sessionKey}/publish`, { name, namespaceId: ns, visibility });
						onDone(r.repo);
						toast(`Pushed ${r.branch} to ${r.pathWithNamespace}.`);
						onClose();
					} catch (err) {
						setError((err as Error).message);
						setBusy(false);
					}
				}}
			>
				<div className="flex flex-col gap-1.5">
					<label htmlFor="pub-name" className="text-[13px] font-medium text-muted">
						Name
					</label>
					<input id="pub-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} spellCheck={false} className={field} />
				</div>
				<div className="flex flex-col gap-1.5">
					<label htmlFor="pub-ns" className="text-[13px] font-medium text-muted">
						Owner
					</label>
					<select id="pub-ns" value={ns ?? ""} onChange={(e) => setNs(Number(e.target.value))} disabled={!namespaces} className={field}>
						{!namespaces && <option>Loading…</option>}
						{namespaces?.map((n) => (
							<option key={n.id} value={n.id}>
								{n.fullPath}
								{n.kind === "user" ? " (you)" : ""}
							</option>
						))}
					</select>
				</div>
				<div className="flex flex-col gap-1.5">
					<span className="text-[13px] font-medium text-muted">Visibility</span>
					<Segmented
						label="Visibility"
						value={visibility}
						onChange={setVisibility}
						options={[
							{ value: "private", label: "Private" },
							{ value: "internal", label: "Internal" },
							{ value: "public", label: "Public" },
						]}
					/>
				</div>
				<p className="text-[13px] text-muted">pi-deck creates the project and pushes the current branch (master in a new folder). A folder without commits first gets an “Initial commit” of everything .gitignore does not exclude.</p>
				{error && <p role="alert" className="text-bad">{error}</p>}
				<Button kind="primary" type="submit" disabled={busy || !name.trim() || !ns}>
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

export function GitLabSection() {
	const gl = useStore((s) => s.gitlab);
	const [base, setBase] = useState("");
	const [clientId, setClientId] = useState("");
	const [busy, setBusy] = useState(false);
	const handled = useRef(false);

	useEffect(() => {
		void loadGitLab().catch(() => {});
		// Back from GitLab: say how it went, then drop the query from the address.
		const p = new URLSearchParams(location.search);
		if (!handled.current && p.has("gitlab")) {
			handled.current = true;
			if (p.get("gitlab") === "connected") toast("GitLab is connected.");
			else toast(p.get("message") || "GitLab did not connect.", "error");
			history.replaceState(null, "", location.pathname);
			void loadStatus().catch(() => {});
		}
		// The login may finish in another window (iPhone opens it in Safari).
		const onVisible = () => document.visibilityState === "visible" && void loadGitLab().catch(() => {});
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	}, []);

	useEffect(() => {
		if (gl && !base) setBase(gl.base);
		if (gl?.clientId && !clientId) setClientId(gl.clientId);
	}, [gl]); // eslint-disable-line react-hooks/exhaustive-deps

	if (!gl) return null;
	if (gl.connected) {
		return (
			<Section title="GitLab" footer="pi-deck keeps the token on this PC and gives it to git only for this GitLab, so the agent can clone and push.">
				<Row label={<>Connected as <span className="font-medium">@{gl.user?.username}</span></>} detail={gl.base}>
					<Button
						kind="danger"
						disabled={busy}
						onClick={async () => {
							setBusy(true);
							await disconnectGitLab().catch((e) => toast(e.message, "error"));
							setBusy(false);
						}}
					>
						Disconnect
					</Button>
				</Row>
			</Section>
		);
	}

	const appsUrl = (() => {
		try {
			return `${new URL(base || gl.base).toString().replace(/\/+$/, "")}/-/user_settings/applications`;
		} catch {
			return undefined;
		}
	})();
	return (
		<Section title="GitLab">
			<div className="flex flex-col gap-4 px-4 py-4">
				{gl.error && <p role="alert" className="text-bad">{gl.error}</p>}
				<p className="text-[14px] text-muted">Pick your GitLab projects under the chat, clone them, and turn local folders into new repositories. pi-deck signs in through your own GitLab application:</p>
				<ol className="flex list-decimal flex-col gap-3 pl-5 text-[14px]">
					<li>
						In GitLab, open{" "}
						{appsUrl ? (
							<a href={appsUrl} target="_blank" rel="noreferrer" className="text-brand">
								Preferences → Applications
							</a>
						) : (
							"Preferences → Applications"
						)}{" "}
						and add a new application named <b>pi-deck</b>.
					</li>
					<li className="flex flex-col gap-1.5">
						<span>Paste these as the Redirect URI, one per line:</span>
						{gl.redirectUris.map((u) => (
							<CopyLine key={u} text={u} />
						))}
					</li>
					<li>
						Untick <b>Confidential</b>, tick the scope <b className="font-mono">api</b>, and save.
					</li>
					<li>Copy the Application ID here and connect.</li>
				</ol>
				<form
					className="flex flex-col gap-3"
					onSubmit={async (e) => {
						e.preventDefault();
						setBusy(true);
						try {
							await connectGitLab(base, clientId);
						} catch (err) {
							toast((err as Error).message, "error");
							setBusy(false);
						}
					}}
				>
					<div className="flex flex-col gap-1.5">
						<label htmlFor="gl-base" className="text-[13px] font-medium text-muted">
							GitLab address
						</label>
						<input id="gl-base" type="url" value={base} onChange={(e) => setBase(e.target.value)} spellCheck={false} className={field} />
					</div>
					<div className="flex flex-col gap-1.5">
						<label htmlFor="gl-client" className="text-[13px] font-medium text-muted">
							Application ID
						</label>
						<input id="gl-client" value={clientId} onChange={(e) => setClientId(e.target.value)} spellCheck={false} autoComplete="off" className={`${field} font-mono`} />
					</div>
					<Button kind="primary" type="submit" disabled={busy || !base.trim() || !clientId.trim()}>
						{busy ? "Opening GitLab…" : "Connect GitLab"}
					</Button>
				</form>
			</div>
		</Section>
	);
}
