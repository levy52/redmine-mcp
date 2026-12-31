# Redmine issues (OpenChamber extension)

OpenChamber extension with a **Redmine** panel for reading issues through the local Redmine MCP server. It has no Redmine API key of its own and never writes to Redmine.

## What it does

- **My issues**: open issues assigned to the signed-in user across all projects. The **Only my issues** checkbox is on by default; turn it off to list all open issues you can access. The search box filters by title; entering `#123` (or `123`) opens issue 123 by number.
- **Issue details**: title, project, status, priority, assignee, dates, estimated and spent hours, description, custom fields, parent issue, subtasks, relations, attachments, and comments (journals) from oldest to newest. Issue text and comments are rendered as safe plain text: HTML is never executed, line breaks are preserved, and `http(s)` links open through OpenChamber.
- **Attachments**: clicking a file downloads it through the MCP tool `redmine_attachments`. Images are shown in the panel and enlarge when clicked; text files are shown as text. Other file types show only the saved path on the server (`saved_to`).
- **Insert into chat**: inserts the issue number, title, Redmine link, and a request to fetch the issue with the `redmine_issues` tool (`include=["journals"]`) into the composer of the active session. The same action is available from the composer's `+` menu (`attach: "dialog"`).
- **Mobile**: the panel works on the phone (`panel.mobile: true`) and uses OpenChamber theme variables for light and dark themes.
- **Read-only**: it never writes to Redmine and has no form for a Redmine URL or API key.
- If the Redmine MCP server is unavailable or not configured, the panel shows a clear **Redmine MCP unavailable** message with a configuration hint.

## Requirements

A working Redmine MCP server exposing the tools `redmine_current_user`, `redmine_search`, `redmine_issues`, `redmine_projects`, and `redmine_attachments`. The server lives in [`../server`](../server).

## Configuration

The service reads the MCP endpoint and bearer token on every request:

1. Environment variables `REDMINE_MCP_URL` and `REDMINE_MCP_TOKEN` (the token is sent as `Authorization: Bearer <token>`, or used as-is when it already starts with `Bearer`).
2. Otherwise the `redmine` entry in `~/.config/opencode/opencode.jsonc` (or `opencode.json`), under `mcp.servers.redmine`: its `url` and `headers.Authorization` header. The file is parsed as JSONC (comments and trailing commas are supported). Tokens are never logged or returned to the panel.

The base Redmine URL used for issue links is taken from a `redmine_search` result (or from attachment URLs when search returns nothing). The signed-in user name comes from `redmine_current_user`.

## Installation

In OpenChamber: **Settings → Extensions**, then paste the repository URL, `https://github.com/levy52/redmine-mcp`, and add it. The extension manifest is the `package.json` in the repository root; the panel files live in this folder.

To install from a local clone instead, choose **Add local folder** and select the repository root (the folder with `package.json`), not this subfolder.

Approve the requested `service` and `prompt` permissions. The **Redmine** panel appears in the right rail, and **Redmine** is also listed in the composer's `+` menu.

There is no build step and no npm dependencies. `panel/main.js` is a classic browser script loaded by `panel/index.html`; `service/main.js` runs directly in the Node host runtime. Changes to these files take effect without rebuilding OpenChamber.

## Updates

OpenChamber checks for updates by reading `version` from the `package.json` in the repository root and comparing it with the installed version. An update is offered only when the published version is higher, so bump `version` in every commit that changes the panel or the service. Use **Check for updates** in **Settings → Extensions** to skip the one-hour check interval.

## Service routes

All routes require the host bearer token and only answer `GET`:

- `/health` — `{ ok: true }`
- `/me` — signed-in Redmine user
- `/issues?mine=1|0` — open issues, optionally assigned to `me`
- `/issue?id=<number>` — issue details with journals, attachments, relations, and children, plus its Redmine URL
- `/attachment?id=<id>` — downloads the attachment through MCP and returns metadata, `saved_to`, and an image data URL or text preview when applicable
- `/watches` — active Redmine issue watches registered for this extension (`issueId`, `sessionId`, `fromJournal`, `flags`, `createdAt`, `lastCycle`, `consecutiveErrors`, `errorNotified`); never returns env file contents or API keys

## Watching an issue for replies

The extension service can wake an agent session when a watched Redmine issue gets a reply or is closed. Watches live as JSON files in `~/.local/state/redmine-watch/watches` (override with `REDMINE_WATCH_DIR`), so they survive a laptop or OpenChamber restart.

Register a watch from an agent session:

```sh
node /home/levy52/src/redmine-mcp-dev/watch/redmine-watch-add.js \
  --issue 67286 --session "$OPENCODE_SESSION_ID" \
  --from-journal 643659 --env-file /home/levy52/.config/redmine-mcp/env
```

The service checks the registry on startup and every 5 minutes (`REDMINE_WATCH_INTERVAL_MS` overrides the interval for tests). New output is sent to the session with `sessions.send`; a closed issue moves the watch to `done/`. A state file that does not parse as JSON is moved aside to `<state>.uszkodzony-<YYYY-MM-DD>` (with a suffix if one already exists) and treated as missing, so the watch heals itself and reports pending events. Everything is read-only: the watcher only sends GET requests to Redmine.

Updating the extension to a version with `sessionControl` and `keepRunning` asks the user to approve the new permissions in OpenChamber (**Settings → Extensions → Update**). Do not register watches before the user approves them.
