---
name: pi-deck-setup
description: Install and set up pi-deck (a web and phone app for the pi coding agent) on this computer, step by step - install, start at login, pair this browser, optional phone access through Tailscale with push notifications, and optional integrations (llama.cpp, speech to text, GitHub/GitLab). Use when the user asks to install, set up, configure, update, repair or uninstall pi-deck, or to use pi from their phone.
---

# Set up pi-deck

pi-deck runs on the computer where pi runs and serves a web app on `http://127.0.0.1:4317`.
Phones reach it only through Tailscale (`tailscale serve`, HTTPS inside the user's tailnet).
Repository: <https://github.com/depthark/pi-deck>. Full reference: its README.md.

Work through the steps in order. Each step says what to check first, so a step that is already
done is skipped, and the skill also works for repairs and updates.

## Rules

- **Ask before you install or change anything**, in one short question with your recommendation.
  Checking (versions, files, `pi-deck doctor`) needs no permission.
- **Never print secrets**: the content of `~/.pi-deck/cli-token`, `~/.pi-deck/state.json`, device
  tokens, client secrets. A pairing code is fine to show: it is meant for the user, used once,
  and expires in 10 minutes.
- Things only the user can do: sign in to Tailscale, open an admin link, scan a QR code, tap
  buttons on the phone. Say exactly what to tap, then wait for them.
- Use the commands for the user's OS. Paths: `~` is the home folder (`%USERPROFILE%` on Windows).
- After each step, say in one line what is done and what comes next.

## 1. Check the basics

```bash
node --version      # needs v22.19 or newer
git --version
pi --version        # pi must work in a terminal first
```

- No Node 22.19+: help install it (nodejs.org, or the user's version manager). Stop until it works.
- No pi, or pi cannot answer a prompt: pi-deck uses pi's own models, keys and settings from
  `~/.pi/agent`, so pi has to be set up first: <https://github.com/earendil-works/pi>.

## 2. Install pi-deck

Already installed? `pi-deck --version` answers. To update, run the same install command again.

```bash
npm install -g --allow-git=all github:depthark/pi-deck
pi-deck --version
```

- Do not use `npm install -g pi-deck`: that name on the npm registry belongs to another project.
- `--allow-git=all` is required by npm 12 and newer (it refuses git packages by default; the
  error is `EALLOWGIT`). Older npm prints a warning about the unknown option and installs anyway.
- The install builds pi-deck from source, which takes a minute.
- If a global install is not possible (no permission for the global folder), clone instead:
  `git clone https://github.com/depthark/pi-deck.git ~/pi-deck`, then in that folder
  `npm install` (it builds) and `npm link`. Update later with `git pull && npm install`.

## 3. Start it, and at every login

```bash
pi-deck service install     # Windows: Startup folder; macOS: LaunchAgent; Linux: systemd user unit
pi-deck doctor
```

`doctor` must show `ok` for Node, config, the pi SDK and "server answers". The log is
`~/.pi-deck/pi-deck.log` (Linux: `journalctl --user -u pi-deck`).

To restart pi-deck later (after config changes):

- Windows (PowerShell): `Get-NetTCPConnection -LocalPort 4317 -State Listen | % { Stop-Process -Id $_.OwningProcess }; pi-deck service install`
- macOS: `launchctl kickstart -k gui/$(id -u)/dev.pi-deck`
- Linux: `systemctl --user restart pi-deck`

## 4. Pair this computer's browser

```bash
pi-deck pair
```

It prints a code and a link with the code in it. Ask the user to open the link on this computer.
They should see their sessions. Ask them to say when it works.

## 5. Phone (optional, ask)

Ask whether they want pi-deck on their phone. If yes:

1. Tailscale on this computer: `tailscale status` must work. If it does not, the user installs
   Tailscale from <https://tailscale.com/download> and signs in. The phone needs the Tailscale app,
   signed in to **the same account**, connected.
2. In the Tailscale admin console (<https://login.tailscale.com/admin/dns>): MagicDNS on and
   **HTTPS Certificates** enabled. The user does this; give them the link.
3. Publish pi-deck in the tailnet:

   ```bash
   pi-deck remote enable
   ```

   If it prints "Serve is not enabled" with a `login.tailscale.com` link, the user opens that link
   (signed in with the account that owns this computer in Tailscale; "node not found" means a
   different account) and approves. Then run `pi-deck remote enable` again. It prints
   `https://<computer>.<tailnet>.ts.net/`.
4. Restart pi-deck (step 3), then `pi-deck pair` again and give the user the **phone** link it
   prints. The first load can take half a minute while Tailscale issues the HTTPS certificate.
5. iPhone: open the link in Safari, tap **Share → Add to Home Screen**, then open pi-deck from the
   Home Screen icon and turn on **Settings → Notifications → Push to this device**. iOS sends
   push only to apps opened from the Home Screen. Android: allow notifications when asked.

## 6. Integrations (optional, ask once for all)

Edit `~/.pi-deck/config.json` (show the user the change first, then restart pi-deck):

- **Workspace**: `"workspace"` is the default folder for new sessions and new projects.
- **llama.cpp**: `"integrations": { "llamacpp": { "url": "http://127.0.0.1:8080" } }` if the user
  runs a llama.cpp server or router; `false` to hide it.
- **Speech to text** for the microphone button: an OpenAI-compatible
  `/v1/audio/transcriptions` endpoint, e.g.
  `"stt": { "url": "http://127.0.0.1:8000/v1/audio/transcriptions", "model": "whisper-1" }`.
  Without it, the button uses the browser's own dictation.
- **Voice calls**: needs `stt` plus an OpenAI-compatible `/v1/audio/speech` endpoint, e.g.
  `"tts": { "url": "http://127.0.0.1:8880/v1/audio/speech", "voice": "af_heart", "language": "en" }`.
- **GitHub / GitLab**: done in the app, **Settings → GitHub** or **GitLab**. The page lists the
  three or four steps (create an OAuth application, paste its ID and secret). Walk the user through
  them if they want; never ask them to paste a secret into the chat.

## 7. Finish

Run `pi-deck doctor` once more and give the user a short summary: the address on this computer,
the phone address if set up, how to pair another device (`pi-deck pair`), and where the log is.

## Uninstall

```bash
pi-deck remote disable
pi-deck service uninstall
npm uninstall -g pi-deck
```

`~/.pi-deck` holds the config, paired devices and notification history; delete it only if the
user asks.
