# Changelog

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
