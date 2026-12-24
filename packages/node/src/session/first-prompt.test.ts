// When a spawn's first prompt goes in, and what is said of one that did not: on a PTY that is none, the test draws the screens. As the owner's Fleet
// had it on 2026-12-24: a worker that stood at its folder's question for four minutes, then at a second one, and never got its task.
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS, SHELL_MODE } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { test } from './clock.testkit.ts';
import { typeFirst } from './first-prompt.ts';
import { answer, asks, bash, BOX, menu, read, rule, runs, typed, until, type Typed } from './typed.testkit.ts';

const TRUST = ' Accessing workspace:\r\n\r\n /w\r\n\r\n Quick safety check: Is this a project you created or one you trust?\r\n\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n\r\n Enter to confirm · Esc to cancel';
/** A question that no hook tells of and whose options bear no number, as the owner's second one stood there: which it was is not known. */
const OFFER = `${rule}\r\n Something new in this version\r\n\r\n ❯ Not now\r\n   Turn it on\r\n\r\n enter to confirm · esc to cancel`;
/** The box as 2.1.358 draws it where it shows the terminal's own cursor: its hint dim to the last letter, the cursor on the first. */
const HINTED = `\x1b[?25h${BOX.replace('❯ ', '❯\u00a0\x1b[2mTry "how does <filepath> work?"\x1b[22m')}\x1b[2;3H`;
const WORDS = BOX.replace('❯ ', '❯ and then the');
const HAS_WORDS = 'It has words in its prompt box that are not part of this: they have to be sent or cleared first, in its terminal';
const MINUTE = 60_000, TASK = 'build the login page';

const said = (w: Typed) => w.events.filter((e) => e.kind.startsWith('session.initial-prompt')).map((e) => [e.kind.slice('session.initial-prompt'.length), e.data.reason ?? e.data.accepted]);
const IN = [bracketedPaste(TASK), KEYS.enter];
const draws = async (w: Typed, screen: string) => { w.draw(screen); await read(w); };

for (const hers of [true, false]) {
  test(`the time at a question costs a first prompt nothing, however long it stands and whatever question comes next: it goes in once the box is there (${hers ? 'hers' : 'the owner\'s'})`, async (t) => {
    const w = typed(t, true), sent = w.s.promptWhenReady(TASK, hers);
    await draws(w, TRUST);
    await sleep(6 * MINUTE);
    w.hook('SessionStart');
    await draws(w, OFFER); // the state is idle until it has stood there for five seconds
    await sleep(2000);
    assert.deepEqual([w.s.info.state, w.written, said(w)], ['idle', [], []]);
    await sleep(6 * MINUTE);
    assert.deepEqual([w.s.info.state, w.written, said(w)], ['gate', [], []]);
    await draws(w, HINTED);
    await sent;
    assert.deepEqual([w.written, said(w)], [IN, [['', true]]]);
  });
}

test('the same at a permission, and only the rest of the time is counted, all of it together', async (t) => {
  const w = typed(t, true);
  w.hook('SessionStart');
  await draws(w, WORDS);
  const sent = w.s.promptWhenReady(TASK, true, 10_000), from = performance.now();
  await sleep(4000);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  await sleep(30_000);
  await answer(w, 3);
  w.hook('Stop');
  await draws(w, WORDS);
  await sleep(3000);
  assert.deepEqual(said(w), []);
  await sent;
  assert.ok(performance.now() - from > 38_000 && performance.now() - from < 43_000, `${performance.now() - from}`);
  assert.deepEqual(said(w), [['.skipped', HAS_WORDS]]);
});

test('a first prompt that is given up says what kept it out: «never became idle» only of a session that was not', async (t) => {
  const way = async (screen: string, then?: (w: Typed) => void) => {
    const w = typed(t);
    if (screen) await draws(w, screen);
    then?.(w);
    await w.s.promptWhenReady(TASK, true, 5000);
    assert.deepEqual(w.written, []);
    const [[kind, why]] = said(w);
    assert.equal(kind, '.skipped');
    assert.deepEqual(w.s.info.firstPrompt, { text: TASK, why }, 'and the session itself says so, with its words');
    return why;
  };
  assert.equal(await way(WORDS), HAS_WORDS);
  assert.equal(await way(' Security notes:\r\n\r\n Press Enter to continue'), 'It shows no prompt box that Fleet can see');
  assert.equal(await way(BOX.replace('❯', '!')), SHELL_MODE);
  assert.equal(await way(BOX, (w) => { w.hook('UserPromptSubmit', { prompt: 'go' }); }), 'it did not come to its prompt in time');
  const works = typed(t), sent = works.s.promptWhenReady(TASK, true, 5000);
  await sleep(100);
  works.hook('UserPromptSubmit', { prompt: 'go' });
  await sent;
  assert.deepEqual(said(works), [['.skipped', 'It is at work on something else']]);
  const starts = typed(t);
  starts.s.set({ state: 'spawning' });
  await starts.s.promptWhenReady(TASK, true, 5000);
  assert.deepEqual(said(starts), [['.skipped', 'it did not come to its prompt in time']]);
});

test('once it was idle it has the whole time for its box, however long it took to start', async (t) => {
  const w = typed(t, true);
  w.s.set({ state: 'spawning' });
  const sent = w.s.promptWhenReady(TASK, true, 10_000);
  await sleep(8000);
  w.hook('SessionStart');
  await draws(w, WORDS);
  await sleep(8000);
  assert.deepEqual(said(w), []);
  await draws(w, BOX);
  await sent;
  assert.deepEqual([w.written, said(w)], [IN, [['', true]]]);
});

test('keys of the owner\'s in the moment it was to go in only delay hers: it waits for a prompt box with no words in it', async (t) => {
  const w = typed(t, true);
  await draws(w, BOX);
  const sent = w.s.promptWhenReady(TASK, true, 60_000);
  await sleep(100);
  w.s.write('x', { human: true });
  await draws(w, WORDS);
  await sleep(20_000);
  assert.deepEqual([w.written, said(w)], [['x'], []]);
  await draws(w, BOX);
  await sent;
  assert.deepEqual([w.written.slice(1), said(w)], [IN, [['', true]]]);
});

test('one of the owner\'s own that was refused with nothing typed is tried again only at a prompt box with no words in it, and given up with why once its time is over', async () => {
  const tries: string[] = [], events: unknown[] = [];
  let words = false;
  const s = { ready: (again: boolean) => !again || !words, asks: () => false, idle: () => true, keptOut: () => null, over: () => false, claude: () => 1, moved: () => false,
    wait: async (until: () => boolean, ms: number) => { const end = performance.now() + ms; while (!until() && performance.now() < end) await sleep(20); return until(); },
    type: async () => { tries.push(words ? 'words' : 'empty'); words = true; setTimeout(() => { words = false; }, 5000); throw new Error('typing into its terminal is already under way'); },
    event: (_: string, data: Record<string, unknown>) => { events.push(data); } };
  const from = performance.now();
  assert.equal(await typeFirst(s, 12_000), 'typing into its terminal is already under way');
  assert.deepEqual([tries, events], [['empty', 'empty', 'empty'], [{ reason: 'typing into its terminal is already under way' }]]);
  assert.ok(performance.now() - from >= 12_000);
});

test('what a session says of its first prompt: that it waits, then why it did not go in, until it takes those words: the ones that stood in its prompt box, sent, are not them', async (t) => {
  const w = typed(t), first = () => w.s.info.firstPrompt ?? null, takes = (prompt: string) => { w.hook('UserPromptSubmit', { prompt }); w.hook('Stop', {}); };
  await draws(w, WORDS);
  const sent = w.s.promptWhenReady(TASK, true, 5000);
  assert.deepEqual(first(), { text: TASK, why: null });
  takes('and then the tests');
  assert.deepEqual(first(), { text: TASK, why: null });
  await sent;
  const why = HAS_WORDS;
  for (const other of ['[Fleet] Release b0b0 is live.', 'delete the old branch']) {
    assert.deepEqual(first(), { text: TASK, why });
    takes(other);
  }
  assert.deepEqual(first(), { text: TASK, why });
  takes(`${TASK}\nand the logout`);
  assert.equal(first(), null);

  const goes = typed(t, true);
  await draws(goes, BOX);
  await goes.s.promptWhenReady(TASK, true);
  assert.deepEqual([goes.s.info.firstPrompt ?? null, said(goes)], [null, [['', true]]]);

  const ends = typed(t);
  ends.s.set({ state: 'spawning' });
  const given = ends.s.promptWhenReady(TASK, true);
  await ends.s.stop();
  await given;
  assert.deepEqual(ends.s.info.firstPrompt, { text: TASK, why: 'its session was stopped, or ended, before it went in' });
  await until(() => ends.s.info.state === 'exited');
});
