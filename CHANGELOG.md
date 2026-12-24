# Changelog

## 0.7.0

- **Preview.** The globe in the chat header (⋯ → Preview on a phone) shows the app the agent is
  building: next to the chat on a computer, full screen on a phone, with hot reload. pi-deck finds
  the session's running servers; you can also type a port. Go to any page, reload, or switch to
  phone width.
- For the phone, run `pi-deck remote enable` once more: the preview gets its own port in your
  tailnet (8443). New setting `preview` changes the ports or turns it off.

## 0.6.1

- Fixed: in a session opened before pi-deck was restarted, a sent message and its answer showed
  twice for a while, then once again after a reload.

## 0.6.0

- **Voice calls.** With a speech-to-text and a text-to-speech server configured, the wave button next
  to the message box starts a hands-free conversation: a pause ends what you say, and the answer is
  read aloud sentence by sentence while it is written. Talk over it to interrupt. Code, tables and
  links stay in the chat and are not read out. Spoken turns run without thinking, for short waits.
- New setting `integrations.tts`: any OpenAI-compatible `/v1/audio/speech` server. Its `language`
  also sets the language of spoken answers.

## 0.5.0

- **Agents.** A new tab with every active session as a card that says what its agent does:
  Needs you, Failed, Working, Done or Idle, with the step it is on (the running command, or the
  start of its answer). Allow / Deny right on the card. Needs you and Failed come first; the tab
  shows how many wait for you.
- **Panels.** On a computer or tablet, a card opens as a live chat in the main area: up to four
  side by side, each with its own composer, files, terminal and menu. They stay open per device.
- **Done.** A run that finished is Done until you open that session, on any of your devices
  (pi-deck keeps track of what you looked at). The session list shows it with a check mark
  instead of the old per-device dot, and the desktop tray counts it.
- Sessions you look at in panels count as on screen: no push for them, as for an open chat.

## 0.4.2

- Delete sessions: ⋯ → Delete session, in the list or in the chat header. The session goes to
  pi-deck's trash (`~/.pi-deck/trash`) and Undo brings it back with its name, pin and color; the
  trash empties itself after 30 days. pi-deck and terminal pi sessions only: a session still
  working, a terminal one changed in the last two minutes, and one another program owns (a Discord
  bridge) are refused.
- Desktop app: the tray has Change shortcut…, and the notice that the shortcut is taken opens
  Settings → Desktop when clicked.
- Website: phone screenshots keep their shape on narrow screens, and the browser bar takes the
  page's color in light and dark.

## 0.4.1

- Desktop app: it pairs itself again when its sign-in is no longer valid (the device was removed in
  Settings, or the sign-in came from another pi-deck on this computer). It showed the pairing
  screen instead.

## 0.4.0

- Desktop app for Windows, macOS (Apple silicon) and Linux: pi-deck and its server in one install,
  no Node needed. It lives in the tray, whose icon shows when an agent works, needs you or failed;
  closing the window keeps it running for your phone. A global shortcut (Ctrl+Alt+Space, Cmd+Shift+Space on a Mac)
  opens a small quick-prompt window that continues the latest session or starts one. Notifications
  are native, with Allow / Deny and a reply field, plus a badge on the taskbar or dock. Settings →
  Desktop sets the shortcut, start at login and updates (installed on quit on Windows and Linux).
  When a pi-deck already runs on the port, the app uses it instead of starting its own.
- Installers are built by CI for each release and attached to it. They are not signed yet: see the
  README for the first start.
- Background programs: one whose shell had exited is found even when Windows has already given
  that shell's process id to another program.
- Sheets fade their backdrop in, toasts rise in, and answers wrap without a lonely last word.
- Website: the desktop app, every feature since 0.3 with an icon, a row of phone screenshots, an
  FAQ, and π in the header. Sections rise into view as you scroll (not with reduced motion).
- Docs: a parity table with pi-web, pi-desktop and pi-app in `docs/competitive-analysis.md`, and
  the 0.4.0 security and performance audit in `docs/audit.md`.

## 0.3.4

- Edit a sent message: Edit under it takes the conversation back to just before it and puts the
  text in the composer. Nothing is lost: the later path stays as a branch.
- Branch from a message: a new session with the conversation before it, the message ready to send.
- Branches (in the ⋯ menu): every user message across the branches of a session; pick one to
  continue on its branch.
- Thinking level next to the model (in the header on wide screens, in the ⋯ menu on phones), only
  for models that have levels.
- Usage on the Status screen: tokens, cost, energy and sessions over 7, 30 or 90 days across every
  pi session on the computer, tokens per day, and tables per model and per project. Session files are read
  incrementally; an answer copied into a branched session counts once. Energy comes from a small
  ledger pi-deck writes when an answer ends with a WattLlama power reading.
- Model, thinking level and the session tree reopen a pi-deck session that was unloaded (after a
  restart or 30 idle minutes), as sending a message does.
- Header, composer and tab bar are solid: iOS rendered their blurred backgrounds soft, and they
  never overlap the content anyway.
- Focus rings inside scrolling lists, sheets and code are drawn inside the element, so the edge of
  the list no longer cuts them off.
- Compact buttons in the file viewer and the session menu (`Button small`).
- A screen that fails to draw shows the error and a Reload button instead of a blank app; the tabs
  and the session list keep working.
- README shows the app: screenshots of the session list, chat, review, files, `@` mentions and usage.

## 0.3.3

- `@` in the composer suggests the project's files (git's view: tracked and untracked, not
  ignored); arrows and Enter or Tab pick one, which writes `@path`.
- Files: browse the session folder, find a file, read it with syntax highlighting (Markdown with
  a preview, images shown), edit and save. Saving refuses when the file changed since you opened
  it, so an edit by the agent is not overwritten. "Mention in chat" or a tap on a line number
  puts `@path` or `path:line` into the composer.
- On phones the header keeps two buttons; Files and the terminal moved into its ⋯ menu.
- Security: file paths stay inside the session folder, symlinks and junctions included, also for
  new files in new folders.
- Fixed: on Windows runners and macOS the repo bar missed worktrees (8.3 and /private paths).

## 0.3.2

- Review replaces Changes: the working tree as staged and unstaged hunks with line numbers.
  Stage, unstage or revert a hunk or a whole file (revert asks once more in place; a new file is
  deleted). pi-deck always rebuilds the patch from git's own diff, so a hunk from an old list is
  refused instead of applied.
- Comment on any line of a diff; the comments go to the agent as one message with the file, the
  line and the code.
- Commit with a message the session's model suggests on request (one call outside the
  conversation), Commit and push, Push.
- Pull requests on GitHub and merge requests on GitLab: pushes the branch and opens the request
  into the default branch (or into a worktree's base); an open request of the branch is linked.

## 0.3.1

- Terminal: real shells (a PTY) in the session's folder, in tabs, from the header's terminal
  button. Full screen on phones with a row of keys a touch keyboard lacks (Ctrl, Esc, Tab, arrows,
  Paste); a panel under the chat on wide screens. A phone that locks and comes back sees what ran
  meanwhile. Git Bash, PowerShell or Command Prompt on Windows, your login shell elsewhere.
- Isolated worktrees: tick "Isolated worktree" for a new session and it works on its own branch
  (`pi/<name>`) in its own folder, so several agents can change one repository at once. The bar
  under the chat merges it back into the branch it started from, or removes it (asking before
  unmerged work is lost).
- Readability: secondary text (times, tokens, durations) now meets 4.5:1 contrast in light and
  dark; the repo bar wraps on narrow phones instead of cutting off "Create repo"; full session
  names on hover; Activity has its own icon.
- Plan for 0.4 in `docs/plan-v0.4.md`.

## 0.3.0

- GitHub (github.com or Enterprise Server) next to GitLab: OAuth App login, repositories in the
  picker, create a repository (your account or an organization) and push, the credential helper
  for the agent's own pushes. Both can be connected at once.
- Pictures in the chat: image files a reply or a tool names (screenshots, generated images) and
  base64 PNGs in tool output are shown, also with the tool card closed.
- Pin, rename and color sessions (⋯ in the list and in the chat header); pinned sessions on top.
- No notification (inbox or push) for a session you have open in a visible window.
- Steps instead of tool cards: each tool call is one line in words ("Edited src/app.ts +4 −1",
  "Ran npm test"), opened for a diff (edits and new files), a terminal view (commands) or the
  output. Three or more in a row fold into a summary ("Read 3 files, ran 2 commands").
- Sub-agents (tools such as `subagent` or `task`) show as cards with the task, live progress and
  the agent's answer.
- Background programs: what a finished tool call left running (a dev server, `nohup … &`,
  `Start-Process`) is listed under Activity, with Stop. The header shows how many things run.
- A working line above the composer: elapsed time and the step running now.
- Changes: tap "N changed" under the chat for the files changed since the last commit, with
  diffs, new files included.
- Voice input: one microphone button. With speech to text on the server it records (cancel or
  done, with a timer) and transcribes, which also works in iPhone home-screen apps; otherwise the
  browser dictates. Fixed: browser dictation repeated words.
- Ctrl/⌘ K jumps to any session. The list shows who is working, waiting or failed, and a dot for
  sessions that changed since you last opened them.
- Active group on top of the session list (working or waiting), like an agent dashboard.
- Set-up prompt at the top of the README and the `pi-deck-setup` skill in `agents/skills/`: an
  agent installs and configures pi-deck step by step. Install from GitHub
  (`npm install -g --allow-git=all github:depthark/pi-deck`; the npm name belongs to another
  project).
- Website on GitHub Pages (`docs/`), `npm run demo` for screenshots with made-up sessions, and
  `docs/competitive-analysis.md`.
- Fixed: Markdown lists had no bullets or numbers.
- Fixed: sheets opened from the composer were clipped on wide screens.
- Fixed: push notifications never reached iPhones. Apple rejects a VAPID subject with a made-up
  domain (403 BadJwtToken); the subject is now the project's URL.
- Fixed: a sideways scrollbar while scrolling back through a long chat.
- Fixed: a push that went through was reported as failed when git for Windows exited 1.

## 0.2.0 (unreleased)

- GitLab (gitlab.com or self-hosted): connect with OAuth (your own GitLab application, PKCE, no
  secret) under Settings → GitLab.
- New session → Repository: GitLab projects (cloned into the workspace on first use, existing
  clones reused), git folders in the workspace, recent folders, a new local project (empty
  repository on `master`) or any folder.
- Repo bar under the chat: repository, branch with ahead/behind, changed files, link to the
  remote. Switch or create branches; change the repository before the first message.
- Create GitLab repo: creates the project (private by default, your namespace or a group), adds an
  initial commit when needed and pushes the current branch.
- `pi-deck git-credential`: git credential helper set up in the repositories pi-deck clones or
  creates, so the agent's own `git push` works with automatically refreshed tokens.
- The CLI loads the server only when it starts it (helper and `notify` start in ~0.2 s).
- Fixed: fields with their own focus style showed a second focus outline.

## 0.1.0 (unreleased)

First version.

- Chat with pi sessions from the browser: streaming answers, Markdown and code, tool calls with
  arguments and live output (long runs of tool calls fold into one line), reasoning on demand,
  images, stop, steer and follow-up, slash commands from skills, prompt templates and extensions.
- One list for every pi session: started in pi-deck, from `pi` in a terminal (read-only until
  you continue it here), and from watched folders of other programs, live as they run. Search
  across all sessions.
- Relays: write to another program's session when it offers a relay endpoint.
- Notifications for finished runs, failures and questions: Web Push (iPhone from the Home
  Screen app), three short sounds in the app, an inbox, and `pi-deck notify` for scripts.
- Optional tool approvals answered from any device; extension dialogs (select, confirm, input).
- Status: pi models, skills, extensions, MCP servers and prompt templates; llama.cpp server or
  router with load/unload; NVIDIA GPU; WattLlama power with Wh per answer; configured actions.
- Voice: browser dictation, and voice messages through a speech-to-text server.
- π, an animated companion with configurable status lines.
- Pairing with one-time codes and QR, per-device tokens, Tailscale remote access (with the admin
  link when Serve is still off), login items (no admin rights needed)
  for Windows, macOS and Linux, `pi-deck doctor`.
