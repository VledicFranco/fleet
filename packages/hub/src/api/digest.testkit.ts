// Test support for Lysica's digest, for who sent her prompts and for what the gate counts of what the hub serves her, on a real
// hub (digest.test.ts, prompt-senders.test.ts, gate.test.ts): a computer
// with a worker and Lysica, what each of them and the owner does, and where the hub could keep words (its files, its memory).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inspect } from 'node:util';
import type { SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { owner, until, type world } from './world.testkit.ts';

export type World = Awaited<ReturnType<typeof world>>;

/** Every file in the hub's data folder, as text. */
export const onFile = (w: World) => fs.readdirSync(w.dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'latin1')).join('\n');
/** Whether these words are anywhere in the hub's memory. */
export const inMemory = (w: World, words: string) => inspect(w.hub, { depth: null, maxArrayLength: null, maxStringLength: null }).includes(words);
/** What a node passes on of a prompt Claude Code wrote (node/src/session/signals.ts): its first 2,000 characters, and of one of hers that long the whole of it. */
export const passedOn = (prompt: string) => ({ prompt: prompt.slice(0, 2000), ...(prompt.length >= 2000 ? { whole: prompt } : {}) });

/** A computer with a worker (`s-n1`) and Lysica (`l1`), and what each of them, and the owner, does. */
export async function fleet(w: World) {
  const linked = () => w.node('idle', { results: { 'workdirs.resolve': { cwd: '/steered' } } });
  let n = await linked();
  /** Her session as her computer reports it. */
  const her = async (state: SessionInfo['state'], more: Partial<SessionInfo> = {}) => {
    n.session(state, { id: 'l1', name: 'Lysica', role: 'supervisor', ...more });
    await until(`the hub to know Lysica is ${state}`, () => { const s = w.hub.sessions.get('l1'); return s?.state === state && Object.entries(more).every(([k, v]) => s[k as keyof SessionInfo] === v); });
  };
  await her('idle');
  let asked = 0;
  const hook = (event: string, data: Record<string, unknown>, sessionId = 'l1') => n.send({ t: 'event', event: { at: new Date().toISOString(), nodeId: 'n1', sessionId, kind: `hook.${event}`, data } });
  const { base, cookie } = await owner(w);
  /** A call to the hub as the owner or as Lysica, with `said`, headers such as the one her MCP server sends (MCP_HEADER). */
  const call = async (as: 'owner' | 'lysica', p: string, body?: Record<string, unknown>, said: Record<string, string> = {}) => {
    const headers: Record<string, string> = { ...(as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` }), ...said };
    const r = await fetch(`http://${base}/api${p}`, body ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) } : { headers });
    return { status: r.status, body: await r.json() as Record<string, never> & { text: string } };
  };
  /** A PUT of theirs, by its status. */
  const put = async (as: 'owner' | 'lysica', p: string, body: Record<string, unknown>): Promise<number> => {
    const by: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
    return (await fetch(`http://${base}/api${p}`, { method: 'PUT', headers: { ...by, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
  };
  const heard = (kind: string, count: number) => until(`${count} ${kind}`, () => w.db.sessionEvents('l1').filter((e) => e.kind === kind).length >= count);
  return {
    get n() { return n; },
    her, hook, call, put, heard,
    /** Her computer's link goes down: it holds her hooks until it is back. */
    unlinked: async () => { n.close(); await until('the hub to count her computer offline', () => w.hub.nodes.get('n1')?.online === false); },
    /** Her computer links again and reports her session. */
    relinked: async () => { n = await linked(); await her('idle'); },
    /** The owner's keys in her terminal. */
    types: async (...data: string[]) => { for (const d of data) assert.equal((await call('owner', '/sessions/l1/keys', { data: d })).status, 200); },
    /** Who the hub says sent the latest prompt she took, once it has heard of `count`. */
    sender: async (count: number) => { await heard('hook.UserPromptSubmit', count); return w.db.sessionEvents('l1').findLast((e) => e.kind === 'hook.UserPromptSubmit')!.data.sentBy; },
    /** The owner sends her this from the page, and she takes it. */
    says: async (text: string) => { assert.equal((await call('owner', '/sessions/l1/prompt', { text })).status, 200); hook('UserPromptSubmit', { prompt: text }); },
    /** The question her computer asks as a conversation starts; the events sent before it are heard before it. */
    start: async (source: string, sessionId = 'l1') => {
      hook('SessionStart', { source }, sessionId);
      const id = ++asked;
      n.send({ t: 'digest.ask', id, sessionId, source });
      await until('the hub\'s answer', () => n.told.some((m) => m.id === id));
      return n.told.find((m) => m.id === id)!.text;
    },
  };
}
