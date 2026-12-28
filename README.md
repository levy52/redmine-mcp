# redmine-mcp

A read-only [Model Context Protocol](https://modelcontextprotocol.io) server for Redmine: search and read issues, projects, statuses and attachments from Cursor, OpenCode or any other MCP client.

- `server/` is the server: one file, Node.js 18+, no dependencies, HTTP by default and stdio on request. See [server/README.md](server/README.md).
- `deploy/` has a hardened systemd user unit and an installer for running it as a background service.
- `openchamber-extension/` is an optional [OpenChamber](https://github.com/openchamber/openchamber) panel that shows your Redmine issues next to the chat. Install it in OpenChamber by pasting this repository's URL in **Settings → Extensions**; see [openchamber-extension/README.md](openchamber-extension/README.md).

Quick start for Cursor (stdio): add the server to `mcp.json` as described in [server/README.md](server/README.md#client-configuration).
