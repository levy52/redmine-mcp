# Working in this repository

Two products live here: a Redmine MCP server (read-only by default) (`server/`) and an OpenChamber panel (`openchamber-extension/`).
The panel manifest is the `package.json` in the repository root.

## Rules

- **Bump `version` in `package.json` with every change to the panel or its service.** OpenChamber offers an update only when the published `version` is higher than the installed one. Use semver (`0.1.2`).
- Commits: English, short, imperative, no mention of AI or tools, no trailers.
- No secrets, personal paths or real Redmine data in the repository. Test against a throwaway Redmine, never a production one.
- The server is read-only by default. Write tools exist only behind `REDMINE_ALLOW_WRITE=1`, must not be listed or callable without it, and are tested only against a throwaway Redmine. Add a new write tool only after an explicit decision of the owner (28.12.2026: `redmine_time_log`, `redmine_issue_add_note`). Never set the variable in the production service.
- The panel has no build step and no dependencies. Keep it plain JavaScript.
- Do not set `overflow` on both `html` and `body`; it breaks `position: sticky` (see `openchamber-extension/panel/style.css`).

## After a change

1. Push to `main`.
2. In OpenChamber: Settings → Extensions → Check for updates → Update.
3. Check the panel on desktop and on a phone.

Server changes do not need a version bump for the panel. A running service installed with `deploy/install.sh` needs the script run again to pick up a new `server.js`.
