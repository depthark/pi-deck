# pi-deck

A web control deck for the [pi coding agent](https://github.com/earendil-works/pi). Run your agent
from a browser on your PC or from your phone: full messages, live tool calls, approvals, push
notifications and the state of your machine, in one app that installs to your Home Screen. Or
install the [desktop app](#desktop-app) for Windows, macOS or Linux.

**[Website](https://depthark.github.io/pi-deck/)** ·
[Set it up](#set-it-up-with-your-agent) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

![pi-deck on a laptop and a phone: the session list, a chat with steps and a diff](docs/assets/hero.png)

<table>
<tr>
<td width="33%"><img src="docs/assets/screens/sessions.png" alt="Session list: pinned, pi-deck and terminal sessions with colors and times"></td>
<td width="33%"><img src="docs/assets/screens/chat.png" alt="A chat: the request, the agent's steps folded into rows, and its answer"></td>
<td width="33%"><img src="docs/assets/screens/review.png" alt="Review: a changed file as a hunk with line numbers, Stage and Revert"></td>
</tr>
<tr>
<td align="center">Every pi session, pinned and colored</td>
<td align="center">Steps fold away; the answer stays readable</td>
<td align="center">Review hunks, comment on lines, commit, PR</td>
</tr>
<tr>
<td><img src="docs/assets/screens/mention.png" alt="Typing @set in the composer suggests Settings.tsx and theme.ts"></td>
<td><img src="docs/assets/screens/files.png" alt="Files: a source file with highlighting and tappable line numbers"></td>
<td><img src="docs/assets/screens/usage.png" alt="Usage: tokens, cost, energy and sessions, tokens per day, tables per model and project"></td>
</tr>
<tr>
<td align="center"><code>@</code> mentions project files</td>
<td align="center">Browse, read and edit files</td>
<td align="center">Tokens, cost and Wh across sessions</td>
</tr>
</table>

## Set it up with your agent

The easiest way: give this prompt to pi (or any coding agent) **on the computer where pi runs**.
It installs pi-deck, starts it at login, pairs your browser and, if you want, your phone, and
asks you before every change.

```text
Set up pi-deck for me on this computer. Read the setup skill at
https://raw.githubusercontent.com/depthark/pi-deck/main/agents/skills/pi-deck-setup/SKILL.md
and follow it step by step: check what is already done, ask me before you install or change
anything, tell me exactly what to tap when a step needs me (Tailscale, my phone), and never
show me tokens or secrets. Finish with pi-deck doctor and a short summary.
```

Prefer doing it yourself? Follow [Install](#install) and [Use it on your phone](#use-it-on-your-phone)
below; the skill is the same steps in order.

## What you get

pi-deck runs on the same computer as pi and uses pi's own SDK, so your models, skills, extensions,
MCP servers and settings work exactly as they do in the terminal.

- **Desktop app.** Tray with the agents' state, a global shortcut for a quick prompt, native
  notifications with Allow / Deny and reply. Server included, no Node needed.
- **Chat with full output.** Streaming answers, Markdown and code, reasoning on demand, images in
  and out, stop and steer. Tool calls read as steps ("Edited src/app.ts +4 −1", "Ran npm test")
  that open for a diff, a terminal view or the output. Screenshots and pictures the agent saves
  show up in the chat.
- **See what runs.** Sub-agents as cards with their task and answer; programs the agent left
  running in the background (a dev server, a watcher) under **Activity**, with Stop; a working
  line with the time and the current step.
- **Review.** The changes since the last commit, hunk by hunk: stage, unstage or revert, comment
  on lines for the agent, commit (with a suggested message), push, and open a pull or merge
  request.
- **Branches.** Edit an earlier message or branch a new session from it; every branch stays
  reachable. Thinking level next to the model.
- **Usage.** Tokens, cost and energy (with WattLlama) across all pi sessions, per day and model.
- **Files.** `@` suggests project files in the composer; browse, read (highlighted), edit and
  save files of the session's folder, and mention a file or a line in the chat.
- **Terminal.** Real shells in the session's folder, in tabs, on the PC and on the phone (with
  the keys a touch keyboard lacks).
- **Preview.** The app the agent is building, live next to the chat or full screen on the phone,
  with hot reload. pi-deck finds the session's running servers. The page runs on an origin of its
  own and cannot reach pi-deck.
- **Isolated worktrees.** A session can work on its own branch in its own folder; merge it back
  or remove it from the bar under the chat.
- **Agents side by side.** The Agents tab shows every active agent as a card: needs you,
  failed, working, done (finished, not opened yet) or idle, with the step it is on and Allow /
  Deny on the card. On a computer, open up to four as live chats next to each other.
- **Every session in one list.** Sessions you start in pi-deck, sessions from `pi` in a terminal,
  and sessions of other programs that use pi (for example a chat bot) shown live as they run.
  Pin, rename, color and delete sessions (the ⋯ button in the list or in the chat header). Deleted
  sessions stay in the trash for 30 days; Undo brings one back.
- **Notifications.** Push to your phone and a short sound when a run finishes, fails or needs you,
  plus `pi-deck notify` for your own scripts. Nothing is sent for a session you have open in a
  visible window.
- **Approvals.** Optionally make the agent ask before `bash`, `write` or `edit`, and answer from
  your phone.
- **Status.** Models, skills, extensions and MCP servers, plus a llama.cpp server or router
  (load and unload models), the GPU and WattLlama power readings when they are there.
- **Voice.** One microphone button: speech to text on your own server (any Whisper-compatible
  endpoint), or the browser's dictation. With a text-to-speech server too, hands-free voice calls.
- **Find things fast.** Ctrl/⌘ K jumps to any session; the list shows which agents work, wait
  for you, failed or finished since you looked.
- **Repositories.** Pick where a session works from a list under the chat: your GitHub and
  GitLab repositories (cloned on first use), git folders in your workspace, or a new local
  project. Switch or create branches, and turn a local folder into a new repository with one push.
- **π.** A small animated companion that shows what the agent is doing.

![The Agents tab on a computer: agents as cards with their state, three of them open as live chats side by side](docs/assets/agents-desktop.png)

Remote access goes through [Tailscale](https://tailscale.com): pi-deck never listens on your
network. See [SECURITY.md](SECURITY.md).

## Requirements

- Node.js 22.19 or newer (the version pi itself needs)
- pi set up and working in a terminal (`pi` answers a prompt). pi-deck reads the same
  `~/.pi/agent` folder: models, API keys, skills, extensions.
- Windows, macOS or Linux
- For your phone: Tailscale on the PC and the phone. For push notifications on iPhone: iOS 16.4+.

## Install

```bash
npm install -g --allow-git=all github:depthark/pi-deck
pi-deck --open
```

npm builds pi-deck from this repository (a minute). `--allow-git=all` is needed since npm 12,
which refuses packages from git unless told otherwise; older npm ignores it. Note that the name
`pi-deck` on the npm registry belongs to a different project: install from GitHub as above.

The first start creates `~/.pi-deck/config.json` and prints a one-time pairing code. `--open`
opens the browser with the code filled in. pi-deck now runs on <http://127.0.0.1:4317>.

From a clone instead:

```bash
git clone https://github.com/depthark/pi-deck.git
cd pi-deck
npm install            # also builds
npm link               # optional: puts the pi-deck command on your PATH
node dist/server/cli.js --open
```

### Desktop app

Prefer an app to Node? Download the installer for your system from the
[latest release](https://github.com/depthark/pi-deck/releases/latest): `.exe` for Windows, `.dmg`
for macOS on Apple silicon, `.AppImage` for Linux. It contains pi-deck's server, so Node is not
needed; pi still has to be set up (`~/.pi/agent`). It pairs itself on the first start.

- **Tray.** The icon shows a dot while an agent works, needs you or failed; its menu lists them.
  Closing the window keeps pi-deck running, so your phone still reaches it. Quit is in the tray menu.
- **Quick prompt.** Ctrl+Alt+Space (Cmd+Shift+Space on a Mac) opens a small window from anywhere:
  continue the latest session or start a new one. Change the shortcut in Settings → Desktop.
- **Notifications.** Native ones, with Allow / Deny for approvals and a reply field, and a badge.
- **Updates.** Checked every 6 hours; installed when pi-deck quits (Windows, Linux) or offered as a
  download (macOS).

If pi-deck already runs on the port (from npm), the app uses that server instead of its own.

The installers are not signed yet. Windows SmartScreen says "Windows protected your PC": click
**More info**, then **Run anyway**. On macOS, open the app once with right click → **Open**, or run
`xattr -cr /Applications/pi-deck.app`. An Intel Mac can use the npm install above.

### Start at login

```bash
pi-deck service install     # Windows Startup folder, macOS LaunchAgent, or systemd user unit
pi-deck service uninstall
```

The log is `~/.pi-deck/pi-deck.log` (Linux: `journalctl --user -u pi-deck`).

## Use it on your phone

1. Install Tailscale on the PC and the phone, sign in to the same account, and turn on
   MagicDNS and HTTPS certificates in the Tailscale admin console
   (<https://login.tailscale.com/admin/dns>).
2. On the PC:

   ```bash
   pi-deck remote enable    # runs `tailscale serve` and allows your tailnet name and login
   ```

   If Tailscale answers "Serve is not enabled" with a link, open it (signed in with the account
   this PC is in) and approve, then run the command again. Restart pi-deck, then run
   `pi-deck pair`, or open **Settings → Devices → Add** in the PC browser. It shows a QR code.
3. Scan the QR code with the phone. The page opens over HTTPS inside your tailnet.
4. iPhone: tap **Share → Add to Home Screen** and open pi-deck from the Home Screen. Then turn on
   **Settings → Notifications → Push to this device**. (iOS allows web push only for apps added
   to the Home Screen.) Android: allow notifications when asked.

`pi-deck remote enable` also publishes the preview of your dev servers, on port 8443 of the same
name. If you enabled remote access before version 0.7, run it once more. An app that calls another
server by a fixed `http://localhost:…` address will not find it from the phone; let the dev server
proxy those calls.

`pi-deck remote disable` stops publishing.

## Configuration

`~/.pi-deck/config.json` (or the folder in `PI_DECK_HOME`). Restart pi-deck after editing.
It can hold tokens, so it is readable by your user only.

```jsonc
{
  "port": 4317,
  "host": "127.0.0.1",              // loopback only; remote access is through Tailscale
  "allowedHosts": [],               // filled by `pi-deck remote enable`
  "remote": { "allowedLogins": [] },// Tailscale logins allowed through the tailnet name
  "workspace": "/home/you/projects",// default folder for new sessions
  "liveWindowHours": 72,            // older sessions move under "Older sessions"

  // Folders with other programs' pi session files to show live.
  "watch": [
    {
      "dir": "/home/you/my-bot/sessions",
      "label": "Discord",
      // Optional: the program accepts prompts typed in pi-deck (see "Relays" below)
      "relay": { "url": "http://127.0.0.1:4318/pi-deck/prompt", "token": "…" }
    }
  ],

  "integrations": {
    "llamacpp": { "url": "http://127.0.0.1:8080" },  // or false
    "wattllama": { "url": "http://127.0.0.1:8091" }, // or false
    "gpu": true,                                     // nvidia-smi, if present
    "stt": null, // e.g. { "url": "http://127.0.0.1:8000/v1/audio/transcriptions", "model": "whisper-1" }
    "tts": null  // e.g. { "url": "http://127.0.0.1:8880/v1/audio/speech", "voice": "af_heart", "language": "en" }
  },

  // Preview of local dev servers, or false. port 0 means two above "port";
  // httpsPort is filled by `pi-deck remote enable`.
  "preview": { "port": 0, "httpsPort": 0 },

  // Buttons on the Status screen. No shell: command and args run as written.
  "actions": [
    { "id": "restart-llama", "label": "Restart llama.cpp", "command": "systemctl", "args": ["--user", "restart", "llama"], "confirm": true }
  ]
}
```

Notifications, approvals and π's personality are set in the app (**Settings**) and saved in
`~/.pi-deck/state.json`.

### Speech to text

`integrations.stt` points to an OpenAI-compatible `/v1/audio/transcriptions` endpoint, such as
[faster-whisper-server](https://github.com/fedirz/faster-whisper-server), whisper.cpp's server or
OpenAI itself (`"apiKeyEnv": "OPENAI_API_KEY"`). With `"format": "raw"` pi-deck instead posts the
audio as the request body and expects `{ "text": "…" }`. Recordings are kept in memory only and
never written to disk. With `stt` set, the microphone button records and transcribes, which also
works in iPhone Home Screen apps; without it, the button uses the browser's speech recognition.

### Voice calls

`integrations.tts` points to an OpenAI-compatible `/v1/audio/speech` endpoint (Kokoro-FastAPI,
openedai-speech, OpenAI itself). Together with `stt` it adds a wave button next to the message box in
pi-deck sessions. In a call the microphone stays open: a pause of 0.8 s ends your sentence, the answer
is read aloud while it is written, and talking over it interrupts. The call ends when you leave the
chat. `language` (a code such as `"sk"`) is the language spoken answers are written in and is sent to
the server; without it, the agent answers in the language you speak. A phone has to keep the screen
on, which pi-deck asks for. Audio is never written to disk. Loudspeakers work thanks to the browser's
echo cancellation; headphones are more reliable.

### Notifications from your scripts

```bash
pi-deck notify "Backup finished" --title "nightly" --kind done   # kinds: done, waiting, error, info
```

or `POST http://127.0.0.1:4317/api/notify` with the token from `~/.pi-deck/cli-token`:

```bash
curl -X POST http://127.0.0.1:4317/api/notify \
  -H "Authorization: Bearer $(cat ~/.pi-deck/cli-token)" -H "X-Pi-Deck: 1" \
  -H "Content-Type: application/json" -d '{"title":"nightly","body":"Backup finished","kind":"done"}'
```

### GitHub and GitLab

pi-deck signs in to GitHub (github.com or GitHub Enterprise Server) and GitLab (gitlab.com or your
own instance) with OAuth, the way hosted coding agents do: **Connect** sends you there, you allow
access to your repositories, and you come back. Both can be connected at once. Because pi-deck
runs at your own address, you register the application once.

**GitHub** (an OAuth App):

1. Open **Settings → Developer settings → OAuth Apps → New OAuth App** and name it `pi-deck`.
2. Homepage URL and **Authorization callback URL**: copy them from pi-deck under
   **Settings → GitHub**. GitHub takes one callback URL, so connect from that address (for
   example your Tailscale address); afterwards every device uses the connection.
3. Register, then **Generate a new client secret**.
4. Paste the Client ID and the secret in pi-deck and connect. pi-deck asks for the `repo` and
   `read:org` scopes (all repositories, and the organizations you can create them in).

The secret stays in `state.json` next to the token. GitHub OAuth App tokens do not expire;
**Disconnect** revokes the grant.

**GitLab**:

1. In GitLab, open **Preferences → Applications** and add an application named `pi-deck`.
2. As Redirect URIs, paste the addresses shown in pi-deck under **Settings → GitLab** (one per
   address pi-deck answers on, e.g. `http://127.0.0.1:4317/api/git/gitlab/callback` and your
   Tailscale address).
3. Untick **Confidential** (pi-deck uses PKCE, so there is no client secret) and tick the `api`
   scope.
4. Paste the Application ID in pi-deck and connect.

What it does then:

- **New session → Repository** lists your GitHub and GitLab repositories next to the git
  folders in `workspace`. A repository is cloned into `workspace/<name>` the first time; an
  existing clone with the same remote is reused.
- **New local project** creates `workspace/<name>` with an empty repository on `master`.
- **Under the chat** you see the repository, the branch (switch or create one while the agent is
  idle), how far it is ahead or behind, and changed files. Before the first message you can still
  pick another repository.
- **Create repo** (for a folder without a remote) creates the repository on GitHub or GitLab
  (you pick when both are connected), in your account, an organization or a group, private by
  default, adds an `Initial commit` if there is none yet, and pushes the current branch.
- **The agent pushes as usual.** pi-deck adds a git credential helper to the repositories it
  clones or creates (`pi-deck git-credential`), scoped to that host. `git push` from
  the agent just works, the token is refreshed automatically, and it is never put in the agent's
  environment or in a remote URL.

Tokens are kept in `~/.pi-deck/state.json` (owner-only) and revoked on **Disconnect**.

### Relays

A watched session belongs to another program, so pi-deck shows it read-only. If that program
offers a relay endpoint, you can also write to it from pi-deck. pi-deck sends:

```http
POST <relay.url>
Authorization: Bearer <relay.token>
Content-Type: application/json

{ "sessionFile": "/abs/path/session.jsonl", "sessionId": "…", "text": "…", "images": [] }
```

The program answers 2xx when it accepted the prompt and runs it as its own turn. pi-deck sees
the answer in the session file like everything else.

Sessions from `pi` in a terminal can be taken over with **Continue in pi-deck** once the terminal
has left them alone for two minutes.

## Development

```bash
npm install
npm run dev          # server on :4317 (restarts on change) + Vite on :5173 with hot reload
npm test             # unit tests
npm run typecheck
npm run build        # dist/web + dist/server
```

Set `PI_DECK_HOME` to a scratch folder to keep a development config apart from your real one.
`npm run demo` starts a separate pi-deck on <http://127.0.0.1:4399> with made-up sessions (for
screenshots and UI work; nothing of yours is shown). See [AGENTS.md](AGENTS.md) for the
architecture and [docs/competitive-analysis.md](docs/competitive-analysis.md) for how pi-deck
compares to other agent interfaces.

## License

MIT. pi is © its authors; pi-deck is an independent project and not affiliated with them.
