#!/bin/sh
# missy CLI wrapper — mirrors the tada wrapper (no npm link; global prefix
# is root-owned). Point SERVER_DIST at the built server entry.
exec node "$HOME/memogarden/memogarden-missy/packages/server/dist/bin/missy.js" "$@"
