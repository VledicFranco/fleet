#!/bin/sh
# The `claude` of a test environment: fake-claude from the release this node runs, so a change to it is tested too.
current="$(sed -n 's/.*"current": *"\([0-9a-f]\{40\}\)".*/\1/p' /data/keeper/node-*.json 2>/dev/null | head -n 1)"
bin="/data/keeper/releases/$current/packages/fake-claude/bin/fake-claude.mjs"
[ -n "$current" ] && [ -f "$bin" ] || bin=/opt/fleet/packages/fake-claude/bin/fake-claude.mjs
exec node "$bin" "$@"
