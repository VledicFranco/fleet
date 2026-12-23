// The box under a session's terminal, over time: words whose answer was lost are never said to be unsent. They are sent again by their mark
// until there is one, so they go in once, and are back only when they were refused or nobody can tell. Words that wait behind a question are
// said to have been taken.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, refusal, sleeps, takesPrompts, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';

const session = (over: object = {}) => ({ id: 's', name: 'api', role: 'worker', state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z', ...over }) as unknown as SessionInfo;
const event = (id: number, kind: string, data: object = {}) => ({ id, at: '', kind, sessionId: 's', nodeId: 'n', data }) as unknown as FleetEvent;
const fleet = (s = session(), events = [event(5, 'session.started')]) => ({ nodes: [{ id: 'n', name: 'desk', online: true }], sessions: [s], events });
const view = (s = session(), asks: string | null = null) => createElement(Composer, { s, asks, onGoOn: () => { wentOn++; } });
const type = (p: Drawn, value: string) => p.fire('composer', 'onChange', { target: { value } });
const send = async (p: Drawn, words: string) => { await type(p, words); await p.tap('composer-send'); };
const box = (p: Drawn) => p.props('composer').value;
/** What the box shows: its words, those on their way, what became of the last, and what did not go. */
const shows = (p: Drawn) => [box(p), p.text('composer-looking') !== null, p.text('composer-sent'), p.text('composer-error')];
const kept = () => JSON.parse(localStorage.getItem('fleet.sending') ?? '[]') as Array<Record<string, unknown>>;
const NOBODY = 'Nobody can tell whether this arrived: it is back in the box. Look at the terminal before you send it again.';
const QUEUED = 'Sent. Claude is working and reads it when it is done.';
const nobodyKnows = () => { throw refusal('nobody can tell whether it arrived', 409, { unknown: true }); };
let wentOn = 0;
let socket: ReturnType<typeof hubSocket>, at: ReturnType<typeof takesPrompts>;
beforeEach(async () => { newPage(); at = takesPrompts('s'); socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens(fleet()); });
afterEach(() => { wsManager.stop(); assert.equal(calls.filter((c) => c.path.endsWith('/events')).length, 0, 'the page looks through no events'); });

/** The hub dies in the moment of the tap, and is away for long. */
async function sentAsItDies(p: Drawn, words: string, lost: 'there' | 'back' = 'back'): Promise<void> {
  at.lost = lost;
  await send(p, words);
  await socket.gone();
  await wait(60_000);
}
const back = async (s = session()) => { at.lost = null; await socket.opens(fleet(s)); await wait(3500); };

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
  for (const [says, shown] of [
    [() => ({ accepted: false, queued: true }), ['', false, QUEUED, null]],
    [() => ({ accepted: false }), ['', false, 'It was typed in, but nothing says Claude took it: look at the terminal before you send it again.', null]],
    [() => ({ accepted: false, cut: true }), ['build it', false, 'The session was moving to another account, so this does not count as sent. It is back in the box: send it again once it has moved.', null]],
    [() => { throw refusal('It asks for a permission: answer that first'); }, ['build it', false, null, 'It asks for a permission: answer that first']],
  ] as const) {
    at.says = says;
    const p = await draw(view());
    await sentAsItDies(p, 'build it');
    await back();
    assert.deepEqual(shows(p), shown);
    await type(p, '');
    await p.close();
  }
  assert.equal(at.typed.length, 3);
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

test('a page opened anew takes up what the one before it sent and never heard of, once; another tab that hears it first says it alone', async () => {
  const one = { mark: 'm', box: 's', session: 's', text: 'build it', at: Date.now() };
  for (const [says, shown] of [[() => ({ accepted: true }), ['', false, null, null]], [() => ({ accepted: false, queued: true }), ['', false, QUEUED, null]], [nobodyKnows, ['build it', false, null, NOBODY]], [() => { throw refusal('It asks for a permission: answer that first'); }, ['build it', false, null, 'It asks for a permission: answer that first']]] as const) {
    at.says = says;
    localStorage.setItem('fleet.sending', JSON.stringify([{ ...one, mark: String(shown), at: Date.now() }, { id: '1', text: 'kept by some other page' }, null]));
    const p = await draw(view());
    assert.match(p.text('composer-looking')!, /«build it»/);
    await wait(1000);
    assert.deepEqual([shows(p), kept()], [shown, []]);
    await type(p, '');
    await p.close();
  }
  for (const says of [nobodyKnows, () => ({ accepted: false, queued: true })]) {
    at.says = says;
    at.lost = 'there';
    localStorage.setItem('fleet.sending', JSON.stringify([{ ...one, mark: String(says), at: Date.now() }]));
    const p = await draw(view());
    await wait(1000);
    localStorage.removeItem('fleet.sending');
    at.lost = null;
    await wait(3000);
    assert.deepEqual(shows(p), ['', false, null, null]);
    await p.close();
  }
});

test('a page that slept in a pocket: what was read is known at once; what never arrived does not go in that late, and is back with why', async () => {
  const p = await draw(view());
  for (const [lost, shown, typed] of [['back', ['', false, null, null], 1], ['there', ['build it', false, null, 'It never arrived, and that is too long ago to send it now by itself'], 1]] as const) {
    at.lost = lost;
    await send(p, 'build it');
    await wait(1000);
    await sleeps(1_200_000);
    at.lost = null;
    await wait(3500);
    assert.deepEqual([shows(p), at.typed.length, at.asked.at(-1)!.late], [shown, typed, true], lost);
  }
  await type(p, '');
  // Older than any hub remembers: it is not even asked.
  const asked = at.asked.length;
  localStorage.setItem('fleet.sending', JSON.stringify([{ mark: 'old', box: 's', session: 's', text: 'build it', at: Date.now() - 7 * 86_400_000 }]));
  await p.close();
  const next = await draw(view());
  await wait(1000);
  assert.deepEqual([shows(next), at.asked.length], [['build it', false, null, NOBODY], asked]);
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
  wentOn = 0;
  const p = await draw(view());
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
  await p.show(view(session({ state: 'exited' })));
  assert.equal(p.text('keys-lost'), null);
  wsManager.goOn('s');
  await p.close();
});
