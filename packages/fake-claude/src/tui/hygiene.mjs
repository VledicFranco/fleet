// Process-hygiene test switches (docs/spec.md «fake-claude test switches»): helpers that outlive fake-claude, and a
// fake-claude that will not stop, so the node's cleanup can be tested against the worst a real claude does.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cwd, sessionId, writeJson } from './config.mjs';

// FAKE_CLAUDE_LINGER=1: start two helpers that do not exit with us, like an MCP server or a tool shell that
//   ignores the hangup. One stays in our process group and ignores SIGHUP and SIGTERM (only SIGKILL ends it);
//   one runs in its own session, like a background job that left the group. Pids go to <cwd>/.fake-claude-procs.json.
// FAKE_CLAUDE_STUCK=1: ignore SIGHUP, SIGTERM and a closed terminal, like a claude hung while shutting down.
// Everything started this way exits on its own after 120s, so a broken test run cannot leak processes.
export const STUCK = process.env.FAKE_CLAUDE_STUCK === '1';

export function startHygieneSwitches() {
  if (process.env.FAKE_CLAUDE_LINGER === '1') {
    const linger = (ignore) => `${ignore.map((sig) => `process.on('${sig}',()=>{});`).join('')}setTimeout(()=>{},120000)`;
    const inGroup = spawn(process.execPath, ['-e', linger(['SIGHUP', 'SIGTERM']), 'fake-claude-helper-group'], { stdio: 'ignore' });
    const escaped = spawn(process.execPath, ['-e', linger(['SIGHUP']), 'fake-claude-helper-detached'], { stdio: 'ignore', detached: true });
    inGroup.unref(); escaped.unref();
    try { writeJson(path.join(cwd, '.fake-claude-procs.json'), { claude: process.pid, sessionId, helpers: [inGroup.pid, escaped.pid] }); } catch {}
  }
  if (STUCK) setTimeout(() => process.exit(0), 120000);
}
