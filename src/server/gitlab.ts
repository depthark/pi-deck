// GitLab (gitlab.com or self-hosted): OAuth without a client secret (PKCE), scope `api`, API v4.
import type { RemoteOwner, RemoteProject } from "../shared/protocol.ts";
import { type Forge, ForgeError, OAuthClient, type Project, slug } from "./forge.ts";

export const DEFAULT_BASE = "https://gitlab.com";

export const client = new OAuthClient({
	id: "gitlab",
	label: "GitLab",
	defaultBase: DEFAULT_BASE,
	scope: "api",
	authorizePath: "/oauth/authorize",
	tokenPath: "/oauth/token",
	accept: "application/json",
	needsSecret: false,
	apiBase: (base) => `${base}/api/v4`,
	async user(call) {
		const u = await call("/user");
		return { id: Number(u.id), username: String(u.username), name: String(u.name ?? u.username) };
	},
	revoke: (s, token) =>
		fetch(`${s.base}/oauth/revoke`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ client_id: s.clientId, token }),
			signal: AbortSignal.timeout(5000),
		}),
	gitUser: () => "oauth2",
	errorMessage: (j) => (typeof j.message === "string" ? j.message : j.message ? JSON.stringify(j.message) : j.error),
});

const toProject = (p: any): RemoteProject => ({
	forge: "gitlab",
	id: Number(p.id),
	name: String(p.name),
	path: String(p.path),
	pathWithNamespace: String(p.path_with_namespace),
	webUrl: String(p.web_url),
	visibility: String(p.visibility ?? "private"),
	lastActivity: String(p.last_activity_at ?? ""),
});

export const gitlab: Forge = {
	id: "gitlab",
	label: "GitLab",
	client,

	async projects(q) {
		const params = new URLSearchParams({ membership: "true", simple: "true", order_by: "last_activity_at", per_page: "40", archived: "false" });
		if (q) params.set("search", q.slice(0, 100));
		const list = await client.api(`/projects?${params}`);
		return Array.isArray(list) ? list.map(toProject) : [];
	},

	/** The project with its clone URL, checked to live on the connected instance. */
	async project(id): Promise<Project> {
		if (!Number.isInteger(id) || id <= 0) throw new ForgeError(400, "Unknown project.");
		const p = await client.api(`/projects/${id}`);
		return { ...toProject(p), httpUrl: client.cloneUrl(p.http_url_to_repo) };
	},

	/** Namespaces the user can create projects in: their own and their groups. */
	async owners(): Promise<RemoteOwner[]> {
		const list = await client.api("/namespaces?per_page=100");
		return (Array.isArray(list) ? list : []).map((n: any) => ({ id: String(n.id), fullPath: String(n.full_path), kind: n.kind === "user" ? "user" : "group" }));
	},

	async createProject(o) {
		const namespaceId = o.owner === undefined ? undefined : Number(o.owner);
		if (namespaceId !== undefined && (!Number.isInteger(namespaceId) || namespaceId <= 0)) throw new ForgeError(400, "Unknown namespace.");
		const p = await client.api("/projects", {
			method: "POST",
			body: { name: o.name, path: slug(o.name).toLowerCase(), namespace_id: namespaceId, visibility: o.visibility, initialize_with_readme: false, default_branch: o.defaultBranch },
		});
		return { ...toProject(p), httpUrl: client.cloneUrl(p.http_url_to_repo) };
	},
};
