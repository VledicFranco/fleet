// Images alone that wait one behind the other for Claude's turn: the page says that the last one waits until Claude has read that one, not one before it.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { wsManager } from '../data/index.ts';
import { draw, hubSocket, newPage, refusal, takesPrompts, wait, type Drawn } from '../page.testkit.ts';
import { NODE, pick, png, session, stands, takesPictures, view } from './pictures.testkit.ts';

const QUEUED = 'Sent. Claude is working and reads it when it is done.';
let socket: ReturnType<typeof hubSocket>;
beforeEach(async () => { newPage(); socket = hubSocket(); await wait(10); wsManager.start(); });
afterEach(() => wsManager.stop());

/** A session at work, whose page sends images alone. `reads`: a prompt goes in, by its event and as its session's last; `event`: false where the page never hears of the event. */
async function working(id: string, last = 'build it') {
  const at = takesPrompts(id);
  at.says = () => ({ accepted: false, queued: true });
  takesPictures(id);
  let n = 0, state = 'busy';
  const now = () => session(id, { state, lastPrompt: last }), opens = (events: object[] = []) => socket.opens({ nodes: [NODE], sessions: [now()], events });
  await opens();
  const p = await draw(view(now())), shows = async () => { await socket.says({ t: 'session', session: now() }); await p.show(view(now())); };
  return {
    p, at, said: () => p.text('composer-sent'),
    send: async (...images: number[]) => { await pick(p, ...images.map((i) => png(i))); await stands(); await p.tap('composer-send'); await wait(50); },
    words: (value: string) => p.fire('composer', 'onChange', { target: { value } }),
    reads: async (prompt: string, event = true) => {
      last = prompt;
      if (event) await socket.says({ t: 'event', event: { id: ++n, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: id, data: { prompt: prompt.slice(0, 2000) } } });
      await shows();
    },
    is: async (to: string) => { state = to; await shows(); },
    /** The page connects anew, and hears of none of the events it missed. */
    anew: async () => { await socket.gone(); await wait(3000); await opens(); await p.show(view(now())); },
  };
}
const ends = async (p: Drawn) => { await p.close(); };

test('three images alone in a row while Claude works: that the last one waits is said until that one is read, not as the ones before it are', async () => {
  const s = await working('l1');
  await s.send(1);
  await s.send(2, 3);
  await s.send(4);
  const said: Array<string | null> = [s.said()];
  for (const prompt of ['[Image #1]', 'words that somebody typed', '[Image #2] [Image #3]', '[Image #4]']) { await s.reads(prompt); said.push(s.said()); }
  assert.deepEqual(said, [QUEUED, QUEUED, QUEUED, QUEUED, null]);
  // One right after the other: the page hears that a prompt went in a moment before its session says that it is its last, which is the one before until then.
  for (const i of [10, 11, 12]) await s.send(i);
  said.length = 0;
  for (const i of [10, 11, 12]) { await s.reads(`[Image #${i}]`); said.push(s.said()); }
  assert.deepEqual(said, [QUEUED, QUEUED, null]);
  // Behind one with many words, of which an event has the beginning: its image counts once.
  const words = 'so long '.repeat(300);
  await s.words(words);
  await s.send(7);
  await s.send(8);
  await s.reads(`[Image #5]\n${words}`);
  assert.equal(s.said(), QUEUED);
  await s.reads('[Image #6]');
  assert.equal(s.said(), null);
  // Two that went in as one prompt.
  await s.send(5);
  await s.send(6);
  await s.reads('[Image #7]\n[Image #8]');
  assert.equal(s.said(), null);
  await ends(s.p);
});

test('one sent as another is being read waits for no more than itself; so does one after the session was done, whatever became of those before', async () => {
  const s = await working('l2');
  await s.send(1);
  await s.reads('[Image #1]');
  await s.send(2);
  assert.equal(s.said(), QUEUED);
  await s.reads('[Image #2]');
  assert.equal(s.said(), null);
  await s.send(3); // a Stop takes this one away: nothing tells of it but that the session is done
  await s.is('idle');
  await wait(5000);
  assert.equal(s.said(), null);
  await s.send(5);
  assert.equal(s.said(), QUEUED);
  await s.reads('[Image #5]');
  assert.equal(s.said(), null, 'sent to a session that was done, it is behind none');
  await ends(s.p);
});

test('one that was not taken stands in nobody\'s way: refused, or typed with nothing that says it was read', async () => {
  const s = await working('l3');
  for (const [i, says] of [[1, () => { throw refusal('It asks for a permission: answer that first', 409); }], [2, () => ({ accepted: false, reason: 'the images may stand in the box' })]] as Array<[number, () => object]>) {
    const { says: takes } = s.at;
    s.at.says = says as typeof takes;
    await s.send(i);
    s.at.says = takes;
    if (s.p.text('pictures') !== null) { await stands(); await s.p.tap('picture-remove'); }
    await s.send(10 + i);
    assert.equal(s.said(), QUEUED);
    await s.reads(`[Image #${i}]`);
    assert.equal(s.said(), null);
  }
  await ends(s.p);
});

test('what the page heard of counts also once it has no event of it any more; of what it missed the last prompt counts, once', async () => {
  const s = await working('l4');
  await s.send(1);
  await s.send(2);
  await s.reads('[Image #1]');
  await s.anew();
  assert.equal(s.said(), QUEUED, 'the first alone');
  await s.reads('[Image #2]', false);
  assert.equal(s.said(), null, 'no event told of it');
  await ends(s.p);
  // A page that was opened after a prompt of images, and has no event of that.
  const late = await working('l5', '[Image #9]');
  await late.send(5);
  assert.equal(late.said(), QUEUED, 'that one was read before');
  await late.reads('[Image #10]');
  assert.equal(late.said(), null);
  await ends(late.p);
});
