# Security and performance audit

## 0.4.0 (December 2026)

Scope: everything added from 0.3.1 to 0.4.0: terminal, worktrees, Review, files and `@` mentions,
edit and branch (rewind, fork, tree), usage, and the desktop app with its release workflow.

### Security

| Finding | Severity | Fix |
|---|---|---|
| Files: a symlink or junction inside the session folder could lead out of it, also when saving a new file into a new folder under a linked one. | High (prevented) | `files.inside()` resolves the real path, and for a path that does not exist yet the nearest existing parent must be inside the folder. Tested with a junction and a symlink. |
| Review: applying a patch sent by the client would let a device write anything git can. | High (prevented) | The client names a file and a hunk id only; the server rebuilds the patch from git's own diff and applies that. |
| Git changes while the agent works (Review, worktree merge, edit, branch, switch branch) could race its edits. | Medium (prevented) | All of them need an idle session (`idleRoot`, `idleLive`) and answer 409 otherwise. |
| Preview: an app under development on pi-deck's origin could use its API. | High (prevented) | A second listener with an origin of its own, a sandboxed frame, pi-deck's cookies stripped both ways, one-time tickets bound to a device. Tested in Chrome with a page that tries to read pi-deck, call its API and navigate it away. |
| Terminal socket. | Checked | `/ws/term/<id>` goes through the same Host, Origin and device checks as `/ws`; at most 12 terminals; all are killed when the server stops. |
| File saves overwrite a newer version. | Low | Saves carry the mtime they were read at and get 409 on a mismatch; 1 MB at most. |
| Model, thinking level and tree for a session pi-deck did not start. | Low | `sessionOp` reopens only pi-deck's own sessions; others are refused. |
| Usage reads every pi session file on the computer. | Low (DoS) | Incremental reads per file (offset and mtime), one report at a time; the response holds totals per day, model and project folder, never message text. |
| Desktop: a page other than pi-deck's could reach the app's IPC. | Medium (prevented) | Windows are sandboxed with context isolation and no Node; navigation and new windows outside the server's origin open in the browser; every IPC handler checks the sender frame's URL; notification text is clipped. |
| Desktop: pairing itself. | Checked | The app reads the owner-only `cli-token` and asks the local server for a one-time code, as `pi-deck pair` does. |
| Desktop: a development run would register the bare Electron binary as a login item. | Low | Only the installed app registers. |
| Release workflow with write access. | Checked | Runs on a published release or a manual run only (no pull request trigger) and uploads with the workflow's own token. |
| Unsigned installers. | Medium (open) | SmartScreen and Gatekeeper warn on first start; the README says to download only from this repository's releases. Signing needs certificates. |

`npm audit --omit=dev`: 0 vulnerabilities. The build tools (electron-builder) pull `tar` 7 and
`glob` 7 with advisories; they only unpack Electron and NSIS archives electron-builder downloads
and checks itself, and the fixed majors are days old, so they stay until electron-builder moves.

### Performance

| Finding | Fix |
|---|---|
| The `@` mention list would walk the folder on every key press. | `git ls-files` once, cached 15 s (a bounded walk outside git); the composer searches after a short pause. |
| Usage would read gigabytes of session files on every open. | Per-file offsets: only new lines are read; answers copied into forks are counted once. |
| The tray would be updated with every streamed token. | The page sends the agents' state at most every 300 ms and only when it changed. |
| The terminal's xterm.js (330 kB) in the first bundle. | Loaded when a terminal opens. |
| Starting the desktop app. | The server in Electron's utility process answers in about 5 s warm (plain Node: 3.5 s). |

### Open

- Signed installers; an Intel Mac build (the terminal's prebuilt binary is per architecture).
- The iPhone acceptance scenario on a real phone.

## 0.3.0 (December 2026)

Scope: everything added in 0.2 and 0.3 (GitHub and GitLab, background programs, Changes, images in
the chat, session names and colors, voice input, the setup skill and the website), plus a pass
over the request checks in `http.ts`.

### Security

| Finding | Severity | Fix |
|---|---|---|
| The README told people to `npm install -g pi-deck`; that name on the npm registry belongs to an unrelated project, so they would have installed someone else's code. | High | Install from this repository: `npm install -g --allow-git=all github:depthark/pi-deck` (npm 12 refuses git packages without the flag). `prepare` builds on install. |
| With two forges connected, git credentials must still go only to the right host. | Checked | `gitCredential` asks each connected forge, and each answers only for its own protocol and host. Tested with both connected. |
| Stopping a background program by a pid from the request could kill an unrelated process. | High (prevented) | Only pids `processes.ts` tracked for that session, with the start time checked again before `taskkill /T` or `SIGTERM`. Tested: another session cannot stop it. |
| The Changes sheet read new files with `stat`, so a symlink in the repository could point the sheet at a file outside it. | Low | `lstat`; symlinks are listed by name only. |
| Text with thousands of image file names caused as many `stat` calls. | Low (DoS) | At most 40 candidates per item, 6 images shown, 15 MB per file, raster types only; the path cache is bounded. |
| The GitHub client secret could reach the browser through the status route. | High (prevented) | `status()` returns only `hasSecret`. Tested: neither token nor secret appears in the status. |
| OAuth logins: forged or replayed `state`. | High (prevented) | One-time state, 10 minutes, PKCE for both forges; tested for replay. |
| `forgeOf("__proto__")` and similar keys. | Low | `Object.hasOwn` check; tested. |
| Session names, colors and the "viewing" key come from clients. | Low | Names trimmed to 120 characters, colors from a fixed list, keys under 200 characters; stored by session id. |
| Personal data in the repository (paths, host names, user names). | — | Searched the tree and the full git history: only the public repository URL. Screenshots come from `npm run demo` (made-up sessions). |

`npm audit`: 0 vulnerabilities.

### Performance

| Finding | Fix |
|---|---|
| Every streamed token re-rendered the message list, and each step recomputed its description, including a line diff for edits. | `stepOf` caches the description per item object (items are replaced, never mutated). Rows are memoized. |
| Reading the process table starts PowerShell on Windows; it ran every 2.5 s for the whole length of a long tool call, and every 5 s while a background program was alive. | 300 ms, then 2.5 s for the first 30 s of a call, then 10 s; with no call running only a signal-0 check per tracked pid (no process table). |
| Inbox, Settings and Status were in the first bundle. | Loaded on first use; the first bundle shrank by 35 kB. |
| Long chats re-laid out off-screen messages with a placeholder width, which also caused a sideways scrollbar. | `contain-intrinsic-block-size` only; the chat cannot scroll sideways. |

### Open

- An integrated terminal and line comments on diffs are not built yet; when they are, they need
  the same idle and ownership checks as branch switching.
- The demo and the tests start real processes; the background-program test cleans up after
  itself even when it fails.
