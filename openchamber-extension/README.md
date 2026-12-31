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

## Extension settings

The options live on the extension card in **Settings → Extensions** (manifest `contributes.settings`), not in the panel tab. The host returns values as strings (`"true"`/`"false"`, interval `"1"`/`"5"`/`"15"`). The service reads them through `host.readSettings()` every 2 seconds (`REDMINE_SETTINGS_POLL_MS` overrides this for tests), so changes apply without restarting the service.

**Pilnowanie zadań** (issue watching):

- **Pilnowanie włączone** (default yes): when off, the service neither checks the registry nor wakes sessions; registry files stay untouched and marks are cleared.
- **Pomijaj moje notatki** (default yes) → `--skip-own` on every check; it overrides this flag from watch files, and the watch files stay unchanged.
- **Pomijaj notatki prywatne** (default no) → `--no-private`.
- **Reaguj na przepisanie zadania na mnie** (default yes) → `--assigned-to-me`.
- **Częstotliwość sprawdzania** (1, 5 or 15 minutes; default 5): changes apply without restarting the service.
- **Znaczniki przy sesjach** (default yes): when off, the service removes session marks; when on, it sets them.

The three flag settings override the matching flags (`--skip-own`, `--no-private`, `--assigned-to-me`) from watch files; any other flags in a watch file are kept. Watch files themselves are never modified by settings.

**Serwer MCP** (tools visibility):

- **Narzędzie redmine_time_entries widoczne** (default yes).
- **Narzędzie zapisu redmine_time_log** (default no) — **OSTRZEŻENIE: zapis do Redmine wysyła maile do osób przypisanych i obserwujących zadanie.**
- **Narzędzie zapisu redmine_issue_add_note** (default no) — same warning: writes send e-mail notifications to the assignee and watchers.

After every change the service atomically writes these three switches to `~/.config/redmine-mcp/settings.json` (`REDMINE_SETTINGS_FILE` overrides the path):

```json
{
  "schemaVersion": 1,
  "tools": {
    "redmine_time_entries": true,
    "redmine_time_log": false,
    "redmine_issue_add_note": false
  }
}
```

The file contains only booleans and the schema version, no URLs or credentials. The MCP server reads it on every `tools/list` and `tools/call` without restarting; `REDMINE_ALLOW_WRITE=1` still exposes both write tools (test container, `run.sh`), otherwise the file decides. The production systemd unit (`ProtectHome=read-only`, writable only `~/.cache/redmine-mcp`) can read this path; the OpenChamber service process (no sandbox) writes it. Details in [`../server/README.md`](../server/README.md).

## Configuration

The service reads the MCP endpoint and bearer token on every request:

1. Environment variables `REDMINE_MCP_URL` and `REDMINE_MCP_TOKEN` (the token is sent as `Authorization: Bearer <token>`, or used as-is when it already starts with `Bearer`).
2. Otherwise the `redmine` entry in `~/.config/opencode/opencode.jsonc` (or `opencode.json`), under `mcp.servers.redmine`: its `url` and `headers.Authorization` header. The file is parsed as JSONC (comments and trailing commas are supported). Tokens are never logged or returned to the panel.

Other service environment variables:

- `REDMINE_WATCH_DIR` — watch registry directory (default `~/.local/state/redmine-watch/watches`).
- `REDMINE_WATCH_INTERVAL_MS` — overrides the settings check interval in milliseconds (test only; normally the `watch-interval` setting decides: 1, 5 or 15 minutes).
- `REDMINE_WATCH_ENV_FILE` — env file written into new panel-created watches (default `~/.config/redmine-mcp/env`), passed to the watch script as `--env-file`. Existing watch files keep their own env file.
- `REDMINE_SETTINGS_FILE` — path of the MCP settings file (default `~/.config/redmine-mcp/settings.json`).
- `REDMINE_SETTINGS_POLL_MS` — settings polling interval in milliseconds for tests (default 2000).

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

Permissions are requested in `package.json`. The 0.3.0 update added the `sessions` capability (listing projects/sessions for the watch form) and `marks` (sidebar marks on watched sessions) while keeping `prompt` and `sessionControl`. The 0.3.1 update only adds `contributes.settings` (extension settings on the extension card) and requests no new permissions. After updating to a version with new permissions, approve them in OpenChamber: **Settings → Extensions → Update** (or the approval dialog shown for the update). Do not register watches before the user approves them — `sessions` and `marks` calls are refused with `NOT_GRANTED` until approved.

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

The service checks the registry on startup and at the interval chosen in the extension settings (default 5 minutes; `watch-interval` accepts 1, 5 or 15 minutes and applies without restarting the service; `REDMINE_WATCH_INTERVAL_MS` overrides it for tests). The watch flags `--skip-own`, `--no-private` and `--assigned-to-me` come from the extension settings at every check and override the matching flags stored in watch files (the files themselves stay unchanged). New output is sent to the session with `sessions.send` (through `createServiceHost`); a closed issue moves the watch to `done/` and clears its sidebar mark. A state file that does not parse as JSON is moved aside to `<state>.uszkodzony-<YYYY-MM-DD>` (with a suffix if one already exists) and treated as missing, so the watch heals itself and reports pending events. Everything is read-only: the watcher only sends GET requests to Redmine.
