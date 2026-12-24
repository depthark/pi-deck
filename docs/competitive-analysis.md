# How pi-deck compares to other agent interfaces

A look at what the popular coding-agent interfaces offer around the conversation, what pi-deck
took from them, and what is still missing. Written in December 2026; these products change every
week, so check their own docs before relying on a detail.

Compared: the **Codex** app (OpenAI), **Claude Code** desktop (Anthropic), **Antigravity**
(Google, `agy` on the command line), **T3 Code** and **T3 Chat**, **Herdr** (a terminal
multiplexer for agents) and **Warp** (a terminal with agents).

## What they have in common

| Area | What the others do | pi-deck |
|---|---|---|
| Tool calls in the chat | Claude Code and Codex show each action as a short line ("Read 3 files", "Ran npm test") that opens for details; edits open as diffs. | **Done (0.3).** Steps with verbs, diffs for edits and new files, a terminal view for commands, runs folded into a summary. |
| Diff of the work | Codex and T3 Code have a diff panel for the working tree; Codex adds inline comments and staging or reverting hunks. | **Done (0.3–0.3.2):** Changes sheet, then Review: hunks with line numbers, comments on lines that go to the agent, stage or revert per hunk or file, commit and push. |
| Sub-agents | Claude Code runs sub-agents in the background and lets you steer them; Antigravity records its browser sub-agent as artifacts. | **Done (0.3):** sub-agent tools show as cards with task, progress and answer. Steering is up to the extension that provides the tool. |
| Background work | Claude Code lists background tasks; Warp and T3 Code have a terminal next to the chat. | **Done (0.3–0.3.1):** programs a tool call left running are listed with Stop, and a real terminal (PTY) opens in the session's folder. |
| Agent status at a glance | Herdr marks every agent as working, blocked or idle; Warp's management panel adds failed and done; T3 Code colors threads (working, pending approval). | **Done (0.3, 0.5):** the Agents tab shows needs you, failed, working, done (finished, not opened on any device) and idle per agent, with its current step and Allow / Deny on the card. |
| Several agents side by side | Herdr tiles agents in panes; Warp has split panes. | **Done (0.5):** up to four live chats next to each other on a computer or tablet, opened from the agents' cards. |
| Inbox and notifications | Antigravity collects requests that need you in an inbox; Warp has a notification mailbox and desktop notifications. | **Done (0.1):** Inbox and push. **0.3:** nothing is sent for a session you have open. |
| Finding a conversation | T3 Chat and its clones use ⌘K; most have search and pinning. | **Done (0.3):** Ctrl/⌘ K, pin, rename, color; search over all sessions since 0.1. |
| Voice | Phone apps record and transcribe. | **Done (0.3):** one microphone button, server speech to text or browser dictation. |
| Repository work | Codex and Claude Code run tasks in git worktrees; Codex reviews pull requests. | **Done (0.2–0.3.2):** pick or clone a repository, branches, create a repository on GitHub or GitLab, a worktree per session (opt in) and pull or merge requests from Review. |
| Plans and artifacts | Antigravity's agents produce plans, task lists, screenshots and recordings you can comment on. | **Partly:** screenshots and pictures the agent saves show in the chat (0.3). **Missing:** plan or to-do panels; pi has no built-in to-do tool, so this waits for an extension convention. |
| Branching | T3 Chat branches a conversation from any message. | **Done (0.3.4):** edit an earlier message (rewind), branch a new session from it (fork), and switch between branches. |
| Preview of the app | Claude Code and Codex show the running app in a browser pane; in Codex you comment on the page. | **Done (0.7):** next to the chat or full screen on the phone, with hot reload. **Missing:** comments on the page, and the agent does not see the preview itself. |
| Scheduled runs | Codex automations run on a schedule in the background. | **Out of scope** for the UI; pi-deck's `notify` command lets your own scheduled scripts report in. |

## What pi-deck does that the others do not

- It is a remote control for **one machine's own agent**, over your tailnet only: no cloud
  account, no relay service. Phones get push through the browser's own push service.
- It shows **every pi session on the machine**, including ones started in a terminal or by
  another program (a chat bot), live.
- **Local models first:** llama.cpp router status, loading and unloading models, GPU and power
  readings.

## Parity with other pi interfaces

The three most used open-source interfaces built for pi itself, checked in December 2026 from
their READMEs: **pi-web** (web runtime and UI), **pi-desktop** (Electron) and **pi-app**
(Electron, with an Android companion). Every feature they list, and where pi-deck stands.

| Feature | Who has it | pi-deck |
|---|---|---|
| Projects: several folders, recent ones, pick a repository | pi-web, pi-desktop, pi-app | Yes: sessions per folder, recent folders, local repositories, clone from GitHub or GitLab. |
| Git worktree per session | pi-web, pi-desktop | Yes (0.3.1): opt in when starting a session; merge back or remove. |
| Integrated terminal | pi-web, pi-desktop, pi-app | Yes (0.3.1): PTY in the session's folder, also on the phone with a key row. |
| Review panel: diff, commit, push, pull request | pi-desktop, pi-app | Yes (0.3.2): hunks, commit, push, pull or merge request. |
| Stage or revert per hunk | pi-app | Yes (0.3.2), plus comments on lines that go to the agent. |
| Step timeline with `+N −M` per edit | pi-app | Yes (0.3): steps with verbs and line counts, folded per run. |
| Sub-agents | pi-desktop | Yes (0.3): cards with task, progress and answer. |
| File browser and editor | pi-desktop | Yes (0.3.3): browse, read, edit with a conflict check, Markdown preview. |
| `@` file mentions | pi-desktop | Yes (0.3.3). |
| Session tree, rewind and fork | pi-app | Yes (0.3.4): edit an earlier message, branch a session from it, switch branches. |
| Switch git branches | pi-app | Yes (0.2): the repository bar lists and switches branches. |
| Tokens and cost overview | pi-desktop, pi-app | Yes (0.3.4): usage across all pi sessions per day, model and project, plus energy with WattLlama. |
| Quick chat from a global shortcut | pi-desktop | Yes (0.4, desktop app): Ctrl+Alt+Space, continue the latest session or start one. |
| Command palette (⌘K) | pi-desktop | Yes (0.3). |
| Dictation | pi-desktop | Yes (0.3): own speech-to-text server or the browser's. |
| Installer, `doctor`, update | pi-web | Yes: setup skill and npm install, `pi-deck doctor`; the desktop app installs and updates itself (0.4). |
| Phone access | pi-web (responsive web over VPN or SSH tunnel), pi-app (Android app over Tailscale, QR pairing) | Yes: PWA on iPhone and Android over Tailscale Serve, QR pairing, Web Push with Allow / Deny. |
| Plugins of its own | pi-web | No. pi's own extensions and skills work unchanged; pi-deck has no separate plugin API. |
| Several machines in one UI ("fleet") | pi-web | No. One pi-deck per machine; each has its own address on your tailnet. |

## Next, in order of value

1. Plans and to-dos once pi has a common tool for them.
2. Several machines in one list, if people ask for it.

## Sources

- Codex app features: <https://developers.openai.com/codex/app/features>
- Claude Code desktop redesign: <https://claude.com/blog/claude-code-desktop-redesign>; desktop docs: <https://code.claude.com/docs/en/desktop>
- Antigravity artifacts: <https://antigravity.google/docs/artifacts>; launch post: <https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/>
- T3 Code web interface: <https://www.mintlify.com/pingdotgg/t3code/guides/web-interface>; repository: <https://github.com/pingdotgg/t3code>
- Herdr: <https://raw.githubusercontent.com/ogulcancelik/herdr/master/README.md>
- Warp agent notifications: <https://docs.warp.dev/agents/capabilities/agent-notifications/>; managing agents: <https://docs.warp.dev/platform/managing-cloud-agents/>
