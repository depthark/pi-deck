# Security

pi-deck controls an agent that can run commands on your computer. Treat access to pi-deck like
access to a terminal on that machine.

## Model

| Threat | What pi-deck does |
|---|---|
| Someone on your network | The server listens on 127.0.0.1 only. Starting it on another address is refused unless `PI_DECK_ALLOW_NON_LOOPBACK=1` is set. |
| Remote access | Only through `tailscale serve` (HTTPS inside your tailnet). Requests through the tailnet name must carry an allowed `Tailscale-User-Login`. |
| A website you visit (CSRF, DNS rebinding) | Host header allowlist; same-origin check and a custom `X-Pi-Deck` header on every change and on the WebSocket; `SameSite=Strict` cookie; no CORS. |
| A stolen or lost phone | Each device has its own token (stored as a SHA-256 hash). Remove it under Settings → Devices; that also stops its push notifications. |
| Guessing pairing codes | 10-character one-time codes, valid 10 minutes, kept as hashes; 8 attempts per minute per address, 30 in total. |
| Malicious model output | Markdown is sanitized with DOMPurify, remote images are not loaded, links open without referrer. Strict Content-Security-Policy (`script-src 'self'`). |
| Server-side request forgery | pi-deck fetches only the URLs in your config, the GitHub and GitLab instances you connected (https only) and the known browser push services. The preview connects only to a loopback port a paired device chose. |
| Secrets on disk | `state.json`, `config.json`, `cli-token` and the notification history are written owner-only. Voice recordings are never written. |
| GitHub and GitLab access | OAuth with PKCE and a one-time `state` (10 minutes). Tokens (and the GitHub client secret) stay in `state.json`; git gets them through a credential helper that answers only the local CLI and only for the connected host, so they never appear in the agent's environment, remote URLs or the browser. Clone URLs must be on that host. **Disconnect** revokes the token. Note that the agent runs as you, so it can read anything you can, including `state.json`. |
| Pictures named in output | A file path in a reply or tool output that points to an existing png, jpeg, webp or gif (15 MB at most) is read and shown in the chat. A paired device can already make the agent read any file, so this adds no access; other file types are never served. |
| Background programs | The Activity sheet stops only processes pi-deck saw a tool call of that session start, by pid, after checking the start time again (pids are reused). It never kills by name or by a pid it did not track. |
| Changes sheet | Shows `git diff` of the session's folder and the text of new files (200 kB each, symlinks not followed). It reads nothing a paired device could not already ask the agent to read. |
| Files | A paired device can read and change files in a session's folder, as the agent can. Paths are resolved inside that folder only, following symlinks and junctions to their real place; a link that leads out is refused, also for new files in new folders. |
| Terminal | A paired device can open a shell in a session's folder: the same power the agent has. The terminal socket goes through the same Host, Origin and device checks as the rest of the app; there is no other way in. Remove a device to take this away. |
| Preview | Shows a server running on this computer, on a second port with the same Host, Tailscale login and device checks. That port is an origin of its own and the page runs in a sandboxed frame, so the previewed app cannot read pi-deck, call its API or navigate it away. pi-deck's cookies and the Tailscale identity are removed before a request is passed on, and the app cannot set them. The port is chosen in pi-deck and handed over with a one-time ticket (1 minute, one device), so a page cannot point the preview elsewhere. Only loopback ports, never pi-deck's own. A paired device can reach any server on this computer this way, as it already can from the terminal. |
| Agents board | Allow / Deny on a card goes through the same approval endpoint as in the chat. The "seen" marks are session keys and times in `state.json`; the client's list of sessions on screen is capped at 8 keys of at most 200 characters. |
| Deleting sessions | Only sessions in pi's own folder or made in pi-deck, looked up by key (never by a path from the request). The file moves to `~/.pi-deck/trash` (restorable for 30 days), not unlinked; a working session, a terminal session changed in the last two minutes and other programs' folders are refused. |
| Desktop app | The window loads only the local server's pages, sandboxed with context isolation; other links open in your browser. The page reaches the app through a fixed set of calls (status, notifications, shortcut and login settings), and the app ignores them from any other page. The installers are unsigned for now: download them only from this repository's releases. |
| Agent tool use | Optional approvals: the agent waits for Allow / Deny before chosen tools. Off by default, like pi itself. |

pi-deck does not sandbox the agent. A paired device can do whatever pi can do on that machine.

## Audits

Each release is checked for the threats above; findings and fixes are in
[docs/audit.md](docs/audit.md). `npm audit` runs in CI and must report no vulnerabilities.

## Reporting

Please report vulnerabilities privately through GitHub's **Report a vulnerability** on
<https://github.com/depthark/pi-deck/security>, not in a public issue. Expect an answer within a week.
