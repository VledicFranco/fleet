#!/bin/sh
# Hook sink: append {"hook": <event>, "payload": <stdin json>} records to events.jsonl next to this script.
D=$(cd "$(dirname "$0")" && pwd)
printf '{"hook":"%s","payload":' "$1" >> "$D/events.jsonl"; cat >> "$D/events.jsonl"; printf '}\n' >> "$D/events.jsonl"
