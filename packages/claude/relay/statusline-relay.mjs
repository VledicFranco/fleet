#!/usr/bin/env node
// Statusline relay: forwards Claude Code's statusline JSON (rate_limits, cost, context) to the node
// daemon, then prints a statusline. If the account had its own statusLine command (passed base64 as
// the 3rd arg), it is run with the same stdin and its output is printed instead (chaining, RFC S-8).
// usage: statusline-relay.mjs <url> <secret> [base64(command)]
import { spawn } from 'node:child_process';
const [url, secret, chainB64] = process.argv.slice(2);
let body = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (body += c));
process.stdin.on('end', async () => {
  const post = fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body, signal: AbortSignal.timeout(2000) }).catch(() => {});
  let out = '';
  if (chainB64) {
    const cmd = Buffer.from(chainB64, 'base64').toString('utf8');
    out = await new Promise((resolve) => {
      const p = spawn('sh', ['-c', cmd], { stdio: ['pipe', 'pipe', 'ignore'] });
      let o = '';
      p.stdout.on('data', (d) => (o += d));
      p.on('close', () => resolve(o));
      p.on('error', () => resolve(''));
      p.stdin.end(body);
      setTimeout(() => { p.kill(); resolve(o); }, 3000);
    });
  }
  if (!out.trim()) {
    try {
      const j = JSON.parse(body);
      const rl = j.rate_limits ?? {};
      const parts = ['fleet'];
      if (rl.seven_day?.used_percentage != null) parts.push(`week ${Math.round(rl.seven_day.used_percentage)}%`);
      if (rl.five_hour?.used_percentage != null) parts.push(`5h ${Math.round(rl.five_hour.used_percentage)}%`);
      if (j.context_window?.used_percentage != null) parts.push(`ctx ${Math.round(j.context_window.used_percentage)}%`);
      out = parts.join(' · ');
    } catch { out = 'fleet'; }
  }
  process.stdout.write(out.replace(/\s+$/, '') + '\n');
  await post;
  process.exit(0);
});
