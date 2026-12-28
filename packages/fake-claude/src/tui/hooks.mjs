// What a real claude sends out: hooks (HTTP or command, as the generated --settings ask) and the statusline JSON,
// including rate_limits once a turn has run. This is how the node learns the session's state and usage.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { settings, sessionId, transcriptPath, cwd, opts, VERSION, modelId, modelDisplay, log } from './config.mjs';
import { S, readUsage } from './state.mjs';
import { render } from './render.mjs';

function runCommand(command, input, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (code) => { if (done) return; done = true; clearTimeout(t); resolve({ code, out }); };
    let child;
    try { child = spawn('sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'], cwd }); } catch { return resolve({ code: -1, out: '' }); }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(-1); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => finish(-1));
    child.on('close', (code) => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/**
 * How long a hook may take, in ms: the `timeout` its settings give it (seconds), else Claude Code's default (30 s for a
 * prompt's, 600 s for the others; the 1.5 s all of a SessionEnd's share is not copied). Then it is cut and forgotten.
 */
const limitOf = (event, h) => (h.timeout ?? (event === 'UserPromptSubmit' ? 30 : 600)) * 1000;

/**
 * Whether a group of hooks is for this tool, as Claude Code reads its `matcher` (https://code.claude.com/docs/en/hooks, read 2026-12-26): none, an empty one
 * or `*` is every tool; one of only letters, digits, `_`, `-`, spaces, `,` and `|` is a name, or a list of names, compared whole; any other is a regular
 * expression, tested anywhere in the name.
 */
function forTool(matcher, tool) {
  if (tool === undefined || matcher === undefined || matcher === '' || matcher === '*') return true;
  if (/^[\w\- ,|]+$/.test(matcher)) return matcher.split(/[,|]/).map((s) => s.trim()).includes(tool);
  try { return new RegExp(matcher).test(tool); } catch { return false; }
}

/**
 * Runs an event's hooks, one after the other, each waited for; answers with what its commands that succeeded printed. `answers`: what its HTTP
 * hooks answered, each a JSON object (Claude Code reads a decision from it; one that answers nothing, or is cut off at its limit, decides nothing).
 */
async function fireHook(event, extra = {}, answers = []) {
  if (event === 'UserPromptSubmit') S.promptId = crypto.randomUUID();
  const groups = settings.hooks?.[event];
  const printed = [];
  if (!Array.isArray(groups)) return printed;
  const payload = { session_id: sessionId, transcript_path: transcriptPath, cwd, hook_event_name: event, permission_mode: S.mode, ...(S.promptId ? { prompt_id: S.promptId } : {}), ...extra };
  const body = JSON.stringify(payload);
  for (const g of groups) {
    if (!forTool(g?.matcher, extra.tool_name)) continue;
    for (const h of g?.hooks ?? []) {
      try {
        if (h.type === 'http' && h.url) {
          await fetch(h.url, { method: 'POST', headers: { 'content-type': 'application/json', ...(h.headers || {}) }, body, signal: AbortSignal.timeout(limitOf(event, h)) }).then((r) => r.text()).then((t) => { const j = JSON.parse(t); if (j && typeof j === 'object') answers.push(j); }).catch(() => {});
        } else if (h.type === 'command' && h.command) {
          const { code, out } = await runCommand(h.command, body, limitOf(event, h));
          if (code === 0 && out) printed.push(out);
        }
      } catch (e) { log('hook error', event, String(e)); }
    }
  }
  log('hook', event);
  return printed;
}

async function runStatusline() {
  const cmd = settings.statusLine?.command;
  if (!cmd) return;
  const u = readUsage();
  const now = Math.floor(Date.now() / 1000);
  const input = {
    session_id: sessionId, transcript_path: transcriptPath, cwd, session_name: opts.name, version: VERSION,
    model: { id: modelId, display_name: modelDisplay }, cost: { total_cost_usd: Number((S.turns * 0.0012).toFixed(6)) },
    context_window: { used_percentage: Math.min(100, S.turns * 2) },
  };
  if (S.turns > 0) input.rate_limits = { five_hour: { used_percentage: u.sessionPct, resets_at: now + 3 * 3600 }, seven_day: { used_percentage: u.weekPct, resets_at: now + 5 * 86400 } };
  const { out } = await runCommand(cmd, JSON.stringify(input));
  S.statusText = out.split('\n')[0] ?? '';
  render();
}

export { fireHook, runStatusline };
