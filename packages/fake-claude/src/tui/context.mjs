// What the model knows besides what was said: the text its SessionStart hooks add, and how it goes away and comes again
// (/clear, /compact, a copy, --resume). As Claude Code documents it (https://code.claude.com/docs/en/hooks, read 2026-12-20): the
// hooks run with `source` startup, resume, clear or compact before the first prompt goes out; a hook's output is JSON with
// `hookSpecificOutput.additionalContext`, or plain text; past 10,000 characters the conversation gets a file's path and
// the first 2,000 instead; a resume also says how long ago the last reply was.
import fs from 'node:fs';
import path from 'node:path';
import * as config from './config.mjs';
import { S } from './state.mjs';
import { fireHook } from './hooks.mjs';
import { render } from './render.mjs';

const CONTEXT_MAX = 10_000;
const PREVIEW = 2_000;
/** SessionEnd hooks share this long when a conversation is cleared. */
const END_MS = 1500;

/** The text one hook's output adds, or ''. */
function added(out) {
  let text = out.trim();
  if (text.startsWith('{')) {
    try { text = String(JSON.parse(text).hookSpecificOutput?.additionalContext ?? ''); } catch { /* not JSON after all: plain text */ }
  }
  if (text.length <= CONTEXT_MAX) return text;
  const file = path.join(config.transcriptPath.replace(/\.jsonl$/, ''), `hook-context-${Date.now()}.txt`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return `Output too long, saved to ${file}. Preview:\n${text.slice(0, PREVIEW)}`;
}

/** A conversation begins, or goes on: its SessionStart hooks run, and a prompt typed meanwhile waits for them. */
export async function startConversation(source) {
  S.starting = true;
  const idle = source === 'resume' && S.lastReplyAt ? { seconds_since_last_response: Math.floor((Date.now() - S.lastReplyAt) / 1000) } : {};
  const said = await fireHook('SessionStart', { source, model: config.modelId, ...idle });
  const texts = said.map(added).filter(Boolean);
  S.context.push(...texts);
  S.unsaved.push(...texts);
  S.starting = false;
}

/** /clear: a new conversation in the same program, under a new session id, that knows nothing of the old one. */
export async function clearConversation() {
  S.starting = true;
  await Promise.race([fireHook('SessionEnd', { reason: 'clear' }), config.sleep(END_MS)]);
  config.newSession();
  Object.assign(S, { conv: [], context: [], unsaved: [], lastReplyAt: null });
  render();
  await startConversation('clear');
}

/** «Copy to … and continue» (account.mjs): it goes on in a copy of its transcript, under a new session id and as this login's; the one it was given stays as it is. */
export async function copyConversation() {
  const lines = fs.readFileSync(config.transcriptPath, 'utf8').split('\n').filter(Boolean);
  config.newSession();
  fs.writeFileSync(config.transcriptPath, lines.map((l) => `${JSON.stringify({ ...JSON.parse(l), sessionId: config.sessionId, account: config.email() })}\n`).join(''));
  await startConversation('fork');
}

/** /compact: the same conversation, of which only a summary is left. */
export async function compactConversation() {
  Object.assign(S, { conv: [{ text: '✻ Conversation compacted', color: config.COLOR.dim }], context: [], unsaved: [] });
  S.compacted = true;
  render();
  await startConversation('compact');
}
