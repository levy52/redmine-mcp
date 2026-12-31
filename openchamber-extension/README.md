# Redmine issues (OpenChamber extension)

OpenChamber extension built on the OpenChamber SDK (`@openchamber/sdk`, UI kit `@openchamber/sdk/ui`). It has a **Redmine** panel for reading issues through the local Redmine MCP server and for watching issues for replies. It has no Redmine API key of its own and never writes to Redmine.

## What it does

- **My issues**: open issues assigned to the signed-in user across all projects. The **Only my issues** checkbox is on by default; turn it off to list all open issues you can access. The search box filters by title; entering `#123` (or `123`) opens issue 123 by number.
- **Issue details**: title, project, status, priority, assignee, dates, estimated and spent hours, description, custom fields, parent issue, subtasks, relations, attachments, and comments (journals) from oldest to newest. Issue text and comments are rendered as safe plain text: HTML is never executed, line breaks are preserved, and `http(s)` links open through OpenChamber.
- **Attachments**: clicking a file downloads it through the MCP tool `redmine_attachments`. Images are shown in the panel and enlarge when clicked; text files are shown as text. Other file types show only the saved path on the server (`saved_to`).
- **Insert into chat**: inserts the issue number, title, Redmine link, and a request to fetch the issue with the `redmine_issues` tool (`include=["journals"]`) into the composer of the active session. The same action is available from the composer's `+` menu (`attach: "dialog"`).
- **Pilnowane zadania**: over the SDK workspace calls (`listProjects`, `listSessions`) the panel lists sessions from all registered projects, and lets the user assign a Redmine issue number (typed manually or picked from the loaded “my issues” list) to a session with **Pilnuj**. The service computes the starting journal as the current maximum journal id (a GET read through MCP), writes the watch record in the existing registry format, and updates a sidebar mark on that session. The view lists every watch with the issue number and subject (when available), the session title, status `czeka na klienta`, the last check time, the error count from `<watch>.service.json`, a warning when `consecutiveErrors > 0`, and a **Usuń** button.
- **Sidebar marks**: the service sets `host.setMark({ sessionId }, { icon, tone: "info", text: "czeka na klienta #<id>" })` for each watched session. It clears the mark with `null` when the watch is removed or the issue is closed, and re-applies all active marks when the service starts (marks live only as long as the service process; `service.keepRunning` is declared). Limits: up to 200 marks and 60 changes a minute.
- **Mobile**: the panel works on the phone (`panel.mobile: true`) and uses OpenChamber theme variables for light and dark themes through `applyHostReady`.
- **Read-only**: it never writes to Redmine; every Redmine read is a GET.
- If the Redmine MCP server is unavailable or not configured, the panel shows a clear **Redmine MCP unavailable** message with a configuration hint.

## Requirements

A working Redmine MCP server exposing the tools `redmine_current_user`, `redmine_search`, `redmine_issues`, `redmine_projects`, and `redmine_attachments`. The server lives in [`../server`](../server). The service also runs `watch/redmine-notes-watch.js` with Node (`process.execPath`).

## Configuration

The service reads the MCP endpoint and bearer token on every request:

1. Environment variables `REDMINE_MCP_URL` and `REDMINE_MCP_TOKEN` (the token is sent as `Authorization: Bearer <token>`, or used as-is when it already starts with `Bearer`).
2. Otherwise the `redmine` entry in `~/.config/opencode/opencode.jsonc` (or `opencode.json`), under `mcp.servers.redmine`: its `url` and `headers.Authorization` header. The file is parsed as JSONC (comments and trailing commas are supported). Tokens are never logged or returned to the panel.

Other service environment variables:

- `REDMINE_WATCH_DIR` — watch registry directory (default `~/.local/state/redmine-watch/watches`).
- `REDMINE_WATCH_INTERVAL_MS` — check interval (default 300000 ms, for tests).
- `REDMINE_WATCH_ENV_FILE` — env file written into new panel-created watches (default `~/.config/redmine-mcp/env`), passed to the watch script as `--env-file`. Existing watch files keep their own env file.

The base Redmine URL used for issue links is taken from a `redmine_search` result (or from attachment URLs when search returns nothing). The signed-in user name comes from `redmine_current_user`.

## Installation, build and updates

In OpenChamber: **Settings → Extensions**, then paste the repository URL, `https://github.com/levy52/redmine-mcp`, and add it. The extension manifest is the `package.json` in the repository root; the panel files live in `openchamber-extension/`.

The package is built from TypeScript with the SDK tools. No OpenChamber runtime compiles TypeScript; commit the built `.js` files:

```sh
bun install
bunx openchamber-guest-bundle openchamber-extension/panel/main.ts openchamber-extension/panel/main.js
bunx openchamber-guest-bundle --node openchamber-extension/service/main.ts openchamber-extension/service/main.js
bunx openchamber-guest-check
```

OpenChamber checks for updates by reading `version` from `package.json` and comparing it with the installed version. An update is offered only when the published version is higher, so bump `version` in every change that modifies the panel or the service. Use **Check for updates** in **Settings → Extensions** to skip the one-hour check interval.

Permissions are requested in `package.json`. The 0.3.0 update adds the `sessions` capability (listing projects/sessions for the watch form) and `marks` (sidebar marks on watched sessions) while keeping `prompt` and `sessionControl`. After updating to a version with new permissions, approve them in OpenChamber: **Settings → Extensions → Update** (or the approval dialog shown for the update). Do not register watches before the user approves them — `sessions` and `marks` calls are refused with `NOT_GRANTED` until approved.

## Service routes

All routes require the host bearer token. Every route is a read-only `GET` except the explicit watch mutations:

- `GET /health` — `{ ok: true }`
- `GET /me` — signed-in Redmine user
- `GET /issues?mine=1|0` — open issues, optionally assigned to `me`
- `GET /issue?id=<number>` — issue details with journals, attachments, relations, and children, plus its Redmine URL
- `GET /attachment?id=<id>` — downloads the attachment through MCP and returns metadata, `saved_to`, and an image data URL or text preview when applicable
- `GET /watches` — active Redmine issue watches from the registry (`issueId`, `sessionId`, `fromJournal`, `flags`, `createdAt`, `lastCycle`, `consecutiveErrors`, `errorNotified`); never returns env file contents or API keys
- `POST /watches` — body `{ "issueId": <number>, "sessionId": "ses_..." }`. Reads the issue (GET through MCP, `include: ["journals"]`), sets `fromJournal` to the current maximum journal id, writes `<issueId>-<sessionId>.json` in the existing registry format, resets stale state files, refreshes marks, and returns `{ watch, subject }`. Responses never contain env or API keys.
- `DELETE /watches?issueId=<number>&sessionId=ses_...` — `POST /watches/remove` with JSON body is also accepted. Removes the watch, state and service-state files, refreshes marks (clearing the session mark when no watch remains), and returns `{ removed: true }`.

## Watching an issue for replies

The extension service wakes an agent session when a watched Redmine issue gets a reply or is closed. Watches live as JSON files in `~/.local/state/redmine-watch/watches` (override with `REDMINE_WATCH_DIR`), so they survive a laptop or OpenChamber restart. The registry format is unchanged, so watches registered earlier and by `watch/redmine-watch-add.js` keep working.

Register a watch from the panel (**Pilnowane zadania → Pilnuj**) without involving an agent. The service determines the starting point itself with a GET read; it never calls `wait.start` or a shell command for this. An agent can still register a watch with the script:

```sh
node /home/levy52/src/redmine-mcp-dev/watch/redmine-watch-add.js \
  --issue 67286 --session "$OPENCODE_SESSION_ID" \
  --from-journal 643659 --env-file /home/levy52/.config/redmine-mcp/env
```

The service checks the registry on startup and every 5 minutes (`REDMINE_WATCH_INTERVAL_MS` overrides the interval for tests). New output is sent to the session with `sessions.send` (through `createServiceHost`); a closed issue moves the watch to `done/` and clears its sidebar mark. A state file that does not parse as JSON is moved aside to `<state>.uszkodzony-<YYYY-MM-DD>` (with a suffix if one already exists) and treated as missing, so the watch heals itself and reports pending events. Everything is read-only: the watcher only sends GET requests to Redmine.
