# Changelog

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
