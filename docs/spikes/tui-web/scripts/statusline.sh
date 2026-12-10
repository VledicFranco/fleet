#!/bin/sh
# Statusline sink: keep the latest statusline JSON (has rate_limits, cost, context_window) and print a short line.
D=$(cd "$(dirname "$0")" && pwd)
cat > "$D/statusline.latest.json"; echo "fleet: ok"
