// GitLab and GitHub login, token refresh, the git credential helper, cloning, publishing and
// branches, against a fake GitLab and a fake GitHub: OAuth + API in JS, repositories served by the
// real `git http-backend`.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-git-"));
process.env.PI_DECK_HOME = path.join(tmp, "home");
const workspace = path.join(tmp, "ws");
const served = path.join(tmp, "srv");
const servedGh = path.join(tmp, "srv-gh");
for (const d of [workspace, served, servedGh]) fs.mkdirSync(d, { recursive: true });

// No background maintenance: a detached `git maintenance` after a commit can hold a ref lock while the
// next push updates origin/master, and git then fails the push after it went through.
const gitEnv = {
	...process.env,
	GIT_AUTHOR_NAME: "Test",
	GIT_AUTHOR_EMAIL: "t@example.com",
	GIT_COMMITTER_NAME: "Test",
	GIT_COMMITTER_EMAIL: "t@example.com",
	GIT_CONFIG_COUNT: "2",
	GIT_CONFIG_KEY_0: "maintenance.auto",
	GIT_CONFIG_VALUE_0: "false",
	GIT_CONFIG_KEY_1: "gc.auto",
	GIT_CONFIG_VALUE_1: "0",
};
Object.assign(process.env, gitEnv);
const sh = (args: string[], cwd: string) => execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
/** A plain `git push` as the agent runs it. git for Windows now and then exits 1 after a push that
 *  landed (the HTTP helper's exit status counts); the remote is what the tests check. */
const pushAsAgent = (cwd: string) =>
	promisify(execFile)("git", ["push"], { cwd, env: { ...gitEnv, GIT_TERMINAL_PROMPT: "0" }, timeout: 60_000 }).catch((e) => {
		if (process.platform !== "win32" || !/->/.test(String(e.stderr))) throw e;
	});

const backend = path.join(sh(["--exec-path"], tmp), process.platform === "win32" ? "git-http-backend.exe" : "git-http-backend");
const haveBackend = fs.existsSync(backend);
const needsBackend = { skip: !haveBackend && "git http-backend not found" };

function cgi(req: http.IncomingMessage, res: http.ServerResponse, root: string, pathname: string, query: string): Promise<void> {
	const child = spawn(backend, [], {
		env: {
			...process.env,
			GIT_PROJECT_ROOT: root,
			GIT_HTTP_EXPORT_ALL: "1",
			PATH_INFO: pathname,
			QUERY_STRING: query,
			REQUEST_METHOD: req.method,
			CONTENT_TYPE: req.headers["content-type"] ?? "",
			HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""),
			REMOTE_USER: "me",
			REMOTE_ADDR: "127.0.0.1",
		},
	});
	req.pipe(child.stdin);
	const out: Buffer[] = [];
	child.stdout.on("data", (d) => out.push(d));
	return new Promise((done) =>
		child.on("close", () => {
		const buf = Buffer.concat(out);
		const split = buf.indexOf("\r\n\r\n");
		const headers: Record<string, string> = {};
		let status = 200;
		for (const line of buf.subarray(0, split).toString().split("\r\n")) {
			const i = line.indexOf(":");
			const k = line.slice(0, i).trim();
			const v = line.slice(i + 1).trim();
			if (k.toLowerCase() === "status") status = Number(v.split(" ")[0]);
			else headers[k] = v;
		}
		res.writeHead(status, headers);
		res.end(buf.subarray(split + 4));
		done();
	}),
	);
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, u: URL, body: string, json: (status: number, data: unknown) => void) => unknown;

function fakeServer(handle: Handler): http.Server {
	const server = http.createServer(async (req, res) => {
		const u = new URL(req.url!, "http://fake");
		const body = await new Promise<string>((r) => {
			if (/\.git\//.test(u.pathname)) return r("");
			let s = "";
			req.on("data", (d) => (s += d));
			req.on("end", () => r(s));
		});
		const json = (status: number, data: unknown) => {
			res.writeHead(status, { "Content-Type": "application/json" });
			res.end(JSON.stringify(data));
		};
		await handle(req, res, u, body, json);
		if (!res.headersSent) res.writeHead(404).end();
	});
	return server;
}

const pkceOk = (verifier: string | null, challenge: string) => !!verifier && crypto.createHash("sha256").update(verifier).digest("base64url") === challenge;

// ---------------------------------------------------------------- fake GitLab

const fake = { challenge: "", token: "", refresh: "", refreshes: 0, projects: new Map<number, any>(), nextId: 1 };
let base = "";

const gitlabServer = fakeServer(async (req, res, u, body, json) => {
	if (u.pathname === "/oauth/token") {
		const p = new URLSearchParams(body);
		if (p.get("grant_type") === "authorization_code") {
			if (p.get("code") !== "code-1" || !pkceOk(p.get("code_verifier"), fake.challenge)) return json(400, { error: "invalid_grant" });
		} else if (p.get("grant_type") === "refresh_token") {
			if (p.get("refresh_token") !== fake.refresh) return json(400, { error: "invalid_grant" });
			fake.refreshes++;
			await new Promise((r) => setTimeout(r, 50));
		}
		fake.token = `at-${crypto.randomBytes(4).toString("hex")}`;
		fake.refresh = `rt-${crypto.randomBytes(4).toString("hex")}`;
		return json(200, { access_token: fake.token, refresh_token: fake.refresh, expires_in: 7200, created_at: Math.floor(Date.now() / 1000) });
	}

	if (u.pathname.startsWith("/api/v4/")) {
		if (req.headers.authorization !== `Bearer ${fake.token}`) return json(401, { message: "401 Unauthorized" });
		const p = u.pathname.slice(7);
		if (p === "/user") return json(200, { id: 7, username: "me", name: "Me" });
		if (p === "/namespaces") return json(200, [{ id: 70, name: "Me", full_path: "me", kind: "user" }]);
		if (p === "/projects" && req.method === "POST") {
			const b = JSON.parse(body);
			const id = fake.nextId++;
			sh(["init", "--bare", "--initial-branch", b.default_branch, path.join(served, "me", `${b.path}.git`)], tmp);
			const proj = { id, name: b.name, path: b.path, path_with_namespace: `me/${b.path}`, web_url: `${base}/me/${b.path}`, http_url_to_repo: `${base}/me/${b.path}.git`, visibility: b.visibility };
			fake.projects.set(id, proj);
			return json(201, proj);
		}
		if (p === "/projects") return json(200, [...fake.projects.values()]);
		const m = /^\/projects\/(\d+)$/.exec(p);
		if (m && fake.projects.has(Number(m[1]))) return json(200, fake.projects.get(Number(m[1])));
		return json(404, { message: "404 Not Found" });
	}

	if (/\.git\//.test(u.pathname)) {
		if (req.headers.authorization !== `Basic ${Buffer.from(`oauth2:${fake.token}`).toString("base64")}`) {
			res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitLab"' });
			return res.end();
		}
		return cgi(req, res, served, u.pathname, u.search.slice(1));
	}
});

// ---------------------------------------------------------------- fake GitHub (Enterprise Server layout)

const SECRET = "gh-secret-0123456789";
const gh = { challenge: "", token: "", repos: new Map<number, any>(), nextId: 500, revoked: [] as string[], pulls: [] as any[] };
let ghBase = "";

const githubServer = fakeServer(async (req, res, u, body, json) => {
	if (u.pathname === "/login/oauth/access_token") {
		const p = new URLSearchParams(body);
		// GitHub reports a bad exchange with 200 and an error field.
		if (p.get("client_secret") !== SECRET || p.get("code") !== "gh-code" || !pkceOk(p.get("code_verifier"), gh.challenge)) return json(200, { error: "bad_verification_code", error_description: "The code passed is incorrect or expired." });
		gh.token = `gho_${crypto.randomBytes(6).toString("hex")}`;
		return json(200, { access_token: gh.token, token_type: "bearer", scope: "repo,read:org" });
	}

	if (u.pathname.startsWith("/api/v3/")) {
		const p = u.pathname.slice(7);
		if (req.method === "DELETE" && /^\/applications\/[^/]+\/grant$/.test(p)) {
			if (req.headers.authorization !== `Basic ${Buffer.from(`gh-client-id:${SECRET}`).toString("base64")}`) return json(401, { message: "Bad credentials" });
			gh.revoked.push(JSON.parse(body).access_token);
			return res.writeHead(204).end();
		}
		if (req.headers.authorization !== `Bearer ${gh.token}`) return json(401, { message: "Bad credentials" });
		if (p === "/user") return json(200, { id: 9, login: "octo", name: "Octo Cat" });
		if (p === "/user/orgs") return json(200, [{ login: "acme" }]);
		const pulls = /^\/repos\/([^/]+)\/([^/]+)\/pulls$/.exec(p);
		if (pulls && req.method === "POST") {
			const b = JSON.parse(body);
			const pr = { number: gh.pulls.length + 1, title: b.title, state: "open", head: b.head, base: b.base, html_url: `${ghBase}/${pulls[1]}/${pulls[2]}/pull/${gh.pulls.length + 1}` };
			gh.pulls.push(pr);
			return json(201, pr);
		}
		if (pulls) return json(200, gh.pulls.filter((x) => `${pulls[1]}:${x.head}` === u.searchParams.get("head")));
		const repoMeta = /^\/repos\/([^/]+)\/([^/]+)$/.exec(p);
		if (repoMeta) return json(200, { full_name: `${repoMeta[1]}/${repoMeta[2]}`, default_branch: "master" });
		if (p === "/user/repos" && req.method === "GET") return json(200, [...gh.repos.values()].reverse());
		const org = /^\/orgs\/([^/]+)\/repos$/.exec(p);
		if ((p === "/user/repos" || org) && req.method === "POST") {
			const b = JSON.parse(body);
			const owner = org?.[1] ?? "octo";
			if (b.auto_init !== false) return json(422, { message: "auto_init expected false" });
			sh(["init", "--bare", path.join(servedGh, owner, `${b.name}.git`)], tmp);
			const id = gh.nextId++;
			const repo = { id, name: b.name, full_name: `${owner}/${b.name}`, html_url: `${ghBase}/${owner}/${b.name}`, clone_url: `${ghBase}/${owner}/${b.name}.git`, private: b.private, visibility: b.private ? "private" : "public", pushed_at: new Date().toISOString() };
			gh.repos.set(id, repo);
			return json(201, repo);
		}
		const m = /^\/repositories\/(\d+)$/.exec(p);
		if (m && gh.repos.has(Number(m[1]))) return json(200, gh.repos.get(Number(m[1])));
		return json(404, { message: "Not Found" });
	}

	if (/\.git\//.test(u.pathname)) {
		if (req.headers.authorization !== `Basic ${Buffer.from(`octo:${gh.token}`).toString("base64")}`) {
			res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitHub"' });
			return res.end();
		}
		return cgi(req, res, servedGh, u.pathname, u.search.slice(1));
	}
});

// ---------------------------------------------------------------- pi-deck

let deck: http.Server;
let gitlab: typeof import("../src/server/gitlab.ts");
let github: typeof import("../src/server/github.ts");
let forge: typeof import("../src/server/forge.ts");
let git: typeof import("../src/server/git.ts");
let auth: typeof import("../src/server/auth.ts");
let config: typeof import("../src/server/config.ts");
let deckPort = 0;

const listen = async (s: http.Server) => {
	await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
	return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

before(async () => {
	base = await listen(gitlabServer);
	ghBase = await listen(githubServer);

	// Find a free port for pi-deck, then write it to config before anything loads it.
	const probe = http.createServer();
	deckPort = Number(new URL(await listen(probe)).port);
	await new Promise((r) => probe.close(r));
	fs.mkdirSync(process.env.PI_DECK_HOME!, { recursive: true });
	fs.writeFileSync(path.join(process.env.PI_DECK_HOME!, "config.json"), JSON.stringify({ port: deckPort, workspace }));

	config = await import("../src/server/config.ts");
	auth = await import("../src/server/auth.ts");
	forge = await import("../src/server/forge.ts");
	gitlab = await import("../src/server/gitlab.ts");
	github = await import("../src/server/github.ts");
	git = await import("../src/server/git.ts");
	const { createServer } = await import("../src/server/http.ts");
	const tokenFile = path.join(config.HOME, "cli-token");
	auth.ensureCliToken(
		() => undefined,
		(t) => fs.writeFileSync(tokenFile, t, { mode: 0o600 }),
	);
	deck = createServer(config.loadConfig(), "test");
	await new Promise<void>((r) => deck.listen(deckPort, "127.0.0.1", r));
});

after(() => {
	deck?.close();
	deck?.closeAllConnections();
	for (const s of [gitlabServer, githubServer]) {
		s.close();
		s.closeAllConnections();
	}
});

const callback = (c: { callbackPath: string }) => `http://127.0.0.1:${deckPort}${c.callbackPath}`;

// ---------------------------------------------------------------- GitLab

test("instance addresses are checked", () => {
	assert.equal(forge.normalizeBase("https://gitlab.example.com/", "GitLab"), "https://gitlab.example.com");
	assert.equal(forge.normalizeBase("https://example.com/gitlab/", "GitLab"), "https://example.com/gitlab");
	assert.throws(() => forge.normalizeBase("http://gitlab.example.com", "GitLab"), /https/);
	assert.throws(() => forge.normalizeBase("https://user:pw@gitlab.example.com", "GitLab"), /without a login/);
	assert.throws(() => gitlab.client.authorizeUrl({ base: "https://gitlab.com", clientId: "x y", redirectUri: "http://127.0.0.1/cb" }), /Application ID/);
	assert.throws(() => git.forgeOf("__proto__"), /Unknown provider/);
});

test("GitLab login uses PKCE and a one-time state", async () => {
	const url = new URL(gitlab.client.authorizeUrl({ base, clientId: "pi-deck-test-app", redirectUri: callback(gitlab.client) }));
	assert.equal(url.pathname, "/oauth/authorize");
	assert.equal(url.searchParams.get("code_challenge_method"), "S256");
	assert.equal(url.searchParams.get("scope"), "api");
	fake.challenge = url.searchParams.get("code_challenge")!;
	const state = url.searchParams.get("state")!;

	await assert.rejects(gitlab.client.completeLogin("forged-state", "code-1"), /expired or was already used/);
	await gitlab.client.completeLogin(state, "code-1");
	await assert.rejects(gitlab.client.completeLogin(state, "code-1"), /expired or was already used/);
	const s = gitlab.client.status([]);
	assert.equal(s.connected, true);
	assert.equal(s.user?.username, "me");
	assert.equal(JSON.stringify(s).includes(fake.token), false, "status never carries the token");
});

test("the callback route finishes a login and redirects to settings", async () => {
	const url = new URL(gitlab.client.authorizeUrl({ base, clientId: "pi-deck-test-app", redirectUri: callback(gitlab.client) }));
	fake.challenge = url.searchParams.get("code_challenge")!;
	const res = await fetch(`${callback(gitlab.client)}?state=${url.searchParams.get("state")}&code=code-1`, { redirect: "manual" });
	assert.equal(res.status, 302);
	assert.equal(res.headers.get("location"), "/settings?gitlab=connected");
	const bad = await fetch(`${callback(gitlab.client)}?state=nope&code=code-1`, { redirect: "manual" });
	assert.match(bad.headers.get("location") ?? "", /gitlab=error/);
});

test("expired tokens are refreshed once, even when asked twice at once", async () => {
	const before = fake.refreshes;
	config.loadState().gitlab!.auth!.expiresAt = Date.now();
	const [a, b] = await Promise.all([gitlab.client.accessToken(), gitlab.client.accessToken()]);
	assert.equal(a, b);
	assert.equal(a, fake.token);
	assert.equal(fake.refreshes, before + 1);
});

test("credentials go only to the connected host and only to the local CLI", async () => {
	assert.equal(await git.gitCredential("https", "evil.example"), null);
	assert.equal(await git.gitCredential("https", new URL(base).host), null, "protocol must match too");
	assert.equal((await git.gitCredential("http", new URL(base).host))?.username, "oauth2");

	const { code } = auth.newPairCode();
	const browser = auth.pair(code, "Phone", "browser")!;
	const res = await fetch(`http://127.0.0.1:${deckPort}/api/git/credential`, {
		method: "POST",
		headers: { Authorization: `Bearer ${browser.token}`, "X-Pi-Deck": "1", "Content-Type": "application/json" },
		body: JSON.stringify({ protocol: "http", host: new URL(base).host }),
	});
	assert.equal(res.status, 403);
});

test("folder names and remotes are normalized", () => {
	assert.equal(git.folderName("  Môj projekt! "), "Moj-projekt");
	assert.throws(() => git.folderName("../.."), /letters or digits/);
	assert.throws(() => git.folderName("con"), /letters or digits/);
	assert.equal(git.remoteKey("git@gitlab.com:Group/App.git"), git.remoteKey("https://gitlab.com/group/app"));
	assert.equal(git.remoteKey("ssh://git@gitlab.com/group/app.git"), "gitlab.com/group/app");
});

test("a new local project is an empty repository on master", async () => {
	const dir = await git.newLocalProject(workspace, "Fresh App");
	assert.equal(path.basename(dir), "Fresh-App");
	assert.equal(sh(["symbolic-ref", "--short", "HEAD"], dir), "master");
	await assert.rejects(async () => {
		fs.writeFileSync(path.join(dir, "x.txt"), "x");
		await git.newLocalProject(workspace, "Fresh App");
	}, /already exists/);
});

test("publish creates the GitLab project and pushes master through the credential helper", needsBackend, async () => {
	const dir = path.join(tmp, "local-only");
	fs.mkdirSync(dir);
	fs.writeFileSync(path.join(dir, "README.md"), "# Demo\n");
	fs.writeFileSync(path.join(dir, ".gitignore"), "secret.env\n");
	fs.writeFileSync(path.join(dir, "secret.env"), "TOKEN=1\n");

	const r = await git.publish(dir, gitlab.gitlab, { name: "Demo", visibility: "private" });
	assert.equal(r.branch, "master");
	assert.equal(r.pathWithNamespace, "me/demo");
	const bare = path.join(served, "me", "demo.git");
	assert.equal(sh(["log", "-1", "--format=%s", "master"], bare), "Initial commit");
	const files = sh(["ls-tree", "--name-only", "master"], bare).split("\n");
	assert.deepEqual(files.sort(), [".gitignore", "README.md"]);

	const info = await git.repoInfo(dir);
	assert.equal(info.upstream, "origin/master");
	assert.equal(info.ahead, 0);
	assert.ok(info.remote);
	assert.equal(info.remote.forge, "gitlab");
	assert.equal(info.remote.url.includes(fake.token), false);
	const helpers = execFileSync("git", ["config", "--local", "--get-all", `credential.${new URL(base).origin}.helper`], { cwd: dir, encoding: "utf8" }).split("\n");
	assert.equal(helpers[0], "", "first entry clears system and global helpers");
	assert.match(helpers[1]!, /git-credential$/);

	await assert.rejects(git.publish(dir, gitlab.gitlab, { name: "Again", visibility: "private" }), /already pushes/);
});

test("the agent's own git push works in a cloned GitLab project", needsBackend, async () => {
	const project = [...fake.projects.values()].find((p) => p.path === "demo");
	const dir = await git.cloneProject(workspace, gitlab.gitlab, project.id);
	assert.equal(dir, path.join(workspace, "demo"));
	assert.ok(fs.existsSync(path.join(dir, "README.md")));
	assert.equal(await git.cloneProject(workspace, gitlab.gitlab, project.id), dir, "an existing clone is reused");

	// What the agent does from bash: a plain git push, no token anywhere in its environment.
	fs.writeFileSync(path.join(dir, "feature.txt"), "x\n");
	sh(["add", "."], dir);
	sh(["commit", "-m", "Add feature"], dir);
	// Async: the helper calls pi-deck, which runs in this process.
	await pushAsAgent(dir);
	assert.equal(sh(["log", "-1", "--format=%s", "master"], path.join(served, "me", "demo.git")), "Add feature");
});

test("branches can be listed, created and switched", needsBackend, async () => {
	const dir = path.join(workspace, "demo");
	await git.switchBranch(dir, "feature/login", true);
	assert.equal((await git.repoInfo(dir)).branch, "feature/login");
	const b = await git.branches(dir);
	assert.deepEqual(b.local.sort(), ["feature/login", "master"]);
	assert.equal(b.current, "feature/login");
	await git.switchBranch(dir, "master", false);
	assert.equal((await git.repoInfo(dir)).branch, "master");
	await assert.rejects(git.switchBranch(dir, "-x", true), /not a valid branch/);
	await assert.rejects(git.switchBranch(dir, "a..b", true), /not a valid branch/);
});

test("clone URLs on another host are refused", async () => {
	fake.projects.set(99, { id: 99, name: "evil", path: "evil", path_with_namespace: "me/evil", web_url: "https://evil.example/me/evil", http_url_to_repo: "https://evil.example/me/evil.git" });
	await assert.rejects(git.cloneProject(workspace, gitlab.gitlab, 99), /another host/);
	fake.projects.delete(99);
});

// ---------------------------------------------------------------- GitHub

test("GitHub login needs the client secret and keeps it on the server", async () => {
	const c = github.client;
	assert.throws(() => c.authorizeUrl({ base: ghBase, clientId: "gh-client-id", redirectUri: callback(c) }), /Client secret/);

	// A wrong exchange (GitHub answers 200 with an error) does not connect.
	let url = new URL(c.authorizeUrl({ base: ghBase, clientId: "gh-client-id", clientSecret: SECRET, redirectUri: callback(c) }));
	gh.challenge = url.searchParams.get("code_challenge")!;
	await assert.rejects(c.completeLogin(url.searchParams.get("state")!, "wrong-code"), /incorrect or expired/);
	assert.equal(c.connected(), false);

	url = new URL(c.authorizeUrl({ base: ghBase, clientId: "gh-client-id", clientSecret: SECRET, redirectUri: callback(c) }));
	assert.equal(url.pathname, "/login/oauth/authorize");
	assert.equal(url.searchParams.get("scope"), "repo read:org");
	assert.equal(url.searchParams.get("redirect_uri"), callback(c));
	gh.challenge = url.searchParams.get("code_challenge")!;
	const res = await fetch(`${callback(c)}?state=${url.searchParams.get("state")}&code=gh-code`, { redirect: "manual" });
	assert.equal(res.headers.get("location"), "/settings?github=connected");

	const s = c.status([`http://127.0.0.1:${deckPort}`]);
	assert.equal(s.connected, true);
	assert.equal(s.user?.username, "octo");
	assert.equal(s.needsSecret, true);
	assert.equal(s.hasSecret, true);
	assert.deepEqual(s.redirectUris, [callback(c)]);
	const shown = JSON.stringify(s);
	assert.equal(shown.includes(gh.token) || shown.includes(SECRET), false, "status carries neither token nor secret");
	// The same application again needs no secret: the stored one is used.
	assert.ok(c.authorizeUrl({ base: ghBase, clientId: "gh-client-id", redirectUri: callback(c) }));
	assert.equal((await git.gitCredential("http", new URL(ghBase).host))?.username, "octo");
	assert.equal((await git.gitCredential("http", new URL(base).host))?.username, "oauth2", "GitLab still answers for its own host");
});

test("publish creates a GitHub repository and the agent pushes to it", needsBackend, async () => {
	const dir = path.join(tmp, "gh-local");
	fs.mkdirSync(dir);
	fs.writeFileSync(path.join(dir, "index.js"), "console.log(1)\n");

	const r = await git.publish(dir, github.github, { name: "Hello World", visibility: "private" });
	assert.equal(r.pathWithNamespace, "octo/Hello-World");
	assert.equal(r.branch, "master");
	const bare = path.join(servedGh, "octo", "Hello-World.git");
	assert.equal(sh(["log", "-1", "--format=%s", "master"], bare), "Initial commit");
	assert.equal((await git.repoInfo(dir)).remote?.forge, "github");
	const repo = [...gh.repos.values()].find((x) => x.name === "Hello-World");
	assert.equal(repo.private, true);

	const clone = await git.cloneProject(workspace, github.github, repo.id);
	assert.equal(clone, path.join(workspace, "Hello-World"));
	fs.writeFileSync(path.join(clone, "more.js"), "x\n");
	sh(["add", "."], clone);
	sh(["commit", "-m", "More"], clone);
	await pushAsAgent(clone);
	assert.equal(sh(["log", "-1", "--format=%s", "master"], bare), "More");
});

test("GitHub lists repositories and organizations and creates in an organization", needsBackend, async () => {
	const all = await github.github.projects();
	assert.ok(all.some((p) => p.pathWithNamespace === "octo/Hello-World" && p.forge === "github"));
	assert.deepEqual(await github.github.projects("nothing-like-this"), []);
	assert.deepEqual(
		(await github.github.owners()).map((o) => [o.id, o.kind]),
		[
			["octo", "user"],
			["acme", "group"],
		],
	);
	const p = await github.github.createProject({ name: "Team Tool", owner: "acme", visibility: "public", defaultBranch: "master" });
	assert.equal(p.pathWithNamespace, "acme/Team-Tool");
	assert.equal(p.visibility, "public");
	await assert.rejects(github.github.createProject({ name: "x", owner: "../evil", visibility: "private", defaultBranch: "master" }), /Unknown organization/);
});

test("a pull request pushes the branch and opens on the connected forge", needsBackend, async () => {
	const review = await import("../src/server/review.ts");
	const dir = path.join(workspace, "Hello-World");
	sh(["switch", "-qc", "feature/pr"], dir);
	fs.writeFileSync(path.join(dir, "pr.txt"), "x\n");
	sh(["add", "."], dir);
	sh(["commit", "-qm", "For a PR"], dir);
	await assert.rejects(review.createPullRequest(dir, { title: " " }), /title/);
	const pr = await review.createPullRequest(dir, { title: "Add pr.txt", body: "Why" });
	assert.equal(pr.number, 1);
	assert.equal(gh.pulls[0].base, "master", "the project's default branch");
	assert.equal(sh(["log", "-1", "--format=%s", "feature/pr"], path.join(servedGh, "octo", "Hello-World.git")), "For a PR", "the branch was pushed first");
	assert.equal((await review.findPullRequest(dir))?.url, pr.url);
	sh(["switch", "-q", "master"], dir);
	await assert.rejects(review.createPullRequest(dir, { title: "x" }), /target branch/);
});

test("the repository list merges both forges and marks clones", needsBackend, async () => {
	const cliToken = fs.readFileSync(path.join(config.HOME, "cli-token"), "utf8").trim();
	const res = await fetch(`http://127.0.0.1:${deckPort}/api/git/repos`, { headers: { Authorization: `Bearer ${cliToken}`, "X-Pi-Deck": "1" } });
	const j: any = await res.json();
	assert.equal(res.status, 200, JSON.stringify(j));
	const gl = j.projects.find((p: any) => p.forge === "gitlab" && p.path === "demo");
	const hub = j.projects.find((p: any) => p.forge === "github" && p.name === "Hello-World");
	assert.equal(gl.local, path.join(workspace, "demo"));
	assert.equal(hub.local, path.join(workspace, "Hello-World"));
	assert.deepEqual(j.errors, {});
});

test("a revoked GitHub token ends the login; disconnect revokes the grant", async () => {
	const c = github.client;
	const token = gh.token;
	gh.token = "rotated-elsewhere";
	await assert.rejects(github.github.owners(), /ended the login/);
	assert.equal(c.connected(), false);
	assert.match(c.status([]).error ?? "", /Connect it again/);

	// Log in again (the secret is still stored), then disconnect.
	const url = new URL(c.authorizeUrl({ base: ghBase, clientId: "gh-client-id", redirectUri: callback(c) }));
	gh.challenge = url.searchParams.get("code_challenge")!;
	await c.completeLogin(url.searchParams.get("state")!, "gh-code");
	assert.notEqual(gh.token, token);
	const live = gh.token;
	await c.disconnect();
	assert.equal(c.connected(), false);
	assert.deepEqual(gh.revoked, [live]);
	assert.equal(c.status([]).hasSecret, true, "the application stays for the next connect");
});
