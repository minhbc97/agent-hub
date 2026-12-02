# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.5.4] - 2026-12-02

### Changed

- Rename brand and npm package to QuotaHop (quotahop)
- Accept POSIX single quotes in workflow CLI tool flag assertions
- Restore missing @emnapi/core and @emnapi/runtime entries in package-lock.json
- Add release helper script and isolate task-branch test repo in temp dir
- Improve landing SEO, refresh demo assets, and harden macOS/Linux support
- Read Antigravity quota from agy /usage and use real Codex/Antigravity icons

## [0.5.3] - 2026-12-02

### Changed

- Restore missing @emnapi/core and @emnapi/runtime entries in package-lock.json
- Add release helper script and isolate task-branch test repo in temp dir
- Improve landing SEO, refresh demo assets, and harden macOS/Linux support
- Read Antigravity quota from agy /usage and use real Codex/Antigravity icons

## [0.5.2] - 2026-12-02

### Changed

- Add release helper script and isolate task-branch test repo in temp dir
- Improve landing SEO, refresh demo assets, and harden macOS/Linux support
- Read Antigravity quota from agy /usage and use real Codex/Antigravity icons

## [0.5.1] - 2026-12-01

### Changed

- Home office animations: rising coffee steam, active monitor and keyboard key lights while working, swaying plants, window light beams, and mood-based status reactions.
- DiceBear Micah avatars now switch facial expressions (`working`, `waiting`, `receiving`, `held`, `paused`, `idle`) based on each agent's live state.

## [0.5.0] - 2026-12-01

### Added

- Paste, drag-and-drop, or attach images in chat with automatic orphan and age-based cleanup.
- Unified searchable workspace file and folder picker via `/` and the `+` Add Context menu, with inline path chips and OS file/folder browsing starting at the workspace root.
- Keyboard shortcuts across the app (`Ctrl/Cmd+K` Command Palette, `G` navigation chords, `Ctrl/Cmd+J` Terminal toggle, `Alt+Up/Down` channel switch, `?` shortcuts dialog).

### Changed

- Moved the shared agent selector into the Inbox thread header so the composer and Terminal stay synced to one agent.
- Updated Antigravity usage status display (`Ready`) and built-in model suggestions.

## [0.4.4] - 2026-11-30

### Fixed

- System notifications say what happened: a single notification is titled with its kind, a batch reads "N new updates" instead of "N items need you", and a task's status change no longer repeats as a second notice for the mail about it.
- Turns started by a lead or a workflow no longer notify "agent replied"; only turns the human started count as replies, and an untitled reply reads "<agent> replied to you".

## [0.4.3] - 2026-11-30

### Fixed

- A worker that ends a task turn without reporting no longer leaves its lead asleep: the hub forwards the turn's reply to the agent that delegated the task.
- New tasks start from the local tip of the remote default branch when the main checkout is detached, instead of from stale code.
- Tasks with no commits of their own follow the newest code each turn; tasks with commits keep their base and the turn note says how many newer commits they lack.

### Changed

- The task board and list highlight the task an agent is working on in its current turn.

## [0.4.2] - 2026-11-26

### Fixed

- On Windows, agent CLIs left running by a hard-stopped hub (for example a `tsx watch` restart) are ended when the hub starts again, and what their interrupted turn left in the worktree is saved to the task before new turns run.

### Changed

- A lead sending a request with an existing task key to another agent hands that agent the task, so its worktree gets the task's code (for example for QA review). The agent preamble says so and tells agents never to ask teammates to check out or commit.
- The project site shows `npx @minhbc/agent-hub@latest` as the install command.

## [0.4.1] - 2026-11-26

### Fixed

- Answering a blocked task sends the answer to the agent that asked, not to the agent assigned to the task.
- `npm ci` works again: the lockfile has the `@emnapi` entries it needs.

### Changed

- The README runs the hub with `npx @minhbc/agent-hub@latest`, so npx does not reuse an old cached version.

## [0.4.0] - 2026-11-26

### Added

- Choose MCP servers per Claude and Codex agent, and add servers from the hub.
- Select MCP servers for regular Claude runs as well as lean runs.
- In-app guides with coachmarks, a getting-started list and tips for each agent.
- System notifications for important changes while the hub tab is out of view.
- An npm update notice with a copyable command to run the latest version.

### Changed

- Page, list and guide transitions are smoother.
- Claude agents can run `git push`, `git merge` or `git rebase` when that exact command is listed in Allowed commands.

## [0.3.0] - 2026-11-25

### Added

- Pause limit per workspace: hold messages once an engine's plan usage reaches a chosen percentage.

### Changed

- Lean agents with MCP servers load tool descriptions on demand, which cuts the fixed prompt of every model call.

### Fixed

- Reporting a task done no longer erases the agent's handoff note, nor its session while other work is under way.
- A session that has not seen a task gets its brief with the first message about it.
- The cost of a Claude run is what that turn cost, not the total of its session. Stored runs are corrected once.

## [0.2.0] - 2026-11-25

### Added

- Create and switch workspaces from the header. Names and worktree folders are unique, so workspaces stay apart.
- Each task's code follows it from agent to agent (worktree isolation), starts from the repo's current HEAD, and shows
  as a diff with a merge command in the task and its review card.
- Allowed commands per agent: shell commands Claude may run without asking, such as `npm test`.
- Stop an agent's running turn.
- CI on Windows, macOS and Linux.

### Fixed

- MCP config files, which can hold tokens, no longer stay in the data folder after a turn.
- On macOS and Linux, a timeout ends every process the CLI started, and quitting the hub ends running CLIs.
- Agents now see the task key of each incoming message, so delegated tasks no longer get stuck in DOING.
- An agent that delegates a task receives the result when the task is done.

## [0.1.1]

- The web UI defaults to English.
- Landing page on GitHub Pages.

## [0.1.0]

First public release.

- Claude Code, Codex, Antigravity, OpenRouter and custom command engines, with session resume and per-turn token
  usage.
- Quota-aware queue with a fallback engine per agent, handoff notes between sessions, lean mode for Claude.
- Per-agent isolation: git worktree, shared repo or custom folder.
- JSON outbox messaging, star / mesh routing, loop guard, queue limits.
- Tasks board and list, workflows with review steps and cron schedules.
- Web UI in English and Vietnamese, light and dark themes.
- `npx @minhbc/agent-hub` entry point.
