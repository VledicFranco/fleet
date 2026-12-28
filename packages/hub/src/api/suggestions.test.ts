import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Actor, SessionInfo, Suggestion } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { HttpError } from '../errors.ts';
import { Db } from '../store/index.ts';
import { apiRouter } from './features.ts';
import type { Ctx } from './router.ts';

function setup(submit: () => Promise<{ accepted: boolean }>, refusal: string | null = null, at: Partial<SessionInfo> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-sugr-'));
  const db = new Db(dir);
  const seen: string[] = [];
  const audits: Array<Record<string, unknown>> = [], sent: unknown[] = [];
  const hub = {
    db, cfg: { supervisorGate: 'shadow' },
    sessions: new Map([['s1', { id: 's1', nodeId: 'n1', role: 'worker', grant: 'observe', state: 'idle', ...at } as SessionInfo]]),
    telling: new Map(), markHuman: () => {}, submitRefusal: () => refusal, suggestionChanged: (x: Suggestion) => { seen.push(x.status); },
    audit: (_a: Actor, action: string, _r: unknown, data: Record<string, unknown> = {}) => { audits.push({ action, ...data }); },
    rpc: async (_n: string, _m: string, params: unknown) => { seen.push(`rpc while ${db.suggestion(1)!.status}`); sent.push(params); return submit(); },
  } as unknown as Hub;
  const r = apiRouter(hub);
  const settle = (what: 'accept' | 'dismiss', id: number, body: object = {}) => r.match('POST', `/api/suggestions/${id}/${what}`)!.route.h({ actor: 'human', params: [String(id)], body, countOnce: () => () => undefined, url: new URL(`http://x/api/suggestions/${id}/${what}`), res: { on() {} } } as unknown as Ctx);
  return { db, seen, audits, sent, settle, accept: (id: number) => settle('accept', id), done: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('accepting: sending while the node types it, accepted after; a refused submit goes back to pending, a timeout counts as accepted and is audited unknown; a double click is refused', async () => {
  const ok = setup(async () => ({ accepted: true }));
  try {
    const s = ok.db.addSuggestion('s1', 'run the tests');
    await ok.accept(s.id);
    assert.deepEqual(ok.seen, ['sending', 'rpc while sending', 'accepted']);
    assert.deepEqual(ok.audits.map((a) => [a.action, a.suggestion, a.accepted ?? null]), [['suggestion.accept', s.id, null], ['suggestion.delivered', s.id, true]]);
    await assert.rejects(async () => ok.accept(s.id), (e: { status?: number }) => e.status === 404);
  } finally { ok.done(); }
  const refused = setup(async () => { throw new HttpError(404, 'no session s1', true); });
  try {
    const s = refused.db.addSuggestion('s1', 'x');
    await assert.rejects(async () => refused.accept(s.id), (e: { status?: number }) => e.status === 404);
    assert.equal(refused.db.suggestion(s.id)!.status, 'pending', 'surely not typed: the owner can try again');
    assert.deepEqual(refused.audits.map((a) => a.action), ['suggestion.accept', 'suggestion.undelivered']);
  } finally { refused.done(); }
  const slow = setup(async () => { throw new HttpError(504, 'node rpc session.submit timed out'); });
  try {
    const s = slow.db.addSuggestion('s1', 'x');
    await assert.rejects(async () => slow.accept(s.id), (e: { status?: number }) => e.status === 504);
    assert.equal(slow.db.suggestion(s.id)!.status, 'accepted', 'may have been typed: never typed twice');
    assert.deepEqual(slow.audits.map((a) => a.action), ['suggestion.accept', 'suggestion.unknown'], 'audited at the claim, then the unknown outcome');
  } finally { slow.done(); }
});

test('a suggestion its task withdrew while it was on its way stays withdrawn when the node then refuses it', async () => {
  let x!: ReturnType<typeof setup>;
  x = setup(async () => { x.db.withdrawSuggestion(1); throw new HttpError(404, 'no session s1', true); });
  try {
    const s = x.db.addSuggestion('s1', 'retry: the check failed');
    await assert.rejects(async () => x.accept(s.id));
    assert.equal(x.db.suggestion(s.id)!.status, 'dismissed');
    assert.deepEqual(x.audits.map((a) => a.action), ['suggestion.accept', 'suggestion.withdrawn'], 'not "waits again"');
  } finally { x.done(); }
  let y!: ReturnType<typeof setup>;
  y = setup(async () => { y.db.withdrawSuggestion(1); return { accepted: true }; });
  try {
    const s = y.db.addSuggestion('s1', 'retry');
    await y.accept(s.id);
    assert.equal(y.db.suggestion(s.id)!.status, 'dismissed');
    assert.deepEqual(y.audits.map((a) => [a.action, a.withdrawn ?? null]), [['suggestion.accept', null], ['suggestion.delivered', true]], 'typed though withdrawn: the trail says so');
  } finally { y.done(); }
});

test('a suggestion typed but not taken by Claude is audited as such; a timeout after its task withdrew it says so', async () => {
  const no = setup(async () => ({ accepted: false }));
  try {
    const s = no.db.addSuggestion('s1', 'x');
    await no.accept(s.id);
    assert.deepEqual(no.audits.at(-1), { action: 'suggestion.delivered', suggestion: s.id, accepted: false, withdrawn: false });
  } finally { no.done(); }
  let late!: ReturnType<typeof setup>;
  late = setup(async () => { late.db.withdrawSuggestion(1); throw new HttpError(504, 'node rpc session.submit timed out'); });
  try {
    const s = late.db.addSuggestion('s1', 'x');
    await assert.rejects(async () => late.accept(s.id));
    assert.deepEqual([late.audits.at(-1)!.action, late.audits.at(-1)!.withdrawn], ['suggestion.unknown', true]);
  } finally { late.done(); }
});

test('A-23 AC-1 and AC-2: a suggestion of the supervisor\'s that the owner accepts is still her words: at a trust question, a login, the text style or a start it is refused with nothing sent, and stays pending; at a prompt it goes as hers', async () => {
  for (const at of [{ state: 'gate', gate: 'trust' }, { state: 'gate', gate: 'login' }, { state: 'gate', gate: 'onboarding' }, { state: 'gate' }, { state: 'spawning' }, { state: 'awaiting-permission' }] as const) {
    const w = setup(async () => ({ accepted: true }), null, at);
    try {
      const s = w.db.addSuggestion('s1', 'run the tests');
      await assert.rejects(async () => w.accept(s.id), (e: unknown) => e instanceof HttpError && e.status === 409 && /^It /.test(e.message), JSON.stringify(at));
      assert.deepEqual([w.db.suggestion(s.id)!.status, w.seen, w.audits], ['pending', [], []], JSON.stringify(at));
    } finally { w.done(); }
  }
  const w = setup(async () => ({ accepted: true }));
  try {
    for (const text of ['!ls', '\u0000!ls', '\u0085!ls', '/w/logo.png\n!ls']) await assert.rejects(async () => w.accept(w.db.addSuggestion('s1', text).id), /It is no prompt/, JSON.stringify(text));
    await w.accept(w.db.addSuggestion('s1', 'run the tests').id);
    assert.deepEqual(w.sent, [{ sessionId: 's1', text: 'run the tests', by: 'supervisor' }]);
  } finally { w.done(); }
});

test('accepting while the session must not be typed into (Lysica restarting): 409 with the reason, and the suggestion stays pending', async () => {
  const w = setup(async () => ({ accepted: true }), 'Lysica is restarting to take her current charter; send it again in a moment');
  try {
    const s = w.db.addSuggestion('s1', 'run the tests');
    await assert.rejects(async () => w.accept(s.id), (e: unknown) => e instanceof HttpError && e.status === 409 && /restarting/.test(e.message));
    assert.equal(w.db.suggestion(s.id)!.status, 'pending');
    assert.deepEqual([w.seen, w.audits], [[], []], 'nothing sent, nothing audited');
  } finally { w.done(); }
});

test('a suggestion that the browser sends twice is accepted, or dismissed, once: the second is told as the first was, a warning and a refusal too', async () => {
  const reply = { accepted: false, reason: 'somebody typed behind it' };
  let refuse = false;
  const x = setup(async () => { if (refuse) throw new HttpError(400, 'words stand in its prompt box', true); return reply; });
  try {
    const [first, second, third] = ['run the tests', 'commit', 'push'].map((text) => x.db.addSuggestion('s1', text).id), twice = async (f: () => unknown) => [await f(), await f()];
    assert.deepEqual(await twice(() => x.settle('accept', first, { mark: 'm1' })), [{ ok: true, ...reply }, { ok: true, ...reply }]);
    assert.deepEqual(await twice(() => x.settle('dismiss', second, { mark: 'm2' })), [{ ok: true }, { ok: true }]);
    assert.deepEqual([x.sent.length, x.audits.map((a) => a.action)], [1, ['suggestion.accept', 'suggestion.delivered', 'suggestion.dismiss']]);
    refuse = true;
    const refused = { status: 400, message: 'words stand in its prompt box' };
    for (let i = 0; i < 2; i++) await assert.rejects(async () => x.settle('accept', third, { mark: 'm3' }), refused);
    assert.deepEqual([x.sent.length, x.db.suggestion(third)!.status], [2, 'pending'], 'it waits for the next tap');
  } finally { x.done(); }
});
