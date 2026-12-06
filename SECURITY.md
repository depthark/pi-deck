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
| Server-side request forgery | pi-deck fetches only the URLs in your config, the GitLab instance you connected (https only) and the known browser push services. |
| Secrets on disk | `state.json`, `config.json`, `cli-token` and the notification history are written owner-only. Voice recordings are never written. |
| GitLab access | OAuth with PKCE and a one-time `state` (10 minutes). Tokens stay in `state.json`; git gets them through a credential helper that answers only the local CLI and only for the connected GitLab host, so they never appear in the agent's environment, remote URLs or the browser. Clone URLs from GitLab must be on that host. **Disconnect** revokes the token. Note that the agent runs as you, so it can read anything you can, including `state.json`. |
| Agent tool use | Optional approvals: the agent waits for Allow / Deny before chosen tools. Off by default, like pi itself. |

pi-deck does not sandbox the agent. A paired device can do whatever pi can do on that machine.

## Reporting

Please report vulnerabilities privately through GitHub's **Report a vulnerability** on
<https://github.com/depthark/pi-deck/security>, not in a public issue. Expect an answer within a week.
