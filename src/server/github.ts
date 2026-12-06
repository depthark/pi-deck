// GitHub (github.com or GitHub Enterprise Server) through an OAuth App: the code exchange needs the
// client secret, which stays in state.json next to the token. Scope `repo` (all repositories) and
// `read:org` (organizations to create repositories in).
import type { RemoteOwner, RemoteProject } from "../shared/protocol.ts";
import { type Forge, ForgeError, OAuthClient, type Project, slug } from "./forge.ts";

export const DEFAULT_BASE = "https://github.com";

export const client = new OAuthClient({
	id: "github",
	label: "GitHub",
	defaultBase: DEFAULT_BASE,
	scope: "repo read:org",
	authorizePath: "/login/oauth/authorize",
	tokenPath: "/login/oauth/access_token",
	accept: "application/vnd.github+json",
	needsSecret: true,
	apiBase,
	async user(call) {
		const u = await call("/user");
		return { id: Number(u.id), username: String(u.login), name: String(u.name ?? u.login) };
	},
	revoke: (s, token) =>
		fetch(`${apiBase(s.base)}/applications/${encodeURIComponent(s.clientId)}/grant`, {
			method: "DELETE",
			headers: { Authorization: `Basic ${Buffer.from(`${s.clientId}:${s.clientSecret ?? ""}`).toString("base64")}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "pi-deck" },
			body: JSON.stringify({ access_token: token }),
			signal: AbortSignal.timeout(5000),
		}),
	gitUser: (s) => s.auth?.user.username ?? "x-access-token",
	errorMessage: (j) => (typeof j.message === "string" ? [j.message, ...(Array.isArray(j.errors) ? j.errors.map((e: any) => e?.message).filter(Boolean) : [])].join(": ") : undefined),
});

/** github.com has its API on its own host; Enterprise Server under /api/v3. */
function apiBase(base: string): string {
	return base === DEFAULT_BASE ? "https://api.github.com" : `${base}/api/v3`;
}

const toProject = (r: any): RemoteProject => ({
	forge: "github",
	id: Number(r.id),
	name: String(r.name),
	path: String(r.name),
	pathWithNamespace: String(r.full_name),
	webUrl: String(r.html_url),
	visibility: String(r.visibility ?? (r.private ? "private" : "public")),
	lastActivity: String(r.pushed_at ?? r.updated_at ?? ""),
});

export const github: Forge = {
	id: "github",
	label: "GitHub",
	client,

	/** Most recently pushed first. GitHub has no search over "my repositories", so a query filters
	 *  the latest 300 by name. */
	async projects(q) {
		const needle = q?.toLowerCase();
		const out: RemoteProject[] = [];
		for (let page = 1; page <= (needle ? 3 : 1); page++) {
			const params = new URLSearchParams({ sort: "pushed", per_page: needle ? "100" : "40", page: String(page), affiliation: "owner,collaborator,organization_member" });
			const list = await client.api(`/user/repos?${params}`);
			if (!Array.isArray(list)) break;
			for (const r of list) if (!r.archived && (!needle || String(r.full_name).toLowerCase().includes(needle))) out.push(toProject(r));
			if (list.length < 100) break;
		}
		return out.slice(0, 40);
	},

	/** The repository with its clone URL, checked to live on the connected instance. */
	async project(id): Promise<Project> {
		if (!Number.isInteger(id) || id <= 0) throw new ForgeError(400, "Unknown repository.");
		const r = await client.api(`/repositories/${id}`);
		return { ...toProject(r), httpUrl: client.cloneUrl(r.clone_url) };
	},

	/** The user and the organizations they belong to. */
	async owners(): Promise<RemoteOwner[]> {
		const me = await client.api("/user");
		const orgs = await client.api("/user/orgs?per_page=100").catch(() => []);
		return [
			{ id: String(me.login), fullPath: String(me.login), kind: "user" as const },
			...(Array.isArray(orgs) ? orgs : []).map((o: any) => ({ id: String(o.login), fullPath: String(o.login), kind: "group" as const })),
		];
	},

	/** An empty repository; the first push sets its default branch. */
	async createProject(o) {
		const me = client.status([]).user?.username;
		const org = o.owner && o.owner !== me ? o.owner : undefined;
		if (org && !/^[A-Za-z0-9-]{1,39}$/.test(org)) throw new ForgeError(400, "Unknown organization.");
		const body = { name: slug(o.name), private: o.visibility !== "public", auto_init: false };
		const r = await client.api(org ? `/orgs/${org}/repos` : "/user/repos", { method: "POST", body });
		return { ...toProject(r), httpUrl: client.cloneUrl(r.clone_url) };
	},
};
