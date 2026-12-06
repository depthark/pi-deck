# Security and performance audit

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
