// GitLab login, token refresh, the git credential helper, cloning, publishing and branches, against
// a fake GitLab: OAuth + API in JS, repositories served by the real `git http-backend`.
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
fs.mkdirSync(workspace, { recursive: true });
fs.mkdirSync(served, { recursive: true });

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@example.com" };
Object.assign(process.env, gitEnv);
const sh = (args: string[], cwd: string) => execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();

const backend = path.join(sh(["--exec-path"], tmp), process.platform === "win32" ? "git-http-backend.exe" : "git-http-backend");
const haveBackend = fs.existsSync(backend);

// ---------------------------------------------------------------- fake GitLab

const fake = { challenge: "", token: "", refresh: "", refreshes: 0, projects: new Map<number, any>(), nextId: 1 };
let base = "";

function cgi(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, query: string): void {
	const child = spawn(backend, [], {
		env: {
			...process.env,
			GIT_PROJECT_ROOT: served,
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
	});
}

const fakeServer = http.createServer(async (req, res) => {
	const u = new URL(req.url!, base);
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

	if (u.pathname === "/oauth/token") {
		const p = new URLSearchParams(body);
		if (p.get("grant_type") === "authorization_code") {
			const ok = p.get("code") === "code-1" && crypto.createHash("sha256").update(p.get("code_verifier")!).digest("base64url") === fake.challenge;
			if (!ok) return json(400, { error: "invalid_grant" });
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
		const expected = `Basic ${Buffer.from(`oauth2:${fake.token}`).toString("base64")}`;
		if (req.headers.authorization !== expected) {
			res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitLab"' });
			return res.end();
		}
		return cgi(req, res, u.pathname, u.search.slice(1));
	}
	res.writeHead(404).end();
});

// ---------------------------------------------------------------- pi-deck

let deck: http.Server;
let gitlab: typeof import("../src/server/gitlab.ts");
let git: typeof import("../src/server/git.ts");
let auth: typeof import("../src/server/auth.ts");
let deckPort = 0;

before(async () => {
	await new Promise<void>((r) => fakeServer.listen(0, "127.0.0.1", r));
	base = `http://127.0.0.1:${(fakeServer.address() as AddressInfo).port}`;

	// Find a free port for pi-deck, then write it to config before anything loads it.
	const probe = http.createServer();
	await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
	deckPort = (probe.address() as AddressInfo).port;
	await new Promise((r) => probe.close(r));
	fs.mkdirSync(process.env.PI_DECK_HOME!, { recursive: true });
	fs.writeFileSync(path.join(process.env.PI_DECK_HOME!, "config.json"), JSON.stringify({ port: deckPort, workspace }));

	const config = await import("../src/server/config.ts");
	auth = await import("../src/server/auth.ts");
	gitlab = await import("../src/server/gitlab.ts");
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
	fakeServer.close();
	fakeServer.closeAllConnections();
});

test("instance addresses are checked", () => {
	assert.equal(gitlab.normalizeBase("https://gitlab.example.com/"), "https://gitlab.example.com");
	assert.equal(gitlab.normalizeBase("https://example.com/gitlab/"), "https://example.com/gitlab");
	assert.throws(() => gitlab.normalizeBase("http://gitlab.example.com"), /https/);
	assert.throws(() => gitlab.normalizeBase("https://user:pw@gitlab.example.com"), /without a login/);
	assert.throws(() => gitlab.authorizeUrl("https://gitlab.com", "x y", "http://127.0.0.1/cb"), /Application ID/);
});

test("login uses PKCE and a one-time state", async () => {
	const url = new URL(gitlab.authorizeUrl(base, "pi-deck-test-app", `http://127.0.0.1:${deckPort}${gitlab.CALLBACK_PATH}`));
	assert.equal(url.searchParams.get("code_challenge_method"), "S256");
	assert.equal(url.searchParams.get("scope"), "api");
	fake.challenge = url.searchParams.get("code_challenge")!;
	const state = url.searchParams.get("state")!;

	await assert.rejects(gitlab.completeLogin("forged-state", "code-1"), /expired or was already used/);
	await gitlab.completeLogin(state, "code-1");
	await assert.rejects(gitlab.completeLogin(state, "code-1"), /expired or was already used/);
	const s = gitlab.status([]);
	assert.equal(s.connected, true);
	assert.equal(s.user?.username, "me");
	assert.equal(JSON.stringify(s).includes(fake.token), false, "status never carries the token");
});

test("the callback route finishes a login and redirects to settings", async () => {
	const url = new URL(gitlab.authorizeUrl(base, "pi-deck-test-app", `http://127.0.0.1:${deckPort}${gitlab.CALLBACK_PATH}`));
	fake.challenge = url.searchParams.get("code_challenge")!;
	const res = await fetch(`http://127.0.0.1:${deckPort}${gitlab.CALLBACK_PATH}?state=${url.searchParams.get("state")}&code=code-1`, { redirect: "manual" });
	assert.equal(res.status, 302);
	assert.equal(res.headers.get("location"), "/settings?gitlab=connected");
	const bad = await fetch(`http://127.0.0.1:${deckPort}${gitlab.CALLBACK_PATH}?state=nope&code=code-1`, { redirect: "manual" });
	assert.match(bad.headers.get("location") ?? "", /gitlab=error/);
});

test("expired tokens are refreshed once, even when asked twice at once", async () => {
	const { loadState } = await import("../src/server/config.ts");
	const before = fake.refreshes;
	loadState().gitlab!.auth!.expiresAt = Date.now();
	const [a, b] = await Promise.all([gitlab.accessToken(), gitlab.accessToken()]);
	assert.equal(a, b);
	assert.equal(a, fake.token);
	assert.equal(fake.refreshes, before + 1);
});

test("credentials go only to the connected host and only to the local CLI", async () => {
	assert.equal(await gitlab.gitCredential("https", "evil.example"), null);
	assert.equal(await gitlab.gitCredential("https", new URL(base).host), null, "protocol must match too");
	assert.equal((await gitlab.gitCredential("http", new URL(base).host))?.username, "oauth2");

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

test("publish creates the project and pushes master through the credential helper", { skip: !haveBackend && "git http-backend not found" }, async () => {
	const dir = path.join(tmp, "local-only");
	fs.mkdirSync(dir);
	fs.writeFileSync(path.join(dir, "README.md"), "# Demo\n");
	fs.writeFileSync(path.join(dir, ".gitignore"), "secret.env\n");
	fs.writeFileSync(path.join(dir, "secret.env"), "TOKEN=1\n");

	const r = await git.publish(dir, { name: "Demo", visibility: "private" });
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
	assert.equal(info.remote.url.includes(fake.token), false);
	const helpers = execFileSync("git", ["config", "--local", "--get-all", `credential.${new URL(base).origin}.helper`], { cwd: dir, encoding: "utf8" }).split("\n");
	assert.equal(helpers[0], "", "first entry clears system and global helpers");
	assert.match(helpers[1]!, /git-credential$/);

	await assert.rejects(git.publish(dir, { name: "Again", visibility: "private" }), /already pushes/);
});

test("the agent's own git push works in a cloned project", { skip: !haveBackend && "git http-backend not found" }, async () => {
	const project = [...fake.projects.values()].find((p) => p.path === "demo");
	const dir = await git.cloneProject(workspace, project.id);
	assert.equal(dir, path.join(workspace, "demo"));
	assert.ok(fs.existsSync(path.join(dir, "README.md")));
	assert.equal(await git.cloneProject(workspace, project.id), dir, "an existing clone is reused");

	// What the agent does from bash: a plain git push, no token anywhere in its environment.
	fs.writeFileSync(path.join(dir, "feature.txt"), "x\n");
	sh(["add", "."], dir);
	sh(["commit", "-m", "Add feature"], dir);
	// Async: the helper calls pi-deck, which runs in this process.
	await promisify(execFile)("git", ["push"], { cwd: dir, env: { ...gitEnv, GIT_TERMINAL_PROMPT: "0" }, timeout: 60_000 });
	assert.equal(sh(["log", "-1", "--format=%s", "master"], path.join(served, "me", "demo.git")), "Add feature");
});

test("branches can be listed, created and switched", { skip: !haveBackend && "git http-backend not found" }, async () => {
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
	await assert.rejects(git.cloneProject(workspace, 99), /another host/);
});
