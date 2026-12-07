# Plan: pi-deck 0.4

Structured along CRISP-DM (business understanding, data understanding, data preparation, modeling,
evaluation, deployment), adapted to a product release: "data" is what pi, git and the operating
system expose; "modeling" is design and implementation.

## 1. Business understanding

**Goal.** Daily work from the phone and the PC: the whole loop (task, changes, terminal, commit,
pull request) without opening an editor, phone first.

**Success criteria (all four):**

1. **Acceptance scenario on an iPhone**, no PC involved: start a task in an isolated worktree, read
   the diff, comment on a line, let the agent fix it, run the tests in the terminal, commit, open a
   pull request.
2. **Parity table**: every row of pi-web, pi-desktop and pi-app in
   [competitive-analysis.md](competitive-analysis.md) has an equivalent in pi-deck or a stated "no".
3. **Quality**: tests for every feature, CI green on Windows, macOS and Linux, security and
   performance audit without open High findings.
4. **Release 0.4.0** with desktop installers on GitHub Releases and an updated website.

**Release cadence.** One patch release per group (0.3.1 to 0.3.4), each deployed on the
maintainer's machine; 0.4.0 at the end with the desktop app.

**Constraints.** Universal UI (no personal setup in the app), no secrets in the repository,
loopback plus Tailscale only, design system kept (tokens, π), the unslop and Apple HIG reviews
applied to every new screen.

## 2. Data understanding

What the platform gives us, checked against pi SDK 1.8 and the tools on hand:

| Need | Source | Notes |
|---|---|---|
| Session tree | `SessionManager.getTree()`, `getBranch()`, entries with `id`/`parentId` | Every session file is already a tree. |
| Rewind | `AgentSession.navigateTree(entryId)` | Same file; returns the user text when the target is a user message (for the composer). |
| Fork | `SessionManager.createBranchedSession(leafId)` | New file with the path to `leafId`; open it with the hub. |
| Thinking level | `AgentSession.setThinkingLevel()`, `getAvailableThinkingLevels()` | Clamped per model. |
| Usage | assistant messages carry `usage` {input, output, cacheRead, cacheWrite, cost.total}, `model`, `timestamp` | Every session file on the machine (pi, terminal, watched programs). Energy: WattLlama readings per run where available (hub already computes Wh per message). |
| Worktrees | `git worktree add/list/remove`, branch `pi/<name>` | Location `~/.pi-deck/worktrees/<repo>-<name>`. |
| Hunks | `git diff -U3` per file, `git apply --cached` / `-R` with a one-hunk patch | Untracked files: stage as a whole. |
| Pull requests | GitHub `POST /repos/{o}/{r}/pulls`, GitLab `POST /projects/:id/merge_requests` | Through the connected forge; owner/repo from the origin URL. |
| Terminal | a PTY (`@lydell/node-pty`, prebuilt, N-API) + xterm.js | npm 12 blocks install scripts: the package must ship prebuilt binaries. Shell: Git Bash or PowerShell on Windows, `$SHELL` elsewhere. |
| Files | `git ls-files --cached --others --exclude-standard`, else a bounded walk | For `@` search and the browser; paths kept inside the session folder (realpath check). |
| Desktop | Electron 45 (Node 24), `utilityProcess` for the server, electron-builder 26, electron-updater 6 | Notification actions and inline reply on macOS and Windows. Unsigned builds: SmartScreen and Gatekeeper warn; macOS cannot auto-install updates. |

Baseline UI review (unslop-anything, `.unslop-anything/visits/2026-12-07-0740-list-chat.md`):
18/24. Fix first: `--faint` contrast (2.3 to 3.0:1), repo bar overflow at 375 px, full titles,
a separate Activity glyph.

## 3. Data preparation (server layer per group)

- `worktrees.ts`: create, list, merge, remove; session target `{ kind: "worktree", repo, name }`.
- `terminal.ts`: PTY registry per session, own WebSocket (`/ws/term`), same auth and Origin checks,
  scrollback for reattaching, killed with the session or after idle.
- `git.ts` additions: hunks, stage/unstage/revert, commit, push, PR via `forge.ts`.
- `files.ts`: project file index (cached), directory listing, read (1 MB, text or image), write with
  an mtime check against lost edits.
- `usage.ts`: incremental aggregation over all session files (by day, model, session, project),
  cached by file size and mtime.
- `hub.ts`: tree, rewind, fork, thinking level.

## 4. Modeling (design and build), in order

| Release | Group | Contents |
|---|---|---|
| 0.3.1 ✓ | Worktrees + terminal | "Isolated worktree" in New session; repo bar shows the worktree with Merge, PR, Remove. Terminal sheet (full screen on phones, bottom panel on wide screens) with tabs and a key row (Esc, Tab, Ctrl, arrows, paste) on touch screens. Review fixes: contrast, repo bar wrap, titles, Activity glyph. |
| 0.3.2 ✓ | Review | Changes sheet becomes Review: per-hunk stage, unstage, revert (with confirmation), whole-file actions; line comments sent to the agent; commit message (suggested by the session's model on request), Commit, Commit + Push; Create pull/merge request and its link. |
| 0.3.3 ✓ | Files | `@` in the composer searches project files; file browser (tree, code with highlighting, images, Markdown), editor with save and conflict check, "insert path:line". |
| 0.3.4 ✓ | Sessions | Tree view of the session; Rewind here (text back in the composer) and Fork to a new session from any user message; thinking level next to the model; Usage on the Status screen (tokens, cost, Wh by day, model, project). |
| 0.4.0 ✓ | Desktop + release | Electron app (already started: tray with state, native notifications with Allow/Deny and reply, badge, Ctrl+Alt+Space quick prompt, close to tray, start at login, auto-update), CI release workflow for Windows, macOS, Linux, README update, GitHub description. Website with the css-first skill: icons on the feature cards, an animated π in the header, an FAQ (`<details>` with animated open), scroll-driven entrance of sections (only with `prefers-reduced-motion: no-preference`, gated with `@supports`). In the app, plain CSS where Tailwind falls short (`@starting-style` for sheets, `interpolate-size` for disclosure). |

Every group: design from the phone first, the design system's tokens, 44 px targets, keyboard
and screen reader names, light and dark.

## 5. Evaluation

Per group, before its release:

- Unit and integration tests (fake forges, real git, a real PTY), CI on three systems.
- unslop-anything `follow-up` on the changed screens (score must not drop; Access ≥ 3), HIG check.
- Security review of the new routes (auth, Origin, path checks, idle-only for git changes) and a
  performance pass (no work per streamed token, bounded sampling and caches).
- Live check on the maintainer's machine with the local model.

For 0.4.0: the iPhone acceptance scenario (needs the maintainer's phone), the parity table, the
audit document, installers built by CI.

## 6. Deployment

Per release: version bump, CHANGELOG, tag, GitHub release with notes, restart of the maintainer's
pi-deck. 0.4.0 also: installers on the release, the website, the repository description and
topics, and on the maintainer's machine the desktop app replaces the Startup-folder launcher.

## Risks

- PTY binaries: if `@lydell/node-pty` has no prebuilt binary for a platform, the terminal is off
  there with a clear message, not a crash.
- Unsigned desktop builds warn on first start; documented, signing can come later.
- Worktrees and the agent's branch switches: git changes only while the session is idle, as now.
