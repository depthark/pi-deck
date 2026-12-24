# pi-deck: notes for agents working on this repo

pi-deck is a web app (PWA) plus a small Node server that drives the pi coding agent through its
SDK (`@earendil-works/pi-coding-agent`). Read this before changing code.

**Setting pi-deck up for a user** (install, autostart, pairing, phone through Tailscale,
integrations) is a separate job: follow the skill
[`agents/skills/pi-deck-setup/SKILL.md`](agents/skills/pi-deck-setup/SKILL.md). The README's
setup prompt points agents there. Keep the skill in step with the CLI and the README.

## Layout

| Path | What |
|---|---|
| `src/shared/protocol.ts` | Every type that crosses the wire (REST bodies, WebSocket events). Change here first. |
| `src/shared/steps.ts` | Text helpers both sides use: a tool call in one line, the first line of an answer (the board's "last step"). |
| `src/server/cli.ts` | Entry: starts the server, or talks to a running one (`notify`, `pair`, `remote`, `service`, `doctor`). |
| `src/server/http.ts` | Routes, static files, WebSocket, security headers. All request checks happen here. |
| `src/server/auth.ts` | Pairing codes, device tokens, Host / Tailscale / Origin checks. |
| `src/server/hub.ts` | Sessions pi-deck runs: create/open, SDK event → chat items, approvals, extension dialogs, notifications. |
| `src/server/watcher.ts` | Every session file on disk (pi's folder + `config.watch`): polling, incremental reads, search, relays. |
| `src/server/wire.ts` | pi messages → `ChatItem`s (shared by hub and watcher), image store, images found in text (file paths, base64), clipping. |
| `src/server/notify.ts` | Notification history, Web Push (VAPID), subscription checks; no notification for a session open in a visible window. |
| `src/server/integrations.ts` | llama.cpp, nvidia-smi, WattLlama, speech to text, configured actions. |
| `src/server/forge.ts` | What GitHub and GitLab share: OAuth (code + PKCE, own app per install), token storage and serialized refresh, API calls, clone URL and credential host checks. |
| `src/server/gitlab.ts` | GitLab on `forge.ts`: projects, namespaces, project creation (no client secret). |
| `src/server/github.ts` | GitHub / Enterprise Server on `forge.ts` (OAuth App, client secret): repositories, organizations, repository creation. |
| `src/server/meta.ts` | Name, pin and color the user gives a session (by session id in `state.json`). |
| Agent states | `SessionSummary` carries `done` (decorated in `meta.ts`: a finished run after `state.seen[key]`, and nobody viewing), `activity` (hub: tool start / answer end; watcher: last assistant message) and `ask` (first pending approval). Opening or leaving a session marks it seen (`http.ts` on the client's `viewing` keys: a chat, or the board's panels). The web app's words and marks are in `components/AgentState.tsx`; `Board.tsx` is the Agents tab (cards in the sidebar, up to four `Chat` panels with `pane`). Several views may watch a session: `socket.watch(key)` is counted and returns its release. |
| `src/server/trash.ts` | Deleting a session: moves the file to `~/.pi-deck/trash`, restores it (Undo), empties after 30 days. Only pi-deck and default pi sessions; refuses working, recently changed terminal and other programs' sessions. |
| `src/server/processes.ts` | Programs a finished tool call left running: process-table sampling while tools run, orphans named by the command, Stop (tracked pids only). |
| `src/server/usage.ts` | Usage across all pi session files (incremental reads, answers counted once by entry id and time) plus the energy ledger `energy.jsonl`. |
| `src/server/files.ts` | The session folder's files: project index for `@`, listings, read (text, image, binary), save with an mtime check; `inside()` keeps every path in the folder. |
| `src/server/review.ts` | Review: staged and unstaged hunks, per-hunk and per-file actions (`git apply` on patches rebuilt from git's diff), commit, push, pull / merge requests through `forge.ts`. |
| `src/server/terminal.ts` | PTY terminals per session (`@lydell/node-pty`, loaded on first use), scrollback, the `/ws/term/<id>` socket. |
| `src/server/worktrees.ts` | Isolated worktrees: create (`pi/<name>` in `~/.pi-deck/worktrees`), merge into the base, remove. |
| `src/server/git.ts` | Folder state for the repo bar, local repositories, clone, new local project, publish, credential helper setup. |
| `src/server/pi.ts` | SDK access: model runtime, resource loader with the CLI's built-in extensions, status overview. |
| `src/server/config.ts` | `~/.pi-deck/config.json` (user) and `state.json` (pi-deck, secrets, owner-only). |
| `desktop/` | Electron app: `main.ts` runs `dist/server/cli.js` in a utility process (or uses a running server), the window, tray, quick prompt, native notifications, updates; `preload.cts` is the only bridge to the page (`window.piDeckDesktop`, used by `src/web/lib/desktop.ts`). Packaged by `electron-builder.yml`; `.github/workflows/release.yml` builds installers for a release. |
| `src/web/` | React 19 + Vite + Tailwind 4 app. `lib/` holds store, socket, API, media, `tools.ts` (tool calls in words, diffs); `components/` the screens (`Steps.tsx` renders tool calls, `Activity.tsx` the working line, Activity and Changes sheets). |
| `agents/skills/` | Skills for agents that use pi-deck: `pi-deck-setup` installs and configures it for a user. |
| `docs/` | GitHub Pages site (`index.html`, `assets/`) and `competitive-analysis.md`. |
| `scripts/demo.mjs` | `npm run demo`: a separate pi-deck with made-up sessions on port 4399, for screenshots. |
| `public/` | `sw.js` (push + offline shell), manifest, icons. |
| `test/` | `node --test` unit tests (run with type stripping, no build). |

## How data flows

- The hub subscribes to each `AgentSession` and turns events into `ChatItem`s. Text deltas are
  batched (40 ms) and sent as `delta` events; everything else as whole items.
- The watcher reads session `.jsonl` files incrementally (byte offset) every 4 s. It builds chat
  items only while a client watches that session.
- Session keys are a hash of the file path (`keyForPath`), so the same file has the same key in
  the hub and the watcher.
- Clients subscribe to sessions over the WebSocket (`watch`), fetch a snapshot over REST, then
  apply events. After a reconnect they reload, because missed events are not replayed.

## Rules that must hold

- **Loopback only.** The server binds 127.0.0.1. Remote access is `tailscale serve`. Never add a
  way to bind 0.0.0.0 without the explicit `PI_DECK_ALLOW_NON_LOOPBACK` override.
- **Every request passes `checkOrigin`** (Host allowlist, Tailscale login). Every `/api` route
  except `POST /api/pair` needs a device. Every non-GET needs `X-Pi-Deck: 1` and a same-origin
  Origin. The WebSocket upgrade checks the same.
- **Tokens are stored hashed.** Never log a token, a pairing code after it is printed, or a push
  endpoint's full URL.
- **No shell.** Actions run with `spawn(..., { shell: false })`. Never build a command string.
- **Model output is untrusted.** Markdown goes through DOMPurify; remote images are dropped;
  links get `rel="noopener noreferrer nofollow"`.
- **Server-side fetches go only to configured URLs** (llama.cpp, WattLlama, STT, relays), the connected GitHub / GitLab instance, or
  known push services (`PUSH_HOSTS` in `notify.ts`).
- **The desktop shell trusts only pi-deck's pages.** Windows are sandboxed with context isolation;
  navigation and new windows outside the server's origin open in the browser; every IPC handler
  checks the sender's frame URL. The preload exposes a fixed list of calls, never `ipcRenderer`.
- **Recordings never touch disk.** Audio for speech to text stays in memory.
- **GitHub and GitLab tokens stay on the server** (and the GitHub client secret). They live in `state.json`, go to git only through
  `POST /api/git/credential` (CLI device on loopback, connected host only), and never into the
  agent's environment, a remote URL, a log or a response to the browser. Clone URLs from the API
  must be on the connected instance. Refreshes are serialized because GitLab rotates refresh
  tokens. A forge is a `Forge` (`forge.ts`); add one there and in `git.FORGES`, not in the routes.
- **Images named in text are read from disk** (`mediaOf` in `wire.ts`): only existing raster
  files (png, jpeg, webp, gif) up to 15 MB, at most 6 per item, served from the in-memory store
  by content hash. Never serve a path directly.
- **git runs without a shell**, with prompts off, and user input (branch names, URLs, paths) only
  after `--` or validated (`check-ref-format`, `folderName`). Branch switches and publishing
  only while the session is idle.
- **`cli.ts` imports the server lazily.** `pi-deck git-credential` runs on every push and must
  start fast; keep heavy imports (pi SDK) out of its top level. It must read stdin to the end
  for every operation, or git reports a successful push as failed.
- **Background processes are stopped only by pid from `processes.ts`'s own tracking**, after
  checking the start time again (pids are reused). Never kill by name or by a pid from a request.
- **Terminals are as powerful as the agent**: any paired device can open one. They use the same
  Host, Origin and device checks as `/ws` (one upgrade handler), only in the session's folder,
  closed with the session's key only, at most 12, idle ones killed after 12 hours and all of them
  on shutdown. Input is capped per message; the scrollback is capped at 256 kB.
- **Messages are named by position for rewind and fork.** Chat items carry run ids while a run
  streams, so the client sends the n-th user message and the hub finds it on the current branch.
  Rewind, fork and branch switches need an idle session (`idleLive`). Forking uses a second
  `SessionManager` on the file: branching moves the manager it runs on to the new file.
- **Every file path goes through `files.inside()`**: relative to the session folder, real path
  inside it (symlinks and junctions), and for paths that do not exist yet, the nearest existing
  ancestor inside it. Saving compares the mtime the client read.
- **Voice calls** (`src/web/lib/call.ts`): recordings and spoken answers live in memory only. What is
  read aloud is decided in `src/shared/speech.ts`. A spoken turn runs with thinking off and restores the
  level when it settles; a spoken message over an answer aborts it, but never a running tool.
- **Review never applies a patch from the client.** The client names a hunk by id; the server
  finds it in git's current diff and builds the patch itself. Git-changing review routes use
  `idleRoot` (refused while the agent works).
- **Worktree changes only while the session is idle**, like branch switches. Removing unmerged
  work or uncommitted changes needs an explicit second confirmation (`force`).
- **Sheets render through a portal** (`Sheet` in `ui.tsx`): the composer and header use
  `backdrop-filter`, which would clip a fixed overlay inside them.
- **Docs and screenshots carry no personal data.** Use `npm run demo` for screenshots; no real
  paths, host names, user names or tokens in the repository.
- **The UI stays universal.** No persona, name or art from any one user's setup in the app. π's
  lines come from `src/web/lib/persona.ts`.

## Commands

```bash
npm run dev         # server (watch) + Vite dev server with proxy
npm test            # unit tests
npm run typecheck   # server and web
npm run build       # dist/web, dist/server
npm run demo        # separate pi-deck with made-up sessions on :4399
npm run desktop     # build and run the desktop app (uses a running pi-deck if there is one)
npm run dist:desktop  # installer for this system in release/
```

## Conventions

- TypeScript, ESM, Node 22.19+ (pi SDK requirement). Server files import siblings with `.ts` extensions (rewritten on
  build) and use only erasable syntax, so `node --experimental-strip-types` runs them directly.
- Tabs, double quotes, `const`, small modules. Comments explain why, not what.
- UI copy: plain, active, from the user's side ("Push to this device", not "Web Push subscription").
- Touch targets at least 44 px on phones, visible focus, light and dark from the same tokens.
- Update `CHANGELOG.md` in the same commit as any user-visible change, and README when setup or
  configuration changes.
