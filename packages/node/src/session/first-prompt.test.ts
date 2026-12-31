// When a spawn's first prompt goes in, and what is said of one that did not: on a PTY that is none, the test draws the screens. As the owner's Fleet
// had it on 2026-12-24: a worker that stood at its folder's question for four minutes, then at a second one, and never got its task.
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS, SHELL_MODE } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { test } from './clock.testkit.ts';
import { typeFirst } from './first-prompt.ts';
import { answer, asks, bash, BOX, dialog, menu, pasted, read, rule, runs, typed, until, type Typed } from './typed.testkit.ts';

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
  for (const [message, why] of [["You've hit your weekly limit", 'Its account is out of usage'], ["Claude Code isn't included in your plan", 'Claude Code refuses its account, whose plan has ended or is unpaid']]) {
    const stopped = typed(t), given = stopped.s.promptWhenReady(TASK, true, 5000);
    await sleep(100);
    stopped.s.set({ state: 'limited', limitHit: { at: '2026-01-01T12:00:00Z', message } });
    await given;
    assert.deepEqual(said(stopped), [['.skipped', why]]);
  }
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
  const s = { ready: (again: boolean) => !again || !words, asks: () => false, idle: () => true, keptOut: () => null, over: () => false, claude: () => 1, moved: () => false, again: () => {}, taken: () => false, lost: () => null, rests: () => true,
    wait: async (until: () => boolean, ms: number) => { const end = performance.now() + ms; while (!until() && performance.now() < end) await sleep(20); return until(); },
    type: async () => { tries.push(words ? 'words' : 'empty'); words = true; setTimeout(() => { words = false; }, 5000); throw new Error('typing into its terminal is already under way'); },
    event: (_: string, data: Record<string, unknown>) => { events.push(data); } };
  const from = performance.now();
  assert.deepEqual(await typeFirst(s, 12_000), { why: 'typing into its terminal is already under way' });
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

/** Another claude takes its place, on another account, as the node's handoff does it. */
const moves = async (w: Typed) => { w.s.handingOff = true; await w.s.stop({ replacing: true }); await sleep(1000); w.s.start(true); w.s.handingOff = false; };
const NEXT = dialog('Turn it on?', 'Something new in this version'), waits = { text: TASK, why: null };
const UNHEARD = 'it was typed there, and nothing said that it was taken: its terminal shows whether it was';

test('one that was typed as a second question opened before its Enter is not lost: it goes in once that is answered, a handoff has it typed again on the new account, and else it is given up with why', async (t) => {
  /** At its box, typed its first prompt, whose Enter waits behind a question that opened just then. */
  const held = async () => {
    const w = typed(t, true);
    await draws(w, BOX);
    const sent = w.s.promptWhenReady(TASK, true), done = { it: false };
    void sent.then(() => { done.it = true; });
    await pasted(w);
    await draws(w, NEXT);
    await sleep(20_000);
    assert.deepEqual([w.written, said(w), w.s.info.firstPrompt, done.it], [IN.slice(0, 1), [], waits, false], 'it still waits, and nobody is told that it went in');
    return { w, sent };
  };
  const ends = async (how: (w: Typed) => unknown) => {
    const { w, sent } = await held();
    await how(w);
    await sent;
    return [w.written, said(w), w.s.info.firstPrompt ?? null];
  };
  const lost = 'its session was stopped, or ended, before anything said that it was taken', unseen = 'its prompt box was not seen again for 10 minutes';
  assert.deepEqual(await ends((w) => { w.draw(BOX.replace('❯ ', `❯ ${TASK}`)); }), [IN, [['', true]], null]);
  assert.deepEqual(await ends(async (w) => { await moves(w); w.hook('SessionStart'); w.draw(BOX); }), [[...IN.slice(0, 1), ...IN], [['', true]], null]);
  assert.deepEqual(await ends((w) => w.s.stop()), [IN.slice(0, 1), [['.skipped', lost]], { text: TASK, why: lost }]);
  assert.deepEqual(await ends((w) => { w.s.pty!.kill(); }), [IN.slice(0, 1), [['.skipped', lost]], { text: TASK, why: lost }]);
  assert.deepEqual(await ends((w) => { w.draw('a screen Fleet does not know'); }), [IN.slice(0, 1), [['.skipped', unseen]], { text: TASK, why: unseen }]);

  // Its node ends: the next one says that it did not go in (daemon.ts), so this one says nothing.
  const { w } = await held();
  await w.s.stop({ replacing: true });
  await sleep(MINUTE);
  assert.deepEqual([said(w), w.s.info.firstPrompt], [[], waits]);
});

test('one whose Enter was pressed with nothing to say that it was taken is said to be just that, not that it waits; the hub is not told to send it again, as it may be in; and a word that comes late settles it', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  await w.s.promptWhenReady(TASK, true);
  assert.deepEqual([w.written[0], said(w), w.s.info.firstPrompt], [IN[0], [['', false]], { text: TASK, why: UNHEARD, unsure: true }]);
  w.hook('UserPromptSubmit', { prompt: TASK });
  assert.equal(w.s.info.firstPrompt, null);

  // Behind another prompt's turn it waits in Claude Code's queue, as long as that takes.
  const works = typed(t);
  await draws(works, BOX);
  const sent = works.s.promptWhenReady(TASK, false);
  await pasted(works);
  works.hook('UserPromptSubmit', { prompt: 'something else' });
  await sleep(6 * MINUTE);
  assert.deepEqual([said(works), works.s.info.firstPrompt], [[], waits]);
  works.hook('Stop');
  await sleep(500);
  works.hook('UserPromptSubmit', { prompt: TASK });
  await sent;
  assert.deepEqual([works.written, said(works), works.s.info.firstPrompt], [IN, [['', true]], null]);
});

test('a session that took those very words by another hand while they waited has its first prompt: they are not typed again, and nothing is said of it, however long that turn takes', async (t) => {
  for (const turn of [1000, 6 * MINUTE]) {
    const w = typed(t, true);
    await draws(w, WORDS);
    const sent = w.s.promptWhenReady(TASK, true, 5000);
    await sleep(2000);
    w.hook('UserPromptSubmit', { prompt: `and then the tests, ${TASK}` });
    await sleep(turn);
    w.hook('Stop');
    await draws(w, BOX);
    await sent;
    await sleep(MINUTE);
    assert.deepEqual([w.written, said(w), w.s.info.firstPrompt], [[], [], null], `${turn}`);
  }
});

test('its words are known again as they were typed, without the control characters that a paste leaves out; and only whole: the letters of a short one in another prompt are not it', async (t) => {
  const w = typed(t, true);
  await draws(w, BOX);
  await w.s.promptWhenReady('fix this: \x1b[31merror\x1b[0m in app.ts', true);
  assert.deepEqual([said(w), w.s.info.firstPrompt], [[['', true]], null]);
  // Given up, and sent by the owner from its page: the paste leaves the same out.
  const later = typed(t);
  await draws(later, WORDS);
  await later.s.promptWhenReady('fix this: \x1b[31merror\x1b[0m in app.ts', true, 5000);
  later.hook('UserPromptSubmit', { prompt: 'fix this: [31merror[0m in app.ts' });
  assert.equal(later.s.info.firstPrompt, null);

  const short = typed(t);
  await draws(short, WORDS);
  await short.s.promptWhenReady('go', true, 5000);
  short.hook('UserPromptSubmit', { prompt: 'open the google page' });
  assert.deepEqual(short.s.info.firstPrompt, { text: 'go', why: HAS_WORDS });
  short.hook('UserPromptSubmit', { prompt: 'yes, go' });
  assert.equal(short.s.info.firstPrompt, null);

  // Keys of the owner's right before its Enter join its last word: it is in all the same, also where that Enter waited behind a question.
  for (const asked of [false, true]) {
    const glued = typed(t);
    await draws(glued, BOX);
    const sent = glued.s.promptWhenReady(TASK, false);
    await pasted(glued);
    if (asked) { await draws(glued, NEXT); await sleep(3000); }
    glued.s.write('s', { human: true });
    if (asked) await draws(glued, BOX.replace('❯ ', `❯ ${TASK}s`));
    await until(() => glued.enters() > 0);
    glued.hook('UserPromptSubmit', { prompt: `${TASK}s` });
    await sent;
    assert.deepEqual([said(glued), glued.s.info.firstPrompt], [[['', true]], null], String(asked));
  }
});

test('a handoff while it still waits gives it its whole time again with the claude that takes the place, and what it says then is of that one', async (t) => {
  const waiting = async () => {
    const w = typed(t, true);
    await draws(w, WORDS);
    const sent = w.s.promptWhenReady(TASK, true, 5000);
    await sleep(4000);
    await moves(w);
    return { w, sent, from: performance.now() };
  };
  const late = await waiting();
  await sleep(4000); // it starts
  late.w.hook('SessionStart');
  await draws(late.w, WORDS);
  await sleep(4000);
  assert.deepEqual(said(late.w), []);
  await draws(late.w, BOX);
  await late.sent;
  assert.deepEqual([late.w.written, said(late.w)], [IN, [['', true]]]);

  const never = await waiting();
  await never.sent;
  assert.deepEqual(said(never.w), [['.skipped', 'it did not come to its prompt in time']]);
  assert.ok(performance.now() - never.from >= 5000, `${performance.now() - never.from}`);

  // However long the handoff itself takes, it is not counted; refused, the claude that stays has it.
  const slow = typed(t, true);
  await draws(slow, WORDS);
  const sent = slow.s.promptWhenReady(TASK, true, 5000);
  slow.s.handingOff = true;
  await sleep(20_000);
  assert.deepEqual(said(slow), []);
  await draws(slow, BOX);
  await sleep(2000);
  assert.deepEqual(slow.written, []);
  slow.s.handingOff = false;
  const over = performance.now();
  await sent;
  assert.deepEqual([slow.written, said(slow)], [IN, [['', true]]]);
  assert.ok(performance.now() - over < 2000, 'at once');

  // Refused once that claude had taken it: it has it, and is typed it no second time.
  const stays = typed(t);
  await draws(stays, BOX);
  const kept = stays.s.promptWhenReady(TASK, true);
  await until(() => stays.enters() > 0);
  stays.s.handingOff = true;
  stays.hook('UserPromptSubmit', { prompt: TASK });
  await sleep(2000);
  assert.deepEqual(said(stays), [], 'not yet: a claude that goes away takes it with it');
  stays.hook('Stop');
  stays.s.handingOff = false;
  await kept;
  assert.deepEqual([stays.written, said(stays), stays.s.info.firstPrompt], [IN, [['', true]], null]);

  // Refused with nothing to say whether that claude took it, and stopped before it went in again: it may have been taken.
  const ends = typed(t);
  await draws(ends, BOX);
  const given = ends.s.promptWhenReady(TASK, true);
  await until(() => ends.enters() > 0);
  ends.s.handingOff = true;
  await draws(ends, WORDS);
  ends.s.handingOff = false;
  await sleep(1000);
  await ends.s.stop();
  await given;
  assert.deepEqual([ends.written, said(ends)], [IN, [['.skipped', 'its session was stopped, or ended, before anything said that it was taken']]]);
});
