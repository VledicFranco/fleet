// The owner's messages with a mark, on a real hub and server with a stand-in node that keeps marks as a node does (or, of an older release,
// knows none): sent again, as their page does until it has an answer, none is typed twice, whatever the line, the hub or the node did, and
// what became of it is told as it was the first time. The node's own part: node session/marks.test.ts.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MARK_KEPT_MS, MARK_LATE_MS, MENU_OPEN, SHELL_MODE, TRUSTS } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { onFile } from './digest.testkit.ts';
import { Marks } from './marks.ts';
import { arrived, owner, soon, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
type Node = Awaited<ReturnType<World['node']>>;
type Told = { status: number; body: Record<string, unknown> };
const UNKNOWN = { status: 409, body: { error: 'nobody can tell whether it arrived: look at the session before you send it again', unknown: true, mark: 'm1' } };
const NEVER = { status: 409, body: { error: 'It never arrived, and that is too long ago to send it now by itself', mark: 'm1' } };
const IT = { words: 'build it', mark: 'm1' }, LATE = { ...IT, age: MARK_LATE_MS };
const OLDER = { 'session.marked': 'unknown method session.marked' };

/** Sends a prompt as the owner's page does, or `what` else it asks of the session. */
const asOwner = async (w: World) => {
  const { base, cookie } = await owner(w);
  return async (body: object, as: Record<string, string> = { cookie }, what = 'prompt'): Promise<Told> => {
    const r = await fetch(`http://${base}/api/sessions/s-n1/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', ...as }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
};
/** One clock for the page and the hub, which goes on only as the test says: how old a message is, and what came after it, is then no matter of how long this computer took to bring it. */
const held = (t: TestContext) => { t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); return () => t.mock.timers.tick(5); };
/** What reached the node: each message with its words, or `?` where it was only asked what became of one. */
const asked = (n: Node) => n.calls.filter((c) => /^session\.(submit|marked)$/.test(c.method)).map((c) => c.params.text ?? '?');
/** The stand-in node answers what it holds. */
const answers = (n: Node, says: { result: unknown } | { error: string }) => n.send({ t: 'rpc.result', id: n.held.at(-1)!.id, ok: 'result' in says, ...says });
const written = (w: World) => w.db.sessionEvents('s-n1').filter((e) => e.kind === 'audit.prompt').map((e) => ({ ...e.data, waitedMs: undefined }));
const ok = (body: object) => ({ status: 200, body: { ...body, mark: 'm1' } });

test('sent again while the first is on its way, and after: typed once, one answer, one record; the mark of another message is refused', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { hold: ['session.marked'] }), send = await asOwner(w);
    const first = send(IT);
    await arrived(n, 'session.marked');
    const again = send(IT);
    assert.equal(await soon(again, 200), 'still waiting', 'nobody knows yet');
    answers(n, { result: { accepted: false, queued: true } });
    const queued = ok({ accepted: false, queued: true });
    assert.deepEqual([await first, await again, await send(IT), await send(LATE)], [queued, queued, queued, queued]);
    assert.deepEqual([asked(n), n.calls[0]?.params.mark], [['build it'], 'm1']);
    assert.deepEqual(written(w), [{ text: 'build it', accepted: false, queued: true, waitedMs: undefined }]);
    assert.equal((await send({ ...IT, words: 'delete it' })).status, 409);
    w.db.state('prompts.marks', (v) => v as object).set('m9', { session: 'another', at: Date.now() });
    assert.equal((await send({ ...IT, mark: 'm9' })).status, 409);
    assert.equal(asked(n).length, 1);
    assert.equal(onFile(w).includes('"words":"build it"'), false);
  } finally { await w.done(); }
});

test('a message with a mark gets the whole of what one without gets, whatever its computer says of a prompt, and its mark gets that again, also from the hub that takes over', async () => {
  const old = await world();
  let next: World | undefined;
  try {
    const refuse: Record<string, string> = {}, results: Record<string, unknown> = {}, n = await old.node('idle', { refuse, results }), send = await asOwner(old), told: Told[] = [];
    const says = [{ accepted: true }, { accepted: false }, { accepted: false, queued: true }, { accepted: false, cut: true }, { accepted: false, reason: 'somebody typed into its prompt box before anything said that it was taken: that box is empty now, and nothing says that Claude has it' }];
    const no = [MENU_OPEN, TRUSTS, SHELL_MODE, 'a handoff of this session is already under way', 'another prompt of Fleet\'s is already under way into it, and one typed now would go in with it as one', 'session is not running'];
    for (const [i, became] of [...says, ...no.map((refused) => ({ refused }))].entries()) {
      results['session.marked'] = became;
      if ('refused' in became) refuse['session.submit'] = became.refused; else results['session.submit'] = became;
      const plain = await send({ text: 'build it' }), marked = await send({ ...IT, mark: `w${i}` });
      delete plain.body.refusedEvent;
      const { refusedEvent: _, ...body } = marked.body;
      assert.deepEqual({ status: marked.status, body }, { status: plain.status, body: { ...plain.body, mark: `w${i}` } });
      const [first, second] = written(old).slice(-2);
      assert.deepEqual(first, second, 'and its record says as much');
      told.push(marked);
    }
    const typed = asked(n).length;
    results['session.marked'] = { accepted: true };
    assert.deepEqual(await Promise.all(told.map((_, i) => send({ ...IT, mark: `w${i}` }))), told);
    assert.equal(asked(n).length, typed);
    await old.done(true);
    next = await world(old.dir);
    const after = await asOwner(next), back = await next.node('idle');
    assert.deepEqual([await Promise.all(told.map((_, i) => after({ ...IT, mark: `w${i}` }))), asked(back)], [told, []]);
  } finally { if (next) await next.done(); else await old.done(); }
});

test('a note of Fleet\'s that came in between goes before a message with a mark, as before any: that is refused with nothing typed; what became of one is asked all the same', async () => {
  const w = await world();
  try {
    const results: Record<string, unknown> = {}, n = await w.node('idle', { results }), send = await asOwner(w), { telling } = w.hub, get = telling.get.bind(telling);
    telling.get = (id) => { const was = get(id); telling.set(id, Promise.resolve()); return was; }; // it began as the hub had looked
    const { refusedEvent, ...body } = (await send(IT)).body;
    assert.deepEqual([body, typeof refusedEvent, asked(n)], [{ error: 'a note of Fleet\'s is on its way into this session: send it again in a moment', mark: 'm1' }, 'number', []]);
    w.db.state('prompts.marks', (v) => v as object).set('m2', { session: 's-n1', at: Date.now() - 1000 });
    results['session.marked'] = { accepted: true };
    assert.deepEqual([await send({ ...IT, mark: 'm2' }), asked(n)], [{ status: 200, body: { accepted: true, mark: 'm2' } }, ['?']]);
  } finally { await w.done(); }
});

test('with a message that has a mark the owner is at work in that session, as with any prompt of theirs: one of Lysica\'s, who may drive it, is refused meanwhile', async () => {
  const w = await world();
  try {
    const n = await w.node('idle'), send = await asOwner(w), her = { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
    n.session('idle', { grant: 'drive' });
    await n.heard();
    assert.equal((await send({ text: 'and this' }, her)).status, 200);
    await send(IT);
    const { status, body } = await send({ text: 'and this' }, her);
    assert.deepEqual([status, body.error, asked(n)], [409, 'human is typing in this session', ['and this', 'build it']]);
  } finally { await w.done(); }
});

test('refused, by its computer or by the hub, it stays refused in the same words, though it would go in by now, and the answer names its one record', async () => {
  const w = await world();
  try {
    const refuse: Record<string, string> = {}, results: Record<string, unknown> = { 'session.marked': { refused: 'It asks for a permission: answer that first' } };
    const n = await w.node('idle', { refuse, results }), send = await asOwner(w);
    const first = await send(IT);
    results['session.marked'] = { accepted: true };
    const record = w.db.sessionEvents('s-n1').find((e) => e.kind === 'audit.prompt')!.id;
    assert.deepEqual(first, { status: 409, body: { error: 'It asks for a permission: answer that first', refusedEvent: record, mark: 'm1' } });
    assert.deepEqual([await send(IT), asked(n), written(w).length], [first, ['build it'], 1]);
    n.session('awaiting-permission');
    await n.heard();
    const hubs = await send({ words: 'and test it', mark: 'm2' });
    n.session('idle');
    await n.heard();
    assert.deepEqual([hubs, await send({ words: 'and test it', mark: 'm2' })], [{ status: 409, body: { error: 'It asks for a permission: answer that first', mark: 'm2' } }, hubs]);
    assert.deepEqual(asked(n), ['build it']);
    assert.equal((await send({ words: 'and test it', mark: 'm3' })).status, 200, 'the same words as a message of their own');
  } finally { await w.done(); }
});

test('the hub dies between the typing and its answer: the one after it asks the computer, before it looks at what the session asks by then, and writes down what the first did not', async () => {
  for (const [became, told, record] of [
    [{ accepted: true }, ok({ accepted: true }), { text: 'build it', accepted: true }],
    [{ accepted: false, cut: true }, ok({ accepted: false, cut: true }), { text: 'build it', accepted: false, cut: true }],
    [{ refused: 'It asks for a permission: answer that first' }, null, { text: 'build it', refused: 'It asks for a permission: answer that first' }],
    [{ unknown: true }, UNKNOWN, null],
  ] as const) {
    const old = await world();
    let next: World | undefined; // removes the data dir the two share
    try {
      const n = await old.node('idle', { hold: ['session.marked'] }), send = await asOwner(old);
      const first = send(IT);
      await arrived(n, 'session.marked');
      n.close();
      assert.equal((await first).body.mark, undefined, 'no answer that stands');
      await old.done(true);
      next = await world(old.dir);
      // What the message set off: its session asks something by now.
      const back = await next.node('awaiting-permission', { results: { 'session.marked': became } }), after = await asOwner(next);
      const got = await after(IT);
      if (told) assert.deepEqual(got, told); else assert.deepEqual([got.status, got.body.error, typeof got.body.refusedEvent], [409, record!.refused, 'number']);
      assert.deepEqual([await after(IT), asked(back)], [got, ['?']], 'asked once, never typed again');
      assert.deepEqual(written(next), record ? [{ ...record, waitedMs: undefined }] : []);
    } finally { if (next) await next.done(); else await old.done(); }
  }
});

test('a message that its computer never got goes in as it is sent again, by the rules of that moment', async () => {
  const w = await world();
  try {
    const gone = await w.node('idle', { hold: ['session.marked'] }), send = await asOwner(w);
    const first = send(IT);
    await arrived(gone, 'session.marked');
    gone.close();
    assert.deepEqual(await first, { status: 503, body: { error: 'node disconnected' } });
    await gone.left();
    const away = await send(IT);
    assert.deepEqual([away.status, away.body.mark], [504, undefined], 'its computer is away: to be sent again');
    const n = await w.node('idle', { hold: ['session.marked'] });
    for (const [mark, state] of [['m1', 'idle'], ['m2', 'awaiting-permission']] as const) {
      w.db.state('prompts.marks', (v) => v as object).set(mark, { session: 's-n1', at: Date.now() });
      n.session(state);
      await n.heard();
      const going = send({ ...IT, mark }), before = n.held.length;
      await until('the question', () => n.held.length > before);
      answers(n, { result: null }); // it is asked first, and has none
      if (state !== 'idle') { assert.deepEqual(await going, { status: 409, body: { error: 'It asks for a permission: answer that first', mark } }); continue; }
      await until('the words', () => n.held.length > before + 1);
      answers(n, { result: { accepted: true } });
      assert.deepEqual(await going, ok({ accepted: true }));
    }
    assert.deepEqual([asked(n), written(w).length], [['?', 'build it', '?'], 1]);
  } finally { await w.done(); }
});

test('sent too long ago it does not go in any more, whatever comes after: that it never arrived is told, and what became of it, and where neither is known that nobody can tell', async () => {
  const w = await world();
  try {
    const n = await w.node('idle'), send = await asOwner(w);
    assert.deepEqual([await send(LATE), await send(IT), asked(n)], [NEVER, NEVER, []]);
    // One this hub knows only the beginning of: its computer has it, never had it, or is away.
    const lost = (mark: string) => w.db.state('prompts.marks', (v) => v as object).set(mark, { session: 's-n1', at: Date.now() - 700_000 });
    const late = async (mark: string) => { lost(mark); return (await send({ ...LATE, mark })).body; };
    assert.deepEqual(await late('m2'), { accepted: true, mark: 'm2' });
    n.close();
    await n.left();
    assert.deepEqual(await late('m3'), { ...UNKNOWN.body, mark: 'm3' }, 'away');
    const none = await w.node('idle', { hold: ['session.marked'] }), told = late('m4');
    await arrived(none, 'session.marked');
    answers(none, { result: null });
    assert.deepEqual([await told, asked(none)], [{ ...NEVER.body, mark: 'm4' }, ['?']]);
  } finally { await w.done(); }
});

test('a Stop, or keys typed into its terminal, after a message was first sent: sent again it is refused with nothing typed, whether this hub had heard of it or not, and by a computer of an older release too', async (t) => {
  const pass = held(t), STOP = /^A Stop came after this was sent/, KEYS = /^Keys came into its terminal after this was sent/;
  for (const [what, body, why] of [['interrupt', {}, STOP], ['keys', { data: 'rm -rf bu' }, KEYS]] as const) {
    const w = await world();
    try {
      const gone = await w.node('idle', { hold: ['session.marked'] }), send = await asOwner(w), first = send(IT), at = Date.now();
      await arrived(gone, 'session.marked');
      gone.close();
      assert.equal((await first).status, 503);
      await gone.left();
      pass();
      const back = await w.node('idle', { results: { 'session.marked': null } });
      assert.equal((await send(body, undefined, what)).status, 200);
      pass();
      const refused = await send({ ...IT, age: Date.now() - at });
      assert.deepEqual([refused.status, refused.body.mark, asked(back)], [409, 'm1', ['?']]);
      assert.match(String(refused.body.error), why);
      assert.deepEqual([await send(IT), written(w)], [refused, [{ text: 'build it', refused: refused.body.error, waitedMs: undefined }]]);
      // One that never reached this hub, and one sent after it.
      assert.match(String((await send({ ...IT, mark: 'm2', age: Date.now() - at })).body.error), why);
      back.close();
      await back.left();
      const older = await w.node('idle', { refuse: OLDER });
      assert.match(String((await send({ ...IT, mark: 'm3', age: Date.now() - at })).body.error), why);
      assert.deepEqual([asked(older), (await send({ ...IT, mark: 'm4' })).status, asked(older)], [['?'], 200, ['?', 'build it', 'build it']]);
    } finally { await w.done(); }
  }
});

test('a hub that lost its record of a message, with a backup restored over it, asks the computer before it refuses the message itself, for a Stop, for keys or for what its session asks: what was typed is never said not to have been', async (t) => {
  const pass = held(t);
  for (const [what, body, no] of [['interrupt', {}, /^A Stop came after/], ['keys', { data: 'rm -rf bu' }, /^Keys came into its terminal/], [null, {}, /^It asks for a permission/]] as const) {
    const w = await world();
    try {
      const results: Record<string, unknown> = {}, n = await w.node('idle', { results }), send = await asOwner(w), kept = w.db.state('prompts.marks', (v) => v as object);
      const state = async (is: 'idle' | 'awaiting-permission') => { n.session(is); await n.heard(); };
      for (const [mark, became, told, records] of [
        ['m1', { accepted: true }, { status: 200, body: { accepted: true, mark: 'm1' } }, 2],
        ['m2', { refused: 'It is in shell mode' }, { status: 409, body: { error: 'It is in shell mode', mark: 'm2' } }, 2],
        ['m3', { unknown: true }, { status: 409, body: { ...UNKNOWN.body, mark: 'm3' } }, 1],
        ['m4', null, null, what ? 2 : 1],
      ] as const) {
        await state('idle');
        const words = `build ${mark}`, at = Date.now();
        results['session.marked'] = { accepted: true };
        assert.equal((await send({ words, mark })).status, 200);
        kept.delete(mark);
        pass();
        if (what) assert.equal((await send(body, undefined, what)).status, 200); else await state('awaiting-permission');
        pass();
        results['session.marked'] = became;
        const before = asked(n).length, got = await send({ words, mark, age: Date.now() - at });
        delete got.body.refusedEvent;
        if (told) assert.deepEqual(got, told, `${what} ${mark}`); else { assert.deepEqual([got.status, got.body.unknown], [409, undefined]); assert.match(String(got.body.error), no); }
        assert.deepEqual([asked(n).slice(before), written(w).filter((e) => (e as { text?: string }).text === words).length], [['?'], records], `${what} ${mark}: asked once, not typed again`);
      }
      // The hub that was started with the backup asks no computer that is still on its way back to it.
      n.close();
      await n.left();
      assert.deepEqual(await send({ words: 'build it', mark: 'm5', age: 5000 }), { status: 504, body: { error: 'not sent yet: Fleet has just started, and its computer is not back' } });
      const back = await w.node('awaiting-permission', { results: { 'session.marked': { accepted: true } } });
      assert.deepEqual([(await send({ words: 'build it', mark: 'm5', age: 5000 })).status, asked(back)], [200, ['?']]);
    } finally { await w.done(); }
  }
});

test('a session that was stopped for good after a message was sent, and started again, is not told it; its computer hears how long ago one was sent, for the keys it knows of', async (t) => {
  const pass = held(t), w = await world();
  try {
    const results: Record<string, unknown> = {}, n = await w.node('idle', { results }), send = await asOwner(w), at = Date.now();
    await send({ ...IT, age: 5000 });
    assert.equal(n.calls.at(-1)!.params.age, 5000);
    w.db.state('prompts.marks', (v) => v as object).set('m2', { session: 's-n1', at: Date.now() - 60_000 });
    await send({ ...IT, mark: 'm2', age: 10 });
    assert.equal(n.calls.at(-1)!.params.age, 60_000, 'this hub had it before the page says');
    pass();
    results['session.marked'] = null; // it never had the next
    const { base, cookie } = await owner(w);
    assert.equal((await fetch(`http://${base}/api/sessions/s-n1`, { method: 'DELETE', headers: { cookie } })).status, 200);
    assert.match(String((await send({ ...IT, mark: 'm3', age: Date.now() - at })).body.error), /^A Stop came/);
  } finally { await w.done(); }
});

test('a hub that has just started waits for the computer that is dialling it again: until then a message is not refused as sent to one that is away; later it is', async () => {
  const w = await world();
  try {
    const gone = await w.node('idle'), send = await asOwner(w);
    gone.close();
    await gone.left();
    assert.deepEqual(await send(IT), { status: 504, body: { error: 'not sent yet: Fleet has just started, and its computer is not back' } });
    const type = async (give: Parameters<Parameters<Marks['once']>[2]>[0]) => ({ status: 200, body: await give(w.hub.sessions.get('s-n1')!) });
    await assert.rejects(new Marks(w.hub, Date.now() - 60_000).once('m2', { session: 's-n1', text: 'build it', age: 0 }, type, () => () => {}), /node n1 is offline/);
    assert.deepEqual(written(w), []);
    const n = await w.node('idle');
    assert.deepEqual([await send(IT), asked(n)], [ok({ accepted: true }), ['build it']]);
  } finally { await w.done(); }
});

test('a message to Lysica that was not typed is no longer waited for: the same words from elsewhere are not the owner\'s', async () => {
  for (const [why, result, state, age] of [['refused by her computer', { refused: 'It asks for a permission: answer that first' }, 'idle', 0], ['refused by the hub', null, 'awaiting-permission', 0], ['too late', null, 'idle', MARK_LATE_MS]] as const) {
    const w = await world();
    try {
      const gone = await w.node('idle', { hold: ['session.marked'] }), send = await asOwner(w), hers = { role: 'supervisor' } as const;
      gone.session('idle', hers);
      await gone.heard();
      const first = send(IT);
      await arrived(gone, 'session.marked');
      gone.close();
      assert.equal((await first).status, 503);
      await gone.left();
      const back = await w.node('idle', { results: { 'session.marked': result } });
      back.session(state, hers);
      await back.heard();
      assert.equal((await send({ ...IT, age })).status, 409, why);
      back.send({ t: 'event', event: { at: new Date().toISOString(), sessionId: 's-n1', kind: 'hook.UserPromptSubmit', data: { prompt: 'build it' } } });
      await back.heard();
      assert.equal(w.db.sessionEvents('s-n1').find((e) => e.kind === 'hook.UserPromptSubmit')!.data.sentBy, null, why);
    } finally { await w.done(); }
  }
});

test('a computer of an older release, which knows no marks, is given a message once: its answer stands, and what it did not tell nobody can', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { refuse: OLDER, results: { 'session.submit': { accepted: true } } }), send = await asOwner(w);
    assert.deepEqual([await send(IT), await send(IT)], [ok({ accepted: true }), ok({ accepted: true })]);
    assert.deepEqual(n.calls.map((c) => [c.method, c.params.mark]), [['session.marked', 'm1'], ['session.submit', undefined]]);
    n.close();
    await n.left();
    const held = await w.node('idle', { refuse: OLDER, hold: ['session.submit'] });
    const lost = send({ ...IT, mark: 'm2' }), kept = w.db.state('prompts.marks', (v) => v as { old?: boolean });
    await arrived(held, 'session.submit');
    assert.equal(kept.get('m2')?.old, true, 'written down before it goes: that computer may be a newer one, and know nothing of it, when this hub is another');
    held.close();
    const unknown = { status: 409, body: { ...UNKNOWN.body, mark: 'm2' } };
    assert.deepEqual([await lost, await send({ ...IT, mark: 'm2' })], [unknown, unknown]);
    await held.left();
    const back = await w.node('idle', { refuse: OLDER });
    assert.deepEqual([await send({ ...IT, mark: 'm2' }), asked(back)], [unknown, []], 'it is not even asked');
    assert.equal(written(w).length, 1);
  } finally { await w.done(); }
});

test('an older computer, and the hub that waited for it is gone: not known for as long as that one may still hear of it, then nobody can tell; a message no longer in a session of this hub\'s neither', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { refuse: OLDER }), send = await asOwner(w), kept = w.db.state('prompts.marks', (v) => v as object);
    kept.set('m1', { session: 's-n1', at: Date.now() - 30_000, old: true });
    assert.deepEqual([(await send(IT)).status, asked(n)], [504, []]);
    kept.set('m1', { session: 's-n1', at: Date.now() - 36_000, old: true });
    assert.deepEqual([await send(IT), asked(n)], [UNKNOWN, []]);
    // Given to one that knew marks, before its computer went back to a release that does not.
    kept.set('m2', { session: 's-n1', at: Date.now() - 36_000 });
    assert.deepEqual([(await send({ ...IT, mark: 'm2' })).body.unknown, asked(n)], [true, ['?']]);
    n.removed();
    await n.heard();
    kept.set('m3', { session: 's-n1', at: Date.now() - 36_000 });
    assert.equal((await send({ ...IT, mark: 'm3' })).body.unknown, true);
    assert.deepEqual(await send({ ...IT, mark: 'm4' }), { status: 404, body: { error: 'no such session', mark: 'm4' } });
    assert.equal(asked(n).length, 1);
  } finally { await w.done(); }
});

test('across a release: the hub that takes over types nothing again, and tells what the one before it was told', async () => {
  const old = await world();
  let next: World | undefined;
  try {
    next = await world(old.dir);
    const n = await old.node('idle', { hold: ['session.marked'] }), before = await asOwner(old), after = await asOwner(next);
    const first = before(IT);
    await arrived(n, 'session.marked');
    old.hub.standby();
    next.hub.activate();
    assert.equal((await after({ ...IT, words: 'delete it' })).status, 409);
    answers(n, { result: { accepted: true } });
    assert.deepEqual([await first, await after(IT)], [ok({ accepted: true }), ok({ accepted: true })]);
    assert.deepEqual([asked(n), written(next).length], [['build it'], 1]);
  } finally { await next?.done(true); await old.done(); }
});

test('across a release, sent again while the hub before still waits for the computer: what that one hears and writes down is told, and written once', async () => {
  for (const became of [{ accepted: true }, { refused: 'It asks for a permission: answer that first' }]) {
    const old = await world();
    let next: World | undefined;
    try {
      next = await world(old.dir);
      const n = await old.node('idle', { hold: ['session.marked'] }), before = await asOwner(old), after = await asOwner(next);
      const first = before(IT);
      await arrived(n, 'session.marked');
      old.hub.standby();
      next.hub.activate();
      const back = await next.node('idle', { hold: ['session.marked'] }), again = after(IT);
      await arrived(back, 'session.marked');
      answers(n, { result: became });
      const told = await first;
      answers(back, { result: became });
      assert.deepEqual([await again, written(next).length], [told, 1]);
    } finally { await next?.done(true); await old.done(); }
  }
});

test('what the hub cannot write down: a message whose mark it cannot keep goes nowhere, and an answer it cannot keep is given, and asked for again of its computer', async () => {
  const w = await world();
  const file = new DatabaseSync(path.join(w.dir, 'fleet.db'));
  try {
    const n = await w.node('idle'), send = await asOwner(w);
    file.exec("CREATE TRIGGER full BEFORE UPDATE ON feature_state BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    assert.deepEqual([await send(IT), await send(IT), asked(n)], [ok({ accepted: true }), ok({ accepted: true }), ['build it', '?']]);
    file.exec("DROP TRIGGER full; CREATE TRIGGER full BEFORE INSERT ON feature_state BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    assert.deepEqual([await send({ ...IT, mark: 'm2' }), asked(n).length], [{ status: 507, body: { error: 'not sent: Fleet could not write down that it was going to (database or disk is full)' } }, 2]);
  } finally { file.close(); await w.done(); }
});

test('only the owner gives a mark; it is a short text; and what has one is no `text`, so that a hub from before marks refuses it', async () => {
  const w = await world();
  try {
    const n = await w.node('idle'), send = await asOwner(w);
    const her = { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
    assert.deepEqual(await send(IT, her), { status: 403, body: { error: 'only the owner gives a message its mark' } });
    for (const mark of ['', 'x'.repeat(65), 7, null]) assert.deepEqual(await send({ ...IT, mark }), { status: 400, body: { error: 'mark is a text of 1 to 64 characters' } });
    assert.deepEqual(await send({ text: 'build it', mark: 'm1' }), { status: 400, body: { error: 'words is required' } });
    for (const age of [-1, '5']) assert.deepEqual(await send({ ...IT, age }), { status: 400, body: { error: 'age is how long ago it was first sent, in ms' } });
    assert.deepEqual([await send({ words: 'build it' }), asked(n)], [{ status: 400, body: { error: 'text is required' } }, []], 'as that one says it');
  } finally { await w.done(); }
});

test('what is sent to a login or at a setup screen is written nowhere, nor a hash of it, also when only its computer knows what became of it (P-3)', async () => {
  const w = await world();
  try {
    const code = 'SECRETloginCODE123#state456', n = await w.node('gate', { hold: ['session.marked'] }), send = await asOwner(w);
    n.session('gate', { gate: 'login' });
    await n.heard();
    const first = send({ words: code, mark: 'm1' });
    await arrived(n, 'session.marked');
    n.close();
    await first;
    await n.left();
    const back = await w.node('idle', { results: { 'session.marked': { accepted: false } } });
    assert.deepEqual(await send({ words: code, mark: 'm1' }), ok({ accepted: false }));
    assert.deepEqual(written(w), [{ gate: 'login', reason: 'at a setup screen: its words are not kept', accepted: false, waitedMs: undefined }]);
    assert.deepEqual(asked(back), ['?']);
    assert.equal(onFile(w).includes(code), false);
    assert.equal(w.db.state('prompts.marks', (v) => v as { words?: string }).get('m1')?.words, undefined);
  } finally { await w.done(); }
});

test('marks are kept for a week', async () => {
  const w = await world();
  try {
    await w.node('idle');
    const send = await asOwner(w), kept = w.db.state('prompts.marks', (v) => v as { at: number });
    for (const [mark, age] of [['old', MARK_KEPT_MS + 1000], ['young', MARK_KEPT_MS - 60_000]] as const) kept.set(mark, { ...{ session: 's-n1' }, at: Date.now() - age });
    await send(IT);
    assert.deepEqual([...kept.all().keys()].sort(), ['m1', 'young']);
  } finally { await w.done(); }
});
