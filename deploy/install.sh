#!/usr/bin/env bash
# Installs the Redmine MCP server as a systemd user service.
# Usage: deploy/install.sh [--no-start]
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(dirname "$here")"
share="${XDG_DATA_HOME:-$HOME/.local/share}/redmine-mcp"
unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
env_dir="${XDG_CONFIG_HOME:-$HOME/.config}/redmine-mcp"
node_bin="${NODE_BIN:-}"

if [ -z "$node_bin" ]; then
  if [ -x /usr/bin/node ]; then node_bin=/usr/bin/node; else node_bin="$(command -v node || true)"; fi
fi
[ -n "$node_bin" ] && [ -x "$node_bin" ] || { echo "node not found; set NODE_BIN=/path/to/node" >&2; exit 1; }
node_major="$("$node_bin" -p 'process.versions.node.split(".")[0]')"
[ "$node_major" -ge 18 ] || { echo "Node >= 18 required, $node_bin is $("$node_bin" -v)" >&2; exit 1; }
case "$node_bin" in *"/.nvm/"*) echo "warning: $node_bin is an nvm path; it breaks when the nvm version changes" >&2 ;; esac

install -Dm755 "$repo/server/server.js" "$share/server.js"
install -Dm644 "$repo/server/README.md" "$share/README.md"
mkdir -p "$unit_dir"
sed "s#@NODE@#$node_bin#" "$here/redmine-mcp.service" > "$unit_dir/redmine-mcp.service"

if [ ! -f "$env_dir/env" ]; then
  install -dm700 "$env_dir"
  install -m600 "$here/env.example" "$env_dir/env"
  echo "Created $env_dir/env from the example. Edit it (URL, API key, token), then run this script again." >&2
  systemctl --user daemon-reload
  exit 0
fi
chmod 600 "$env_dir/env"

systemctl --user daemon-reload
systemctl --user enable redmine-mcp.service
if [ "${1:-}" != "--no-start" ]; then
  systemctl --user restart redmine-mcp.service
  systemctl --user --no-pager status redmine-mcp.service | head -n 8
fi
echo "Logs: journalctl --user-unit redmine-mcp -f"
