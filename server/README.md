# redmine-mcp

Model Context Protocol (MCP) server for Redmine. Read-only by default; the OpenChamber extension writes tool switches to `~/.config/redmine-mcp/settings.json`, and `REDMINE_ALLOW_WRITE=1` still forces write mode (currently `redmine_time_log` and `redmine_issue_add_note`).

Single file, CommonJS, Node.js >= 18, no npm dependencies. It speaks MCP over HTTP (default) or stdio and calls the public Redmine REST API with `X-Redmine-API-Key`. By default it never sends anything but GET to Redmine; write mode is described below.

## Tools

Seven read tools, all read-only. Write tools (`redmine_time_log` and `redmine_issue_add_note`, see Write mode) appear only when enabled in the settings file or with `REDMINE_ALLOW_WRITE=1`; `redmine_time_entries` can be hidden in the settings file:

| Tool | What it does |
| --- | --- |
| `redmine_current_user` | Logged-in Redmine user (id, name, login). Optional `include`: `memberships`, `groups`. The `api_key` field is removed from the response. |
| `redmine_search` | Full-text search of issues. Returns `id`, `title`, `url`, `snippet`, `date`. Options: `q` (required), `project_id`, `titles_only`, `all_words`, `limit`, `max_pages`. Empty or missing `q` returns an empty list without calling Redmine. |
| `redmine_issues` | `action=list`: filtered list, `query` holds Redmine filters (`assigned_to_id:"me"`, `status_id:"*"`, `sort`, ...). `action=get`: one issue by `issue_id`, optional `include` (`journals`, `attachments`, `relations`, `children`, `watchers`, `changesets`). |
| `redmine_projects` | `action=list`: projects list. `action=get`: one project by `project_id` (id or identifier), optional `include` (`trackers`, `issue_categories`, `enabled_modules`, `time_entry_activities`). |
| `redmine_issue_statuses` | All issue statuses (`id`, `name`, `is_closed`); use the ids as `status_id` in `redmine_issues`. |
| `redmine_attachments` | Downloads an attachment to the local attachments directory and returns its metadata plus `saved_to`. `attachment_id` (digits only), `download` (default `true`; `false` returns metadata only). Files over 50 MB are skipped, and a `content_url` pointing outside the Redmine host is never fetched. |
| `redmine_time_entries` | Read-only list of time entries. Optional filters: `user_id` (digits or `me`), `issue_id` (digits), `project_id` (id or identifier), `from` and `to` (`YYYY-MM-DD`, inclusive; `from` must not be after `to`). `limit` (1-100, default 25) and `offset` (>= 0, default 0) select a slice. Returns `total_count`, `fetched`, `complete`, `total_hours`, `by_issue` (`issue_id`, `subject`, `hours` summed per issue, sorted by hours descending) and `time_entries` sorted by `spent_on` ascending (then `id`) with `id`, `spent_on`, `hours`, `user`, `issue` (with fetched `subject`, or `null`), `project`, `activity`, `comments`. All entries are fetched up to 1000 (10 pages of 100) for the sums; `complete` is `false` when Redmine reports more entries than fetched. |

Payload shapes:

- Single-resource tools return `{"ok", "status", "statusText", "headers": {"content-type", "etag"}, "body"}`. HTTP 4xx/5xx from Redmine is returned as a normal tool result with `ok: false`, not as an MCP error.
- List tools return `{"status", "page_count", "item_count", "total_count", "truncated", "items"}`. `total_count` is omitted when Redmine did not supply one.
- `redmine_attachments` adds `saved_to` (absolute path) and `saved_bytes`, or `saved_to: null` with a `note` when the download was skipped or failed.

Pagination: `limit` is the page size (default 100, allowed 1-1000; Redmine caps pages at 100 items) and `max_pages` is the number of pages to fetch (default 10, allowed 1-1000). Both can be given top-level or inside `query`; the top-level value wins. Remaining `query` keys are sent to Redmine as query-string parameters: arrays become repeated keys, other values are stringified. `limit` and `max_pages` are consumed and never forwarded.

## Tool visibility and extension settings

By default all seven read tools are visible and both write tools are hidden. The OpenChamber extension service writes these switches atomically to `~/.config/redmine-mcp/settings.json` (override with `REDMINE_SETTINGS_FILE`):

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

The file holds only booleans and the schema version, never URLs or credentials. The server reads it on every `tools/list` and `tools/call`, so a change applies without restarting the server. A missing, unreadable or corrupt file (or an unknown `schemaVersion`) falls back to the defaults above: `redmine_time_entries` visible, write tools hidden. A hidden tool is absent from `tools/list`, and calling it returns `Unknown tool: <name>`.

`REDMINE_ALLOW_WRITE=1` still exposes both write tools regardless of the file (for the test container and `run.sh`); without it the file decides writes. `redmine_time_entries` visibility always follows the file. An agent in an already running session sees the changed tool list only after the Redmine MCP server is restarted in that session (or in a new session).

## Write mode

By default the server is read-only. Write mode is enabled per tool by the settings file or forced for both tools by `REDMINE_ALLOW_WRITE=1` (any other value or no value leaves the file in charge). With write mode off, write tools stay hidden and cannot be called. Write operations may make Redmine send e-mail notifications, so never enable write tools on a production Redmine without the owner's decision.

Write tools (listed only when enabled by the settings file or `REDMINE_ALLOW_WRITE=1`):

- `redmine_time_log` - adds one time entry to an issue. Parameters: `issue_id` (digits), `hours` (> 0 and <= 24), `activity_id` (positive integer; list with `redmine_projects` `include=time_entry_activities`), optional `spent_on` (`YYYY-MM-DD`, default today decided by Redmine), optional `comments` (max 1024 characters). After saving it re-reads the entry and returns `created`, `verified`, `time_entry` and `mismatches`.
- `redmine_issue_add_note` - adds one comment (journal note) to an issue; it does not change status, assignee, other fields or time. Parameters: `issue_id` (digits), `notes` (1 to 65535 characters, not blank), optional `private_notes` (boolean, default `false`; visible only to roles allowed to see private notes). May send e-mail notifications to watchers and the assignee. After saving it re-reads the issue journals and returns `created`, `verified`, `journal` and `mismatches`.

## Environment variables

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `REDMINE_URL` | yes | - | Redmine base URL, e.g. `https://redmine.example.com` |
| `REDMINE_API_KEY` | yes | - | Redmine API key, sent as `X-Redmine-API-Key` |
| `REDMINE_MCP_HOST` | no | `127.0.0.1` | HTTP listen address |
| `REDMINE_MCP_PORT` | no | `6791` | HTTP listen port |
| `REDMINE_MCP_TOKEN` | yes in HTTP mode | - | Bearer token required by `POST /mcp` |
| `REDMINE_DOWNLOAD_DIR` | no | `<homedir>/.cache/redmine-mcp/attachments` | Where attachments are saved |
| `REDMINE_MCP_TRANSPORT` | no | `http` | `http` or `stdio` |
| `REDMINE_SETTINGS_FILE` | no | `<homedir>/.config/redmine-mcp/settings.json` | Extension settings file read on every `tools/list` and `tools/call` |

Missing `REDMINE_URL` or `REDMINE_API_KEY` prints a message to stderr and exits with code 1. Missing `REDMINE_MCP_TOKEN` in HTTP mode prints `REDMINE_MCP_TOKEN is required` and exits with code 1.

## Running

HTTP (default; `/health` gives 200 without auth, `POST /mcp` needs `Authorization: Bearer <token>`):

```sh
REDMINE_URL=https://redmine.example.com \
REDMINE_API_KEY=your-api-key \
REDMINE_MCP_TOKEN=some-long-random-token \
node server.js
```

stdout is not used in HTTP mode; the listen log goes to stderr.

stdio (no token needed):

```sh
REDMINE_URL=https://redmine.example.com REDMINE_API_KEY=your-api-key node server.js --stdio
```

Flags: `--stdio` selects stdio, `--http` is the default and wins over `REDMINE_MCP_TRANSPORT=stdio`, `--http --stdio` together prints `Cannot combine --http and --stdio` and exits 1.

HTTP endpoints:

- `GET /health` -> `200` body `ok`, no authentication.
- `POST /mcp` with `Authorization: Bearer <token>` -> JSON-RPC 2.0, single message or batch array. Notifications (and batches with only notifications, and `[]`) get `202` with an empty body.
- `DELETE /mcp` -> `200`.
- Any other method on `/mcp` -> `405` with `Allow: POST, DELETE`.
- Wrong path -> `404`, missing/wrong token -> `401`, invalid JSON -> `400` with a `-32700` JSON-RPC error.

stdio accepts both newline-delimited JSON and `Content-Length: N\r\n\r\n<body>` frames, and answers in the framing the request used.

## Client configuration

### Cursor, stdio

```json
{
  "mcpServers": {
    "redmine": {
      "command": "node",
      "args": ["/absolute/path/to/redmine-mcp/server.js", "--stdio"],
      "env": {
        "REDMINE_URL": "https://redmine.example.com",
        "REDMINE_API_KEY": "your-api-key"
      }
    }
  }
}
```

### Cursor, HTTP

```json
{
  "mcpServers": {
    "redmine": {
      "url": "http://127.0.0.1:6791/mcp",
      "headers": {
        "Authorization": "Bearer some-long-random-token"
      }
    }
  }
}
```

### OpenCode, HTTP

```json
{
  "mcp": {
    "redmine": {
      "type": "remote",
      "url": "http://127.0.0.1:6791/mcp",
      "headers": {
        "Authorization": "Bearer some-long-random-token"
      },
      "enabled": true
    }
  }
}
```

### OpenCode, stdio

```json
{
  "mcp": {
    "redmine": {
      "type": "local",
      "command": ["node", "/absolute/path/to/redmine-mcp/server.js", "--stdio"],
      "environment": {
        "REDMINE_URL": "https://redmine.example.com",
        "REDMINE_API_KEY": "your-api-key"
      },
      "enabled": true
    }
  }
}
```

## Running as a systemd user service

The repository ships a hardened unit in `deploy/`, with an installer:

```sh
deploy/install.sh
```

The first run creates `~/.config/redmine-mcp/env` (mode 600) from `deploy/env.example` and stops so you can fill in `REDMINE_URL`, `REDMINE_API_KEY` and `REDMINE_MCP_TOKEN`. Run it again to install and start the service. The script copies `server.js` to `~/.local/share/redmine-mcp/`, writes `~/.config/systemd/user/redmine-mcp.service`, enables it and restarts it. It uses `/usr/bin/node` (or `NODE_BIN=/path/to/node`); a Node from nvm is not recommended because its path changes with the version. Node 18 or newer is required.

Useful commands:

```sh
systemctl --user status redmine-mcp
journalctl --user-unit redmine-mcp -f
systemctl --user restart redmine-mcp
```

Use `--user-unit`, not `-u`: user-service output is stored in the system journal, and `journalctl --user -u` only looks at a per-user journal file that does not exist when the journal is volatile.

To keep the service running after you log out: `loginctl enable-linger "$USER"`.

What the unit does, according to `systemd.service(5)` and `systemd.exec(5)`:

- Output goes to journald; there is no `StandardError=null`.
- `Restart=on-failure` with `RestartSec=2` and at most 5 starts per minute (`StartLimitBurst`).
- The root file system and the home directory are read-only. The only writable path is `~/.cache/redmine-mcp` (`CacheDirectory=`), where attachments are saved. `/tmp` is private, devices and kernel interfaces are hidden, new privileges are blocked, address families are limited to IPv4, IPv6 and Unix sockets, and system calls are filtered to `@system-service` without `@privileged` and `@resources`.
- Files the service creates are readable only by you (`UMask=0077`).

Check the result with `systemd-analyze --user security redmine-mcp.service`. The shipped unit scores about 3.7 ("OK"); the remaining exposure comes from the things the server needs: network access and a writable cache directory.

### Custom attachments directory

If `REDMINE_DOWNLOAD_DIR` points outside `~/.cache/redmine-mcp`, the sandbox must allow writing there. Create a drop-in with `systemctl --user edit redmine-mcp` and add:

```ini
[Service]
ReadWritePaths=/path/to/attachments
```

## Getting the Redmine API key

In Redmine go to **My account** (Polish UI: **Moje konto**) and click **API key** / **Klucz dostępu API**; if it is not shown, press **Show** / **Pokaż**. Use it as `REDMINE_API_KEY`.

## Read-only by default

The server is read-only by default; the settings file or `REDMINE_ALLOW_WRITE=1` can expose write tools (currently `redmine_time_log` and `redmine_issue_add_note`). With write mode off there are no write endpoints and every Redmine request is a GET. `redmine_current_user` deliberately strips the `api_key` field from the returned user object, so the key is never handed to the MCP client.

## Compatibility

The tool names, descriptions and input schemas are kept compatible with [`@pavelsmith/redmine-mcp`](https://www.npmjs.com/package/@pavelsmith/redmine-mcp) (MIT), so existing prompts and client configurations keep working. The server code itself is a separate implementation.
