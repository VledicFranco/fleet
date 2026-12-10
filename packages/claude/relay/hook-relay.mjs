#!/usr/bin/env node
// Command-hook relay: Claude Code pipes the hook JSON on stdin; we POST it to the node daemon.
// Used for events that don't support `type: "http"` hooks (SessionStart, SessionEnd).
// usage: hook-relay.mjs <url> <secret>
const [url, secret] = process.argv.slice(2);
let body = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (body += c));
process.stdin.on('end', async () => {
  try {
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body, signal: AbortSignal.timeout(3000) });
  } catch { /* never block Claude Code on the daemon */ }
  process.exit(0);
});
