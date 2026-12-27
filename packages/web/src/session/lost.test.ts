// The box under a session's terminal, over time: words whose answer was lost are never said to be unsent. They are sent again by their mark
// until there is one, so they go in once, and are back only when they were refused or nobody can tell. Words that wait behind a question are
// said to have been taken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, refusal, wait } from '../page.testkit.ts';
import { ASKS, at, back, box, CUT, eachWithItsHub, event, fleet, kept, NOBODY, nobodyKnows, NOT_TAKEN, QUEUED, send, sentAsItDies, session, shows, socket, type, view } from './lost.testkit.ts';

eachWithItsHub();

test('a message whose answer was lost as the hub died, read or never there, goes in once: nothing comes back into the box, and nothing says that it failed', async () => {
  for (const lost of ['back', 'there'] as const) {
    const p = await draw(view()), before = at.typed.length, asked = at.asked.length;
    await sentAsItDies(p, 'build it', lost);
    assert.deepEqual([shows(p), at.asked.length <= asked + 2], [['', true, null, null], true], 'not known yet, so not said, and not asked while the hub is away');
    assert.match(p.text('composer-looking')!, /^Fleet keeps trying\. It goes in only once:«build it»$/);
    await back();
    await wait(60_000);
    assert.deepEqual([shows(p), at.typed.slice(before), kept()], [['', false, null, null], ['build it'], []], lost);
    await p.close();
  }
  assert.equal(new Set(at.asked.map((b) => b.mark)).size, 2, 'each has a mark of its own, the same each time');
  assert.ok(at.asked.every((b) => /^[0-9a-f]{32}$/.test(b.mark as string) && b.words === 'build it' && !('text' in b)));
});

test('what became of a message is told as its first answer would have told it, though that was lost: queued, not taken up, cut, or refused', async () => {
  for (const [says, shown, s] of [
    [() => ({ accepted: false, queued: true }), ['', false, QUEUED, null], session({ state: 'busy' })],
    [() => ({ accepted: false }), ['', false, NOT_TAKEN, null], session()],
    [() => ({ accepted: false, cut: true }), ['build it', false, null, CUT], session()],
    [() => ({ accepted: false, reason: ASKS }), ['build it', false, null, ASKS], session()],
    [() => { throw refusal(ASKS); }, ['build it', false, null, ASKS], session()],
  ] as const) {
    at.says = says;
    const p = await draw(view(s));
    await sentAsItDies(p, 'build it');
    await back(s);
    assert.deepEqual(shows(p), shown);
    await type(p, '');
    await p.close();
  }
  assert.equal(at.typed.length, 4);
});

test('words that were said to wait and whose Enter was never pressed are said to be not taken, also once nothing was said of them any more; not where Claude read them, nor by what another session tells', async () => {
  const asks = session({ state: 'gate', gate: 'other' }), never = (id: number, more: object = {}) => socket.says({ t: 'event', event: { ...event(id, 'session.submit.undelivered', { reason: 'gone' }), ...more } });
  at.says = () => ({ accepted: false, queued: true });
  const p = await draw(view(session()));
  await send(p, 'build it');
  await wait(50);
  await p.show(view(asks, ASKS));
  await never(20, { sessionId: 'other' });
  assert.deepEqual(shows(p), ['', false, 'Sent. Claude reads it once you have answered what it asks.', null]);
  await p.show(view(session()));
  await wait(3000);
  assert.equal(p.text('composer-sent'), null);
  await never(21);
  assert.deepEqual(shows(p), ['', false, NOT_TAKEN, null]);
  await send(p, 'and the docs');
  await wait(50);
  await p.show(view(session({ lastPrompt: 'and the docs' })));
  await never(22);
  assert.equal(p.text('composer-sent'), null, 'it was read');
  await send(p, 'and the tests');
  await wait(50);
  for (const lastPrompt of ['and the tests', 'somebody else\'s']) await p.show(view(session({ lastPrompt })));
  await never(23);
  assert.equal(p.text('composer-sent'), null, 'it was read long ago');
  await p.close();
});

test('three with the same words, the first read, the second queued behind a slow answer, the third never there: all three go in, and none is taken for another', async () => {
  const busy = session({ state: 'busy', lastPrompt: 'next' });
  await socket.opens(fleet(busy));
  const p = await draw(view(busy));
  await send(p, 'next');
  at.says = () => ({ accepted: false, queued: true });
  await sentAsItDies(p, 'next', 'back');
  await back(busy);
  at.lost = 'there';
  await send(p, 'next');
  await wait(2000);
  // The reading of the second comes, and its record: they are of the second.
  await socket.says({ t: 'event', event: event(9, 'hook.UserPromptSubmit', { prompt: 'next' }) });
  await wait(5000);
  assert.equal(p.text('composer-looking')?.endsWith('«next»'), true, 'the third is still on its way');
  at.lost = null;
  await wait(3500);
  assert.deepEqual([at.typed, box(p), p.text('composer-looking'), kept()], [['next', 'next', 'next'], '', null, []]);
  await p.close();
});

test('the same words again as the hub dies, after hundreds of tool calls, a move to another account, or over a socket that died unnoticed: each goes in once', async () => {
  const busy = session({ state: 'busy', lastPrompt: 'go on' });
  at.says = () => ({ accepted: false, queued: true });
  for (const between of [
    async () => { for (let i = 0; i < 700; i++) await socket.says({ t: 'event', event: event(1000 + i, 'hook.PostToolUse', { tool: 'Bash' }) }); await socket.gone(); },
    async () => { await socket.says({ t: 'event', event: event(3000, 'session.started') }); await socket.gone(); },
    async () => undefined, // the page does not know that its socket is dead
  ]) {
    await socket.opens(fleet(busy));
    const p = await draw(view(busy)), before = at.typed.length;
    await send(p, 'go on');
    at.lost = 'there';
    await send(p, 'go on');
    await between();
    await wait(20_000);
    assert.equal(at.typed.length, before + 1);
    await back(busy);
    assert.deepEqual([at.typed.length, box(p), p.text('composer-looking'), p.text('composer-error')], [before + 2, '', null, null]);
    await p.close();
  }
});

test('read as the hub dies, then the same words sent again and refused: the refusal is of the second, which alone is back', async () => {
  const p = await draw(view());
  await sentAsItDies(p, 'go on');
  at.says = () => { throw refusal('It asks for a permission: answer that first'); };
  await back(session({ lastPrompt: 'go on' }));
  assert.deepEqual([at.typed, box(p)], [['go on'], '']);
  await send(p, 'go on');
  await wait(100);
  assert.deepEqual([at.typed, shows(p)], [['go on'], ['go on', false, null, 'It asks for a permission: answer that first']]);
  await type(p, '');
  await p.close();
});

test('nobody can tell: the words are back once, before what was written since, and are said to be that for as long as they stand there', async () => {
  const p = await draw(view());
  await sentAsItDies(p, 'build it', 'there');
  await type(p, 'and test it');
  at.says = nobodyKnows;
  await back();
  await wait(60_000);
  assert.deepEqual([shows(p), at.typed, kept()], [['build it\nand test it', false, null, NOBODY], [], []]);
  await type(p, 'build it now');
  assert.equal(p.text('composer-error'), NOBODY);
  await p.close();
  const again = await draw(view());
  assert.equal(again.text('composer-error'), NOBODY, 'also after the owner looked at another page');
  await type(again, '');
  await type(again, 'build it');
  assert.equal(again.text('composer-error'), null, 'these were never sent');
  await type(again, '');
  await again.close();
});

test('messages whose answers were lost go in in the order they were sent, one sent meanwhile after them, and what of them comes back stands in that order too', async () => {
  const p = await draw(view());
  at.lost = 'there';
  for (const words of ['one', 'two']) { await send(p, words); await wait(400); }
  assert.match(p.text('composer-looking')!, /Each goes in only once:«one» «two»$/);
  await wait(10_000);
  assert.ok(at.asked.slice(1).every((b) => b.words === 'one'), 'the second waits for the first');
  at.says = (words) => (words === 'one' ? nobodyKnows() : words === 'two' ? (() => { throw refusal('It asks for a permission: answer that first'); })() : { accepted: true });
  await send(p, 'three');
  await type(p, 'four');
  at.lost = null;
  await wait(5000);
  assert.deepEqual([at.typed, box(p), p.text('composer-looking')], [['three'], 'one\ntwo\nfour', null]);
  assert.equal(p.text('composer-error'), `«one»${NOBODY}«two»${ASKS}`, 'each is said of its own words');
  await type(p, 'one\nand five');
  assert.equal(p.text('composer-error'), NOBODY);
  assert.equal(p.props('composer-send').disabled, false);
  await type(p, '');
  await p.close();
});

test('while the hub\'s answer is that it is not known yet, the message is sent again; its own 500, a proxy\'s or no cookie says nothing of the one before either', async () => {
  const p = await draw(view()), tries = [refusal('node disconnected', 503), refusal('what became of it is not known yet: its computer does not answer', 504), refusal('Bad gateway', 502), refusal('boom', 500), refusal('login', 401)];
  let n = 0;
  const route = hub.get('/api/sessions/s/prompt')!;
  hub.set('/api/sessions/s/prompt', (body, query) => { if (n < tries.length) throw tries[n++]; return route(body, query); });
  await send(p, 'build it');
  await wait(15_000);
  assert.deepEqual([n, at.typed, shows(p)], [5, ['build it'], ['', false, null, null]]);
  await p.close();
});

test('an answer that does not name the message is none of its: it is asked again, and once it is too late for it to go in, nobody can tell', async () => {
  const p = await draw(view()), route = hub.get('/api/sessions/s/prompt')!;
  let n = 0;
  hub.set('/api/sessions/s/prompt', (body, query) => (n++ < 3 ? { accepted: true, mark: n === 1 ? null : 'of-another' } : route(body, query)));
  await send(p, 'build it');
  await wait(15_000);
  assert.deepEqual([at.typed, shows(p)], [['build it'], ['', false, null, null]]);
  for (const answer of [() => { throw refusal('no such session', 404); }, () => { throw refusal('not from here', 403); }, () => ({ accepted: true, mark: null })]) {
    let first = true;
    hub.set('/api/sessions/s/prompt', () => { if (first) { first = false; throw new TypeError('Failed to fetch'); } return answer(); });
    await send(p, 'build it');
    await wait(590_000);
    assert.deepEqual(shows(p), ['', true, null, null]);
    await wait(15_000);
    assert.deepEqual([shows(p), kept()], [['build it', false, null, NOBODY], []]);
    await type(p, '');
  }
  // Logged out meanwhile: that can end, and the hub still knows what became of it.
  let asks = 0;
  hub.set('/api/sessions/s/prompt', (body, query) => { if (!asks++) { void Promise.resolve().then(() => route(body, query)).catch(() => {}); throw new TypeError('Failed to fetch'); } throw refusal('login', 401); });
  at.says = () => { throw refusal(ASKS); };
  await send(p, 'and test it');
  await wait(700_000);
  assert.deepEqual([shows(p), kept().length], [['', true, null, null], 1]);
  hub.set('/api/sessions/s/prompt', route);
  await wait(3500);
  assert.deepEqual([shows(p), kept()], [['and test it', false, null, ASKS], []]);
  await type(p, '');
  await p.close();
});

test('refused before anybody was asked, a message is back at once with why, and is not sent again', async () => {
  const p = await draw(view());
  for (const [status, why] of [[401, 'login'], [404, 'no such session'], [507, 'not sent: Fleet could not write down that it was going to (disk full)']] as const) {
    let n = 0;
    hub.set('/api/sessions/s/prompt', () => { n++; throw refusal(why, status); });
    await send(p, 'build it');
    await wait(5000);
    assert.deepEqual([shows(p), n, kept()], [['build it', false, null, why], 1, []]);
  }
  await send(p, 'é'.repeat(500_001));
  assert.deepEqual([p.text('composer-error'), p.text('composer-looking')], ['This is too long for one message: a megabyte at most.', null], 'the hub would cut the connection without a word, each time');
  await type(p, '');
  await p.close();
});

test('a hub that only fails is not asked for ever: once it is too late for the message to go in, nobody can tell', async () => {
  const p = await draw(view());
  hub.set('/api/sessions/s/prompt', () => { throw refusal('boom', 500); });
  await send(p, 'build it');
  await wait(590_000);
  assert.deepEqual(shows(p), ['', true, null, null]);
  await wait(15_000);
  assert.deepEqual([shows(p), kept()], [['build it', false, null, NOBODY], []]);
  await type(p, '');
  await p.close();
});

test('a hub from before marks, which refuses a message that has one, is given it once without; its answer lost, or a message it was not given first, nobody can tell', async () => {
  const typed: unknown[] = [];
  let lost = false;
  const older = (body: Record<string, unknown>) => {
    if (body.text === undefined) throw refusal('text is required', 400);
    typed.push(body.text);
    if (lost) throw new TypeError('Failed to fetch');
    return { accepted: false, queued: true };
  };
  hub.set('/api/sessions/s/prompt', older);
  const p = await draw(view());
  await send(p, 'one');
  await wait(100);
  assert.deepEqual([typed, shows(p)], [['one'], ['', false, QUEUED, null]]);
  lost = true;
  let left: Array<Record<string, unknown>> = [];
  hub.set('/api/sessions/s/prompt', (body) => { left = kept(); return older(body); });
  await send(p, 'two');
  await wait(60_000);
  assert.deepEqual([typed, shows(p)], [['one', 'two'], ['two', false, null, NOBODY]]);
  await type(p, '');
  hub.set('/api/sessions/s/prompt', (body) => { if (body.text === undefined) throw refusal('text is required', 400); throw refusal('boom', 500); });
  await send(p, 'two');
  await wait(100);
  assert.deepEqual(shows(p), ['two', false, null, NOBODY], 'nor does its 500 say that it was not typed');
  await type(p, '');
  // The hub that had it knew marks, and was put back to one that does not.
  hub.set('/api/sessions/s/prompt', () => { throw new TypeError('Failed to fetch'); });
  await send(p, 'three');
  await wait(1000);
  hub.set('/api/sessions/s/prompt', older);
  await wait(5000);
  assert.deepEqual([typed, shows(p)], [['one', 'two'], ['three', false, null, NOBODY]]);
  await type(p, '');
  await p.close();
  // The page is thrown away while the older hub had it: the next one asks no hub, for a newer one would type it again.
  localStorage.setItem('fleet.sending', JSON.stringify(left));
  hub.set('/api/sessions/s/prompt', (body) => { typed.push(body); return { accepted: true }; });
  const next = await draw(view());
  await wait(1000);
  assert.deepEqual([typed.length, shows(next)], [2, ['two', false, null, NOBODY]]);
  await type(next, '');
  await next.close();
});

test('an answer that nothing brings any more is given up, soon once the page has a new connection; a slow network is given longer each time', async () => {
  const p = await draw(view()), route = hub.get('/api/sessions/s/prompt')!, tries: number[] = [];
  let slow = 1e9;
  hub.set('/api/sessions/s/prompt', async (body, query) => { tries.push(Date.now()); await new Promise((r) => setTimeout(r, slow)); return route(body, query); });
  await send(p, 'build it');
  await socket.gone();
  await wait(5000);
  assert.equal(p.text('composer-looking'), null, 'it may still come');
  await socket.opens(fleet());
  await wait(2500);
  assert.equal(tries.length, 2);
  slow = 50_000;
  await wait(130_000);
  assert.deepEqual([tries.length, shows(p)], [3, ['', false, null, null]], 'the second for 70 s, the third for 140 s');
  await p.close();
});

test('nothing is sent while the hub is out of reach, and what was written stays; a login\'s code is never written down, and is sent again as any other', async () => {
  const p = await draw(view());
  await type(p, 'build it');
  await socket.gone();
  await wait(1600);
  assert.equal(p.props('composer-send').disabled, true);
  assert.match(p.text('composer-waits') ?? '', /out of reach\. What you wrote stays here/);
  await p.close();
  const login = session({ role: 'login', state: 'gate', gate: 'login' });
  await socket.opens(fleet(login));
  let seen: unknown[] = ['not asked'];
  at.says = () => { seen = kept(); return { accepted: false }; };
  at.lost = 'there';
  const q = await draw(view(login));
  await send(q, 'the-code');
  await wait(1000);
  assert.deepEqual(kept(), []);
  at.lost = null;
  await wait(3000);
  assert.deepEqual([seen, at.typed, shows(q)], [[], ['the-code'], ['', false, null, null]]);
  await q.close();
});

test('a message that waits behind a question is said to have been taken, and when it is read', async () => {
  at.says = () => ({ accepted: false, queued: true });
  const busy = session({ state: 'busy' }), asking = session({ state: 'awaiting-permission' });
  const p = await draw(view(busy));
  await send(p, 'build it');
  assert.match(p.text('composer-sent') ?? '', /^Sent\. .*when it is done/);
  await p.show(view(asking, 'It asks for a permission: answer that first'));
  assert.match(p.text('composer-sent') ?? '', /^Sent\. .*once you have answered/);
  assert.equal(p.text('composer-waits'), null, 'one line, not two that seem to differ');
  await type(p, 'and test it');
  assert.match(p.text('composer-waits') ?? '', /answer that first\. What you wrote stays here/);
  assert.notEqual(p.text('composer-sent'), null);
  await p.show(view(session({ lastPrompt: 'do not build it' })));
  assert.notEqual(p.text('composer-sent'), null, 'another prompt');
  await p.show(view(session({ lastPrompt: 'first this\nbuild it' })));
  assert.equal(p.text('composer-sent'), null, 'read: nothing is left to say');
  await type(p, '');
  await p.close();
});

test('keys that may be lost are said on the prompt box, with a button that takes no press before the hub is back, nor one meant for what stood there', async () => {
  let wentOn = 0;
  const goOn = () => { wentOn++; };
  const p = await draw(view(session(), null, goOn));
  assert.equal(p.text('keys-lost'), null);
  wsManager.type('s', 'put out');
  await socket.gone();
  assert.match(p.text('keys-lost') ?? '', /may be lost, and none are sent now/);
  await wait(1000);
  await p.tap('keys-go-on');
  await socket.opens(fleet());
  assert.match(p.text('keys-lost') ?? '', /none were sent since: look first/);
  await wait(200);
  await p.tap('keys-go-on');
  assert.equal(wentOn, 0);
  await wait(400);
  await p.tap('keys-go-on');
  assert.equal(wentOn, 1);
  wsManager.goOn('s');
  await wait(10);
  assert.equal(p.text('keys-lost'), null);
  // A session that ended meanwhile takes no more of them.
  wsManager.type('s', 'x');
  await socket.gone();
  assert.notEqual(p.text('keys-lost'), null);
  await p.show(view(session({ state: 'exited' }), null, goOn));
  assert.equal(p.text('keys-lost'), null);
  wsManager.goOn('s');
  await p.close();
});
