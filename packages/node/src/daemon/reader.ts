// The reader (ADR-017 §10): one answer to one text, from a hidden Claude session on the account that can do nothing but
// answer: no tools, no MCP server, no slash commands (launch.ts, `sealed`), in an empty folder Fleet made. The text holds
// other people's words, so nothing in it may act: not on Claude Code, which attaches a file named with an @, nor on the
// terminal. Neither the text nor the answer leaves the node but as this call's result, nor is either kept: Claude Code is
// told to keep no history (launch.ts), and a transcript one that does not know how to wrote is deleted.
import fs from 'node:fs';
import { transcriptPath } from '@fleet/claude';
import { planRefused } from '@fleet/protocol';
import type { ManagedSession } from '../session/index.ts';
import { sleep } from '../util.ts';

const READY_MS = 45_000;
const ANSWER_MS = 150_000;

/** The text with the one thing Claude Code acts on inside a prompt made inert: `@path` would attach that file. */
export const inert = (text: string): string => text.replaceAll('@', '＠');

export async function readerAnswer(s: ManagedSession, text: string): Promise<string> {
  // At the start of a prompt these are a command, a shell line and a memory: the caller's own instructions come first.
  if (/^\s*[/!#]/.test(text)) throw new Error('a text for the reader starts with its instructions');
  /** Why its account took it no further; null: that is not what kept it. */
  const stopped = () => (!s.info.limitHit ? null : planRefused(s.info.limitHit.message) ? 'Claude Code refuses the account, whose plan has ended or is unpaid' : 'the account is out of usage');
  await s.waitFor((i) => i.state === 'idle' || (i.state === 'gate' && i.gate !== 'trust') || i.state === 'limited' || i.state === 'exited' || !s.pty, READY_MS);
  if (!s.pty) throw new Error('the reader could not start (exited)');
  if (s.info.state !== 'idle') throw new Error(`the reader could not start (${s.info.state}${s.info.gate ? `: ${s.info.gate}` : ''})`);
  await sleep(300);
  if (!(await s.submit(inert(text))).accepted) throw new Error(stopped() ?? 'the reader did not take the text');
  // Taken, it is busy: idle again without an answer, its turn failed (a provider out of reach, a login that ended).
  await s.waitFor((i) => s.answer !== null || ['idle', 'limited', 'exited'].includes(i.state) || !s.pty, ANSWER_MS);
  if (s.answer === null) throw new Error(stopped() ?? `the reader gave no answer (${s.info.state})`);
  return s.answer;
}

/** Deletes what Claude Code kept of a reader's conversation (its own transcript: Fleet started it under this id). */
export function dropTranscript(s: ManagedSession, configDir: string): void {
  for (const f of new Set([transcriptPath(configDir, s.info.cwd, s.id), s.info.transcriptPath])) {
    if (!f?.includes(s.id)) continue;
    fs.rmSync(f, { force: true });
    fs.rmSync(f.replace(/\.jsonl$/, ''), { recursive: true, force: true });
  }
}
