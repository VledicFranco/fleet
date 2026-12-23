// A start nobody answered, and one whose answer comes late or never: the page knows its session by the id it gave the start, by
// nothing else, and the words are kept until it is there.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { brought, hubSocket, put, wait } from '../page.testkit.ts';
import { accounts, answer, dismissAll, newForm, nodes, NOTHING, open, reads, start, starts, stored, told, type, undo, went, WORDS } from './form.testkit.ts';
import { NewSessionDialog } from './index.ts';

beforeEach(newForm);

/** A hub whose socket is there, for what the page hears of its sessions. */
const listening = async (body: (socket: ReturnType<typeof hubSocket>) => Promise<void>) => {
  const socket = hubSocket();
  await wait(10);
  wsManager.start();
  try { await body(socket); } finally { wsManager.stop(); }
};
/** A session named «w» on the owner's computer; `spawnId`: the id its start had. */
const at = (id: string, over: object = {}) => ({ id, nodeId: 'n1', name: 'w', cwd: '/w', state: 'busy', ...over });
/** A start of these words from a form of its own, which is left; `id`: what the page gave it. */
const left = async (words: string, name = '') => {
  const p = await open({ sessions: wsManager.getState().sessions });
  await type(p, 'ns-name', name);
  await type(p, 'ns-prompt', words);
  await start(p);
  await p.close(); // Back
  return { ends: answer, id: String(starts().at(-1)!.spawnId) };
};
/** What the form says of it. */
const NOBODY_KNOWS = (name: string, other = false) => `No answer came back about ${name}: if it started, it is on the map. Look there before you start it again.${other ? ` The ${name} there now is another one.` : ''}`;
const NO_ANSWER = (name: string, other = false) => ['err', `No answer about ${name}`, `If it started, it is on the map.${other ? ` The ${name} there now is another one.` : ''} What you wrote is kept for your next New session.`];

test('with no answer the session is known by the id its start had: there, it started, wherever the owner is by then', () => listening(async (socket) => {
  await socket.opens({ sessions: [at('old')] });
  for (const away of [false, true]) {
    const p = await open();
    await type(p, 'ns-prompt', WORDS);
    await start(p);
    if (away) await p.close();
    const spawnId = starts().at(-1)!.spawnId;
    // Without the hub as it fails, and with others there of its name, begun since: by the commander, in another page.
    await socket.gone();
    await answer(NOTHING());
    await wait(1500);
    await socket.opens({ sessions: [at('old'), at('hers', { spawnId: 'hers' }), at('older-hub')] });
    await wait(1000);
    assert.deepEqual([went, told()], [[], []], 'not one that has its name');
    await socket.says({ t: 'session', session: at(`new${away}`, { spawnId }) });
    await wait(10);
    assert.deepEqual([went, told(), stored()], away ? [[], [['ok', 'w started', undefined]], ''] : [['#/session/newfalse'], [], '']);
    went.length = 0;
    if (!away) await p.close();
  }
  dismissAll();
  // The page hears of it while the request still hangs, and it was without the hub as it asked.
  await socket.gone();
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await wait(1500);
  await socket.opens({ sessions: [at('hangs', { spawnId: starts().at(-1)!.spawnId })] });
  assert.deepEqual([went, p.text('ns-waits')], [['#/session/hangs'], null]);
  await answer(NOTHING());
  await wait(11_000);
  assert.deepEqual([went.length, told(), stored()], [1, [], '']);
  await p.close();
}));

test('each start has an id of its own, also in a page on plain http, where a browser makes no UUID', async () => {
  const whole = crypto;
  put('crypto', { getRandomValues: (a: Uint8Array) => whole.getRandomValues(a) });
  try {
    const ids: string[] = [];
    for (const words of ['The same.', 'The same.']) {
      const { ends, id } = await left(words);
      ids.push(id);
      await ends({ id: 's1', name: 'w' });
    }
    assert.ok(ids.every((id) => /^[0-9a-f]{32}$/.test(id)) && ids[0] !== ids[1], ids.join());
  } finally { put('crypto', whole); }
});

test('two starts of one name are never taken for each other, whichever is answered, seen or lost first', () => listening(async (socket) => {
  await socket.opens({ sessions: [] });
  const map = (sessions: object[]) => socket.says({ t: 'fleet', nodes: [], accounts: [], events: [], suggestions: [], sessions });
  for (const name of ['', 'shop']) {
    const called = name || 'w';
    // A was answered and is not on the page's map yet, for its socket is dead without a word; B never reached the hub.
    const a = await left('JOB A: delete the old price tables', name);
    await a.ends({ id: 'a', name: called });
    const b = await left('JOB B: fix the typo', name);
    await wait(20_000);
    await b.ends(NOTHING());
    await map([at('a', { name: called, spawnId: a.id })]);
    await wait(11_000);
    assert.deepEqual(told(), [NO_ANSWER(called, true)], 'its name says nothing');
    let next = await open();
    assert.equal(reads(next), 'JOB B: fix the typo');
    await type(next, 'ns-prompt', '');
    await next.close();
    dismissAll();
    // Both lost: each is found, and neither is the other.
    await map([]);
    const c = await left('JOB C', name), d = await left('JOB D', name);
    await c.ends(NOTHING());
    await d.ends(NOTHING());
    await socket.says({ t: 'session', session: at('d', { name: called, spawnId: d.id }) });
    await wait(11_000);
    assert.deepEqual(told(), [['ok', `${called} started`, undefined], NO_ANSWER(called, true)]);
    next = await open();
    assert.equal(reads(next), 'JOB C');
    await type(next, 'ns-prompt', '');
    await next.close();
    dismissAll();
    await map([]);
  }
}));

test('one that comes long after nobody answered is told, and its words are kept no more, but for what the owner made of them', () => listening(async (socket) => {
  await socket.opens({ sessions: [] });
  const { ends, id } = await left(WORDS);
  await ends(NOTHING());
  await wait(11_000);
  assert.deepEqual(told(), [NO_ANSWER('w')]);
  dismissAll();
  await wait(240_000); // a copy of a large repository
  await socket.says({ t: 'session', session: at('late', { spawnId: id }) });
  assert.deepEqual([told(), stored()], [[['ok', 'w started', undefined]], '']);
  dismissAll();
  // In the form it was asked for in, as it was sent or mended since.
  for (const mended of ['', `${WORDS} Today.`]) {
    const p = await open();
    await type(p, 'ns-prompt', WORDS);
    await start(p);
    const spawnId = starts().at(-1)!.spawnId;
    await answer(NOTHING());
    await wait(11_000);
    assert.match(p.text('form-error')!, /No answer came back about w/);
    if (mended) await type(p, 'ns-prompt', mended);
    await socket.says({ t: 'session', session: at(`late${mended}`, { spawnId }) });
    assert.deepEqual([told().map((t) => t[1]), p.text('form-error'), p.text('ns-kept'), reads(p), went], [['w started'], null, null, mended, []]);
    await type(p, 'ns-prompt', '');
    await p.close();
    dismissAll();
  }
  // Asked for twice in one form, under one name: the first one's session says nothing of the second.
  const p = await open();
  await type(p, 'ns-name', 'w');
  const ids: unknown[] = [];
  for (let i = 0; i < 2; i++) {
    await start(p);
    ids.push(starts().at(-1)!.spawnId);
    await answer(NOTHING());
    await wait(11_000);
  }
  for (const [spawnId, says] of [[ids[0], true], [ids[1], false]] as const) {
    await socket.says({ t: 'session', session: at(`${spawnId}`, { spawnId }) });
    await p.show(createElement(NewSessionDialog, { nodes: nodes(), accounts, sessions: wsManager.getState().sessions }));
    assert.deepEqual([told().map((t) => t[1]), p.text('form-error')?.startsWith('No answer came back about w') ?? false], [['w started'], says]);
    dismissAll();
  }
  await p.close();
  // In a page loaded again: the form opens without them or, where it was open before, says that it has started.
  const doubt = { words: WORDS, name: 'w', id: 'again' };
  for (const before of [true, false]) {
    localStorage.setItem('fleet.draft.new-session.unsent', JSON.stringify([{ words: WORDS, doubts: [doubt] }]));
    let p = before ? await open() : null;
    if (p) assert.match(p.text('ns-kept')!, /No answer came back about w/);
    await socket.says({ t: 'session', session: at('again', { spawnId: 'again' }) });
    p = p ?? await open();
    await p.show(createElement(NewSessionDialog, { nodes: nodes(), accounts, sessions: wsManager.getState().sessions }));
    assert.equal(p.text('ns-kept')?.replace('Start over', '') ?? null, before ? 'w started after all, with these words.' : null);
    await p.close();
    p = await open();
    assert.deepEqual([reads(p), stored()], ['', '']);
    await p.close();
    await socket.says({ t: 'fleet', nodes: [], accounts: [], events: [], suggestions: [], sessions: [] });
  }
  // Mended there before it comes, they are not what it has.
  localStorage.setItem('fleet.draft.new-session.unsent', JSON.stringify([{ words: WORDS, doubts: [doubt] }]));
  let mending = await open();
  await type(mending, 'ns-prompt', `${WORDS} Today.`);
  await mending.close();
  mending = await open();
  assert.match(mending.text('ns-kept')!, /No answer came back about w/);
  await socket.says({ t: 'session', session: at('again', { spawnId: 'again' }) });
  await mending.show(createElement(NewSessionDialog, { nodes: nodes(), accounts, sessions: wsManager.getState().sessions }));
  assert.deepEqual([reads(mending), mending.text('ns-kept')], [`${WORDS} Today.`, 'What you wrote last time is still here.Start over']);
  await mending.close();
}));

test('Start pressed again after no answer, and refused: the words stay in doubt about the first start, and go once its session comes', () => listening(async (socket) => {
  await socket.opens({ sessions: [] });
  const says = /^No answer came back about w: if it started, it is on the map/;
  const REFUSED = new Error('node session cap reached (1)');
  /** Asked for with WORDS and never answered, then pressed again; the ids of both. */
  const twice = async () => {
    const p = await open();
    await type(p, 'ns-prompt', WORDS);
    await start(p);
    await answer(NOTHING());
    await wait(11_000);
    await start(p);
    return { p, ids: starts().slice(-2).map((b) => b.spawnId) };
  };
  const comes = (spawnId: unknown) => socket.says({ t: 'session', session: at(`s-${spawnId}`, { spawnId }) });
  const started = ['ok', 'w started', undefined], cap = /^node session cap reached \(1\)$/;
  const refusedAway = (kept: boolean) => ['err', 'w did not start', `node session cap reached (1).${kept ? ' What you wrote is kept for your next New session.' : ''}`];
  const over = async (kept: unknown) => {
    assert.equal(stored(), kept);
    const next = await open();
    assert.equal(reads(next), kept);
    await type(next, 'ns-prompt', '');
    await next.close();
    dismissAll();
    await socket.says({ t: 'fleet', nodes: [], accounts: [], events: [], suggestions: [], sessions: [] });
  };

  // In the form it was asked for in: its refusal, and over the words what is still not known of them.
  {
    const { p, ids } = await twice();
    await answer(REFUSED);
    assert.match(p.text('form-error')!, cap);
    assert.match(p.text('ns-kept')!, says);
    await comes(ids[0]);
    assert.deepEqual([told(), reads(p), p.text('ns-kept')], [[started], '', null]);
    assert.match(p.text('form-error')!, cap, 'which is still so');
    await p.close();
    await over('');
  }
  // Left before it was refused, or after: the next form says it too, and has them no more once the session is there.
  for (const leaves of ['before', 'after']) {
    const { p, ids } = await twice();
    if (leaves === 'before') await p.close();
    await answer(REFUSED);
    if (leaves === 'after') await p.close();
    assert.deepEqual(told(), leaves === 'before' ? [refusedAway(true)] : []);
    const next = await open();
    assert.equal(reads(next), WORDS);
    assert.match(next.text('ns-kept')!, says, leaves);
    await comes(ids[0]);
    assert.deepEqual([told().at(-1), reads(next), next.text('ns-kept')], [started, '', null]);
    await next.close();
    await over('');
  }
  // It comes while the second start is on its way.
  for (const away of [false, true]) {
    const { p, ids } = await twice();
    await comes(ids[0]);
    assert.deepEqual(told(), [started]);
    if (away) await p.close();
    await answer(REFUSED);
    if (away) assert.deepEqual(told(), [started, refusedAway(false)], 'nothing is kept, for the session has it');
    else {
      assert.match(p.text('form-error')!, cap);
      assert.deepEqual([reads(p), p.text('ns-kept')], [WORDS, 'w started after all, with these words.Start over']);
      await p.close();
    }
    const next = await open();
    assert.equal(reads(next), '');
    await next.close();
    await over('');
  }
  // The second one is never answered either: whichever comes has them.
  for (const which of [0, 1]) {
    const { p, ids } = await twice();
    await answer(NOTHING());
    await wait(11_000);
    await comes(ids[which]);
    await p.show(createElement(NewSessionDialog, { nodes: nodes(), accounts, sessions: wsManager.getState().sessions }));
    assert.deepEqual([told(), reads(p)], [[started], '']);
    assert.equal(p.text('form-error'), which ? null : NOBODY_KNOWS('w'), 'the first one there is no other to be warned of');
    await p.close();
    await over('');
  }
  // Mended between the two, they are not what the first one had.
  {
    const p = await open(), mended = `${WORDS} Today.`;
    await type(p, 'ns-prompt', WORDS);
    await start(p);
    await answer(NOTHING());
    await wait(11_000);
    await type(p, 'ns-prompt', mended);
    await start(p);
    await answer(REFUSED);
    assert.match(p.text('ns-kept')!, says);
    await comes(starts().at(-2)!.spawnId);
    assert.deepEqual([told(), reads(p), p.text('ns-kept')], [[started], mended, null]);
    await p.close();
    await over(mended);
  }
}));

test('where the map has another session of its name, it is said that it is another', () => listening(async (socket) => {
  await socket.opens({ sessions: [] });
  const f = await left('JOB F'), g = await left('JOB G');
  await socket.says({ t: 'session', session: at('f', { spawnId: f.id }) });
  await f.ends({ id: 'f', name: 'w' });
  dismissAll();
  await g.ends(NOTHING());
  await wait(11_000);
  assert.deepEqual(told(), [NO_ANSWER('w', true)]);
  let p = await open();
  assert.deepEqual([reads(p), p.text('ns-kept')], ['JOB G', `${NOBODY_KNOWS('w', true)}Start over`]);
  await type(p, 'ns-prompt', '');
  // In the form it was asked for in. What is there without an id was started by an older hub: of that one nothing is known.
  await start(p);
  await answer(NOTHING());
  await wait(11_000);
  assert.equal(p.text('form-error'), NOBODY_KNOWS('w', true));
  const scrolled = brought.length;
  await socket.says({ t: 'fleet', nodes: [], accounts: [], events: [], suggestions: [], sessions: [at('older-hub')] });
  await p.show(createElement(NewSessionDialog, { nodes: nodes(), accounts, sessions: wsManager.getState().sessions }));
  assert.deepEqual([p.text('form-error'), brought.length], [NOBODY_KNOWS('w'), scrolled], 'and the form stays where the owner reads it');
  await p.close();
}));

test('mended between two presses that nobody answered, the first one\'s session is another job, in the form and in the toast', () => listening(async (socket) => {
  await socket.opens({ sessions: [] });
  for (const away of [false, true]) {
    const p = await open();
    for (const euros of [40, 400]) {
      await type(p, 'ns-prompt', `Pay the bill of ${euros} euros.`);
      await start(p);
      if (euros === 40) { await answer(NOTHING()); await wait(11_000); }
    }
    if (away) await p.close();
    await socket.says({ t: 'session', session: at('forty', { spawnId: starts().at(-2)!.spawnId }) });
    assert.deepEqual(told(), [['ok', 'w started', undefined]]);
    await answer(NOTHING());
    await wait(11_000);
    if (away) assert.deepEqual(told().at(-1), NO_ANSWER('w', true));
    else assert.equal(p.text('form-error'), NOBODY_KNOWS('w', true));
    if (!away) await p.close();
    const next = await open();
    assert.deepEqual([reads(next), next.text('ns-kept')], ['Pay the bill of 400 euros.', `${NOBODY_KNOWS('w', true)}Start over`], 'as the next form says');
    await type(next, 'ns-prompt', '');
    await next.close();
    dismissAll();
    await socket.says({ t: 'fleet', nodes: [], accounts: [], events: [], suggestions: [], sessions: [] });
  }
}));

test('«Start over» undone once a session has those words: nothing is kept, and the toast says why', () => listening(async (socket) => {
  await socket.opens({ sessions: [] });
  for (const comes of [false, true]) {
    const { ends, id } = await left(WORDS);
    await ends(NOTHING());
    await wait(11_000);
    dismissAll();
    let p = await open();
    await p.tap('ns-kept-over');
    await p.close();
    p = await open();
    await type(p, 'ns-prompt', 'Another one.');
    if (comes) await socket.says({ t: 'session', session: at('late', { spawnId: id }) });
    await undo();
    assert.deepEqual(told().at(-1), ['ok', comes ? 'w started after all, with these words' : 'Kept for your next New session', undefined]);
    assert.deepEqual([reads(p), stored().includes(WORDS)], ['Another one.', !comes]);
    await type(p, 'ns-prompt', '');
    await p.close();
    p = await open();
    assert.equal(reads(p), comes ? '' : WORDS);
    await type(p, 'ns-prompt', '');
    await p.close();
    dismissAll();
  }
}));

test('what this browser keeps in a shape the page does not know is nothing kept, and the form opens', async () => {
  const doubt = { words: WORDS, name: 'w', id: 'again' };
  // As pages of before wrote them, and what no page wrote.
  for (const lost of ['w', JSON.stringify({ words: WORDS, lost: 'w' }), JSON.stringify(doubt), 'null', '[null]', JSON.stringify([{ ...doubt, words: undefined }])]) {
    localStorage.setItem('fleet.draft.new-session', WORDS);
    localStorage.setItem('fleet.draft.new-session.lost', lost);
    const p = await open();
    assert.deepEqual([reads(p), p.text('ns-kept')], [WORDS, 'What you wrote last time is still here.Start over'], lost);
    await type(p, 'ns-prompt', '');
    await p.close();
  }
  for (const unsent of [{ words: WORDS, lost: 'w' }, { words: WORDS, doubt }, { words: WORDS }, { doubts: [] }, { words: WORDS, doubts: ['w'] }, null]) {
    // One it knows beside it is still there.
    localStorage.setItem('fleet.draft.new-session.unsent', JSON.stringify([{ words: 'Another one.', doubts: [] }, unsent]));
    for (const has of ['Another one.', '']) {
      const p = await open();
      assert.equal(reads(p), has, JSON.stringify(unsent));
      await type(p, 'ns-prompt', '');
      await p.close();
    }
  }
  localStorage.setItem('fleet.draft.new-session.unsent', JSON.stringify({ words: WORDS, doubts: [] }));
  const p = await open();
  assert.equal(reads(p), '');
  await p.close();
});

test('one of its name that has ended is not on the map: no other is spoken of', () => listening(async (socket) => {
  // Yesterday's, from the folder whose name is proposed again today.
  await socket.opens({ sessions: [at('old', { spawnId: 'old', state: 'exited' })] });
  const { ends } = await left(WORDS);
  await ends(NOTHING());
  await wait(11_000);
  assert.deepEqual(told(), [NO_ANSWER('w')]);
  const p = await open({ sessions: wsManager.getState().sessions });
  assert.equal(p.text('ns-kept'), `${NOBODY_KNOWS('w')}Start over`);
  await p.close();
}));

test('nowhere to be seen, nothing is said that is not known, and the form says it over the words until they go', async () => {
  const says = /No answer came back about w: if it started, it is on the map/;
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  assert.equal(p.text('ns-waits'), null);
  await answer(NOTHING());
  await wait(1000);
  assert.equal(p.text('ns-waits'), 'No answer about w yet. Keep this page open.');
  await wait(10_000);
  assert.equal(p.text('ns-waits'), null);
  assert.match(p.text('form-error')!, says);
  assert.deepEqual([reads(p), p.props('ns-submit').disabled], [WORDS, false]);
  await p.close();
  for (let i = 0; i < 2; i++) { p = await open(); assert.match(p.text('ns-kept')!, says, 'each time'); await p.close(); }
  p = await open();
  await p.tap('ns-kept-over');
  await undo();
  assert.match(p.text('ns-kept')!, says, 'started over, and that undone');
  dismissAll();
  await start(p);
  await p.close(); // Back
  await answer(NOTHING());
  await wait(11_000);
  assert.deepEqual(told(), [['err', 'No answer about w', 'If it started, it is on the map. What you wrote is kept for your next New session.']]);
  p = await open();
  assert.match(p.text('ns-kept')!, says);
  assert.equal(reads(p), WORDS);
  // Mended here and there they are the same; written over at once, without an empty box between, they are not.
  for (const [now, same] of [[`Please ${WORDS.replace('three', 'four')} Today.`, true], ['Another one.', false]] as const) {
    await type(p, 'ns-prompt', now);
    await p.close();
    p = await open();
    assert.equal(reads(p), now);
    assert.equal(says.test(p.text('ns-kept')!), same, now);
  }
  await p.close();
});
