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
| Diff of the work | Codex and T3 Code have a diff panel for the working tree; Codex adds inline comments and staging or reverting hunks. | **Done (0.3):** Changes sheet (files, counts, diffs, new files). **Missing:** comments on lines, stage or revert. |
| Sub-agents | Claude Code runs sub-agents in the background and lets you steer them; Antigravity records its browser sub-agent as artifacts. | **Done (0.3):** sub-agent tools show as cards with task, progress and answer. Steering is up to the extension that provides the tool. |
| Background work | Claude Code lists background tasks; Warp and T3 Code have a terminal next to the chat. | **Done (0.3):** programs a tool call left running are listed with Stop. **Missing:** an integrated terminal. |
| Agent status at a glance | Herdr marks every agent as working, blocked or idle; Warp's management panel adds failed and done; T3 Code colors threads (working, pending approval). | **Done (0.3):** the session list shows working, needs you and failed, plus a dot for changes you have not opened, and an Active group on top. |
| Inbox and notifications | Antigravity collects requests that need you in an inbox; Warp has a notification mailbox and desktop notifications. | **Done (0.1):** Inbox and push. **0.3:** nothing is sent for a session you have open. |
| Finding a conversation | T3 Chat and its clones use ⌘K; most have search and pinning. | **Done (0.3):** Ctrl/⌘ K, pin, rename, color; search over all sessions since 0.1. |
| Voice | Phone apps record and transcribe. | **Done (0.3):** one microphone button, server speech to text or browser dictation. |
| Repository work | Codex and Claude Code run tasks in git worktrees; Codex reviews pull requests. | **Done (0.2–0.3):** pick or clone a repository, branches, create a repository on GitHub or GitLab. **Missing:** a worktree per session, pull requests. |
| Plans and artifacts | Antigravity's agents produce plans, task lists, screenshots and recordings you can comment on. | **Partly:** screenshots and pictures the agent saves show in the chat (0.3). **Missing:** plan or to-do panels; pi has no built-in to-do tool, so this waits for an extension convention. |
| Branching | T3 Chat branches a conversation from any message. | **Missing.** pi sessions are trees; showing and switching branches is a good next step. |
| Scheduled runs | Codex automations run on a schedule in the background. | **Out of scope** for the UI; pi-deck's `notify` command lets your own scheduled scripts report in. |

## What pi-deck does that the others do not

- It is a remote control for **one machine's own agent**, over your tailnet only: no cloud
  account, no relay service. Phones get push through the browser's own push service.
- It shows **every pi session on the machine**, including ones started in a terminal or by
  another program (a chat bot), live.
- **Local models first:** llama.cpp router status, loading and unloading models, GPU and power
  readings.

## Next, in order of value

1. Branches: show the session tree, switch branches, edit and resend a message.
2. Line comments in the Changes sheet that go to the agent as a message.
3. A terminal sheet for the session's folder.
4. Worktree per session (opt in), for parallel work on one repository.
5. Plans and to-dos once pi has a common tool for them.

## Sources

- Codex app features: <https://developers.openai.com/codex/app/features>
- Claude Code desktop redesign: <https://claude.com/blog/claude-code-desktop-redesign>; desktop docs: <https://code.claude.com/docs/en/desktop>
- Antigravity artifacts: <https://antigravity.google/docs/artifacts>; launch post: <https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/>
- T3 Code web interface: <https://www.mintlify.com/pingdotgg/t3code/guides/web-interface>; repository: <https://github.com/pingdotgg/t3code>
- Herdr: <https://raw.githubusercontent.com/ogulcancelik/herdr/master/README.md>
- Warp agent notifications: <https://docs.warp.dev/agents/capabilities/agent-notifications/>; managing agents: <https://docs.warp.dev/platform/managing-cloud-agents/>
