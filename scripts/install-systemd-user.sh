#!/bin/sh
# Install (or update) + enable the missy systemd user service. Idempotent.
# Prerequisites: npm run build (both workspaces), ~/.local/bin/missy wrapper.
# No custody file — the server holds zero credentials (dumb-pipe proxy).
set -e

UNIT_DIR="$HOME/.config/systemd/user"
UNIT_SRC="$(cd "$(dirname "$0")" && pwd)/systemd/missy.service"

# A manually started `missy serve` would hold port 7431 and starve the unit.
# Only kill our own serve process, never anything else on that port.
pkill -f 'node .*packages/server/dist/bin/missy\.js serve' 2>/dev/null && {
  echo "stopped a manually started missy serve"
  sleep 1
} || true

mkdir -p "$UNIT_DIR"
cp "$UNIT_SRC" "$UNIT_DIR/missy.service"
systemctl --user daemon-reload
systemctl --user enable --now missy.service

if loginctl enable-linger "$USER" 2>/dev/null; then
  echo "linger enabled — missy starts at boot, before login"
else
  echo "linger not enabled — missy starts at login instead (run 'loginctl enable-linger' later if wanted)"
fi

echo "missy.service is $(systemctl --user is-active missy.service). Logs: journalctl --user -u missy -f"
