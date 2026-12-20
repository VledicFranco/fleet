#!/usr/bin/env node
// Command-hook relay: Claude Code pipes the hook JSON on stdin; we POST it to the node daemon.
// Used for events that don't support `type: "http"` hooks (SessionStart, SessionEnd). What the daemon answers a
// SessionStart with, if it holds anything for the conversation (src/context.ts), is printed: Claude Code reads it from
// this command's output. Any other answer prints nothing.
// usage: hook-relay.mjs <url> <secret>
const [url, secret] = process.argv.slice(2);
let body = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (body += c));
process.stdin.on('end', async () => {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body, signal: AbortSignal.timeout(3000) });
    const answer = r.ok ? await r.text() : '';
    // Exiting drops what a pipe has not taken yet: wait until it has.
    if (answer.includes('"hookSpecificOutput"')) await new Promise((done) => process.stdout.write(answer, done));
  } catch { /* never block Claude Code on the daemon */ }
  process.exit(0);
});
