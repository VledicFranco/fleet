// What the owner sent, and then did not wait for: they left the session's page, the browser threw it away, or the phone slept. It is known later,
// maybe on another view: a late answer says only what is still so, and what they have to know is said wherever they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takeUp, ui, wsManager } from '../data/index.ts';
import { calls, draw, hub, refusal, seen, sleeps, wait } from '../page.testkit.ts';
import { ASKS, at, back, box, CUT, eachWithItsHub, fleet, kept, NEVER, NOBODY, nobodyKnows, QUEUED, send, sentAsItDies, session, shows, socket, type, view } from './lost.testkit.ts';

eachWithItsHub();
const toasts = () => ui.get().toasts.map((x) => [x.title, x.body]);

test('that a message waits is said for no longer than it may: not by an answer that comes after it was read, nor once the session does nothing any more', async () => {
  at.says = () => ({ accepted: false, queued: true });
  for (const [s, said] of [[session(), null], [session({ state: 'busy', lastPrompt: 'first this\nbuild it' }), null], [session({ state: 'busy', lastPrompt: 'something else' }), QUEUED], [session({ state: 'awaiting-permission' }), QUEUED], [session({ state: 'exited' }), null]] as const) {
    const p = await draw(view());
    await sentAsItDies(p, 'build it');
    await p.show(view(s));
    at.lost = null;
    await socket.opens(fleet(s));
    const seen = new Set<string | null>();
    for (let i = 0; i < 35; i++) { await wait(100); seen.add(p.text('composer-sent')); }
    assert.deepEqual([[...seen].at(-1), seen.has(QUEUED)], [said, said !== null], `${s.state} ${s.lastPrompt}`);
    await p.close();
    await socket.opens(fleet());
  }
  // Told at once: it stands until the session is idle for longer than it takes to go on with what waits.
  const busy = session({ state: 'busy' }), p = await draw(view(busy));
  await socket.opens(fleet(busy));
  await send(p, 'build it');
  await p.show(view());
  await wait(1000);
  await p.show(view(busy));
  await wait(60_000);
  assert.equal(p.text('composer-sent'), QUEUED, 'it only drew breath');
  await p.show(view(session({ lastPrompt: 'other words' })));
  await wait(1000);
  assert.equal(p.text('composer-sent'), QUEUED);
  await wait(1000);
  assert.equal(p.text('composer-sent'), null);
  await p.close();
});

test('a page opened anew on another view goes on with what the one before it sent, and says of it only what the owner has to know, naming its session; its box has the rest', async () => {
  await socket.opens({ ...fleet(), sessions: [session(), { ...session(), id: 'l', name: 'Lysica', role: 'supervisor' }] });
  const left = (over: object = {}) => localStorage.setItem('fleet.sending', JSON.stringify([{ mark: String(calls.length), box: 's', session: 's', text: 'build it', at: Date.now(), ...over }]));
  const LOOK = 'Look at what it does before you send it again.';
  for (const [says, over, told, why] of [
    [() => ({ accepted: true }), {}, [], null],
    [() => ({ accepted: false, queued: true }), {}, [], null],
    [() => ({ accepted: false }), {}, [['Nothing says that api took your message', `«build it»: ${LOOK}`]], null],
    [() => ({ accepted: false, cut: true }), {}, [['Your message to api was not sent and is back in its box', `«build it»: ${CUT}`]], CUT],
    [() => { throw refusal(ASKS); }, { text: `build ${'x'.repeat(300)}` }, [['Your message to api was not sent and is back in its box', `«build ${'x'.repeat(194)}…»: ${ASKS}`]], ASKS],
    [nobodyKnows, {}, [['Your message to api may have arrived or not and is back in its box', `«build it»: ${LOOK}`]], NOBODY],
    [() => ({ accepted: true }), { at: Date.now() - 600_000 }, [['Your message to api was not sent and is back in its box', `«build it»: ${NEVER}`]], NEVER],
  ] as const) {
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    at.says = says;
    left(over);
    const typed = at.typed.length;
    takeUp();
    takeUp();
    await wait(1000);
    assert.deepEqual([toasts(), kept()], [told, []]);
    assert.ok(at.typed.length <= typed + 1);
    const p = await draw(view());
    assert.deepEqual([box(p) !== '', p.text('composer-error')], [why !== null, why], 'and its page, opened later, has the words and why');
    await type(p, '');
    await p.close();
  }
  // Hers, and one of a session that is gone, whose box nobody can open.
  for (const [over, title] of [[{ box: 'lysica', session: 'l' }, 'Your message to Lysica was not sent and is back in its box'], [{ box: 'gone', session: 'gone' }, 'Your message to a session that is gone was not sent']] as const) {
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    hub.set(`/api/sessions/${over.session}/prompt`, (body) => { throw refusal(ASKS, 409, { mark: body.mark }); });
    left(over);
    takeUp();
    await wait(1000);
    assert.deepEqual(toasts(), [[title, `«build it»: ${ASKS}`]]);
  }
});

test('what is said while nobody looks at the page is still there as the owner comes back, for as long as it takes to read', async () => {
  for (const x of ui.get().toasts) ui.dismiss(x.id);
  at.says = () => { throw refusal(ASKS); };
  localStorage.setItem('fleet.sending', JSON.stringify(['build it', 'and test it'].map((text) => ({ mark: `unseen ${text}`, box: 's', session: 's', text, at: Date.now() }))));
  await seen(false);
  takeUp();
  await wait(43_000);
  const said = ['build it', 'and test it'].map((words) => ['Your message to api was not sent and is back in its box', `«${words}»: ${ASKS}`]);
  assert.deepEqual(toasts(), said);
  await seen(true);
  await wait(11_000);
  assert.deepEqual(toasts(), said, 'read from now on');
  await seen(false);
  await wait(60_000);
  await seen(true);
  await wait(11_000);
  assert.deepEqual(toasts(), said, 'they turned away before they had read it');
  await wait(2000);
  assert.deepEqual(toasts(), []);
  const p = await draw(view());
  assert.deepEqual(shows(p), ['build it\nand test it', false, null, ASKS]);
  await type(p, '');
  await p.close();
});

test('a page opened anew asks for nothing before the hub has told it which sessions there are, so that it can name the one it tells of', async () => {
  wsManager.stop();
  wsManager.start();
  await socket.opens(null);
  at.says = () => { throw refusal(ASKS); };
  localStorage.setItem('fleet.sending', JSON.stringify([{ mark: 'early', box: 's', session: 's', text: 'build it', at: Date.now() }]));
  takeUp();
  await wait(2000);
  assert.equal(at.asked.length, 0);
  await socket.says({ t: 'fleet', accounts: [], suggestions: [], ...fleet() });
  await wait(1000);
  assert.equal(toasts().at(-1)![0], 'Your message to api was not sent and is back in its box');
  const p = await draw(view());
  await type(p, '');
  await p.close();
});

test('the owner leaves the page of a session before what they sent there is refused: a toast says it and names the session, and its box has the words and why; a login\'s code is not shown again', async () => {
  for (const [s, quoted] of [[session(), '«build it»: '], [session({ role: 'login', state: 'gate', gate: 'login' }), '']] as const) {
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    await socket.opens(fleet(s));
    let refuse = () => {};
    hub.set('/api/sessions/s/prompt', (body) => new Promise((_, no) => { refuse = () => no(refusal(ASKS, 409, { mark: body.mark })); }));
    const p = await draw(view(s));
    await send(p, 'build it');
    await p.close();
    refuse();
    await wait(100);
    assert.deepEqual(toasts(), [['Your message to api was not sent and is back in its box', `${quoted}${ASKS}`]]);
    const again = await draw(view(s));
    assert.deepEqual(shows(again), ['build it', false, null, ASKS]);
    await type(again, '');
    assert.deepEqual(shows(again), ['', false, null, null]);
    await again.close();
  }
});

test('a page opened anew takes up what the one before it sent and never heard of, once; another tab that hears it first says it alone', async () => {
  const one = { mark: 'm', box: 's', session: 's', text: 'build it', at: Date.now() };
  for (const [says, shown] of [[() => ({ accepted: true }), ['', false, null, null]], [() => ({ accepted: false, queued: true }), ['', false, null, null]], [nobodyKnows, ['build it', false, null, NOBODY]], [() => { throw refusal('It asks for a permission: answer that first'); }, ['build it', false, null, 'It asks for a permission: answer that first']]] as const) {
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
  // Both hear it at once: the tab that sent it says it.
  at.says = nobodyKnows;
  localStorage.setItem('fleet.sending', JSON.stringify([{ ...one, mark: 'both', at: Date.now() }]));
  const route = hub.get('/api/sessions/s/prompt')!, p = await draw(view());
  hub.set('/api/sessions/s/prompt', (body, query) => { setTimeout(() => localStorage.removeItem('fleet.sending'), 100); return route(body, query); });
  await wait(3000);
  assert.deepEqual([shows(p), toasts().filter(([title]) => title!.includes('may have arrived'))], [['', false, null, null], []]);
  await p.close();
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
    assert.deepEqual([shows(p), at.typed.length, Number(at.asked.at(-1)!.age) >= 1_200_000], [shown, typed, true], lost);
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
