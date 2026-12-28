// The owner's words and the supervisor's never go in as one (F12, ADR-029): what somebody typed into a session's prompt box, half a sentence or a letter,
// holds back all that is hers until it was sent or cleared there. Against Claude Code as far as its prompt box goes (box.testkit.ts), which writes down each
// prompt it took, so two that went in as one are seen.
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { BOX_HAS_WORDS, BOX_NOT_DRAWN } from '@fleet/claude';
import { sleep } from '../util.ts';
import { claude } from './box.testkit.ts';
import { test } from './clock.testkit.ts';
import { Hers, type HersSession } from './hers.ts';
import { bash, BOX, holds, read, typed, until } from './typed.testkit.ts';

const HALF = 'delete the old backups but not';
const HAS_WORDS = /^It has words in its prompt box that are not part of this/;
const STANDS = /^somebody typed into its prompt box before anything said that it was taken: what stands there now has to be sent or cleared, in its terminal$/;
type Claude = ReturnType<typeof claude>;
const refused = (p: Promise<unknown>, why = HAS_WORDS) => assert.rejects(p, (e: Error) => { assert.match(e.message, why); return true; });
const prompt = (c: Claude, text: string) => c.s.submit(text, { hers: true, wait: false });
/** Over once a moment passed: a call of hers in the same ms would be one the owner's keys came beside while it waited, which is refused for that. */
const owner = (c: Claude, keys: string) => { c.s.write(keys, { human: true }); return sleep(5); };
const taken = (c: Claude, n: number) => until(() => c.prompts.length >= n, 6000);
/** Its screen shows these words, or no more: what is typed next is judged by it. */
const shown = async (c: Claude, words: string, is = true) => { while ((await c.s.screen()).includes(words) !== is) await sleep(5); };
const unsent = (c: Claude) => c.events.filter((e) => e.kind === 'session.submit.undelivered').map((e) => (e.data as { reason: string }).reason);

test('F12: half a sentence of the owner\'s in the prompt box is never sent together with the supervisor\'s: neither her prompt nor her keys go in, nor do they clear it; once the owner sent it, hers goes in alone', async (t) => {
  const c = claude(t);
  await c.idle();
  await owner(c, HALF);
  await refused(prompt(c, 'run the tests'));
  for (const keys of [`run the tests${KEYS.enter}`, 'x', KEYS['ctrl-c'], KEYS.backspace]) await refused(c.s.hers.type(keys));
  assert.deepEqual([c.written, c.prompts], [[HALF], []]);
  await owner(c, ' the last one');
  await sleep(100);
  await owner(c, KEYS.enter);
  await taken(c, 1);
  await prompt(c, 'run the tests');
  await taken(c, 2);
  await c.idle();
  await c.s.hers.type('and lint');
  assert.deepEqual([c.prompts, c.written.at(-1)], [[`${HALF} the last one`, 'run the tests'], 'and lint']);
});

test('F12: words of her own that stand there are hers to go on with, typed as keys or a prompt whose Enter was lost; not once somebody else typed among them', async (t) => {
  const [keys, lost] = [claude(t), claude(t)];
  await Promise.all([keys.idle(), lost.idle()]);
  await keys.s.hers.type('run ');
  await keys.s.hers.type('the tests');
  await owner(keys, '!');
  await refused(keys.s.hers.type(' now'));
  await refused(prompt(keys, 'now'));
  assert.deepEqual(keys.written, ['run ', 'the tests', '!']);
  // As if her prompt stood there still, its Enter lost: Claude Code draws it in the box, and the box is read off the screen alone.
  const sent = prompt(lost, 'run the');
  await until(() => lost.written.includes(KEYS.enter));
  lost.shows('❯ run the« »');
  await sent;
  await lost.s.hers.type(' tests');
  assert.equal(lost.written.at(-1), ' tests');
});

test('F12: words that an Esc or a ctrl-c brings back into the box, such as a message of the owner\'s that waited in Claude Code\'s queue, are not taken for hers, whoever pressed it; hers typed over a hint Fleet does not know are', async (t) => {
  const [stopped, cut, hint, rest] = [claude(t), claude(t, { queue: true }), claude(t), claude(t)];
  await Promise.all([stopped, cut, hint, rest].map((c) => c.idle()));
  const back = async (c: Claude) => { await sleep(400); c.shows(`❯ ${HALF}« »`); };
  await prompt(stopped, 'run the tests');
  await taken(stopped, 1);
  stopped.s.interrupt();
  // The owner's message waits while a turn runs, and her ctrl-c stops that turn. (That real Claude Code then puts it back into the box, as it does on Esc, was not tried.)
  cut.turn('a report');
  await owner(cut, HALF);
  await sleep(40);
  await owner(cut, KEYS.enter);
  await until(() => cut.queued().length > 0);
  await cut.s.hers.type(KEYS['ctrl-c']);
  // Hers is in, and nothing stands in the box: what comes back there behind an Esc of hers is what was sent before, by whoever.
  await prompt(rest, 'run the tests');
  await shown(rest, 'run the tests', false);
  await rest.s.hers.type(KEYS.esc);
  hint.shows('❯ «f»‡ix the failing test‡');
  await hint.s.hers.type('run ');
  await Promise.all([back(stopped), back(cut), back(rest)]);
  await refused(prompt(rest, 'and lint'));
  await refused(prompt(stopped, 'and lint'));
  await refused(prompt(cut, 'run the tests'));
  await refused(cut.s.hers.type(` now${KEYS.enter}`));
  await hint.s.hers.type('the tests');
  assert.deepEqual([stopped.written.at(-1), cut.written, hint.written], [KEYS.esc, [HALF, KEYS.enter, KEYS['ctrl-c']], ['run ', 'the tests']]);
});

test('F12: at rest no key she has at the prompt box locks her out of it: up and down, whose words she could neither send nor take away, are not typed at all, an Esc behind words of hers leaves them hers, and a ctrl-c leaves an empty box, which is hers again; at work an Esc stops the turn, and what stands there then is nobody\'s known', async (t) => {
  const [c, cut, works] = [claude(t), claude(t), claude(t, { queue: true })];
  await Promise.all([c, cut, works].map((x) => x.idle()));
  works.turn('a report');
  await Promise.all([cut, works].map(async (x) => {
    await x.s.hers.type('/mod');
    await shown(x, '/mod');
    await x.s.hers.type(KEYS.esc);
  }));
  await Promise.all([
    (async () => { for (const keys of [KEYS.backspace, 'x', KEYS['ctrl-c']]) await cut.s.hers.type(keys); })(),
    refused(works.s.hers.type('x')),
  ]);
  assert.deepEqual([cut.written, works.written], [['/mod', KEYS.esc, KEYS.backspace, 'x', KEYS['ctrl-c']], ['/mod', KEYS.esc]]);
  for (const keys of [KEYS.up, KEYS.down, `x${KEYS.up}`]) await refused(c.s.hers.type(keys), /^It is at its prompt, where up and down bring back/);
  assert.deepEqual(c.written, []);
  await c.s.hers.type('run the wrong thing');
  await c.s.hers.type(KEYS['ctrl-c']);
  await sleep(5);
  await prompt(c, 'run the tests');
  await taken(c, 1);
  assert.deepEqual(c.prompts, ['run the tests']);
});

test('F12: where the owner types into the box between a prompt of hers and its Enter, that Enter is not pressed, nor one held for a question: both stand there for the owner to send or clear, and the timeline says so', async (t) => {
  const [works, held] = [claude(t, { queue: true, echoMs: 900 }), claude(t)];
  await Promise.all([works.idle(), held.idle()]);
  // At work her Enter waits until the box shows her words: the owner types meanwhile.
  works.turn('a report');
  const sent = prompt(works, 'run the tests');
  await until(() => works.written.length > 0);
  await sleep(400);
  await owner(works, 'wait');
  assert.deepEqual(await sent, { accepted: false, reason: unsent(works)[0] }, 'whoever sent it is told why');
  // A question opens before her Enter; the owner answers it in the terminal, and types into the box as soon as they see it, before the node looks at its screen again.
  held.whenPasted(() => held.asks({ tool_name: 'Bash', tool_input: { command: 'ls' } }));
  held.whenAnswered(() => setTimeout(() => owner(held, 'wait'), 30));
  assert.deepEqual(await prompt(held, 'run the tests'), { accepted: false, queued: true });
  await until(() => held.s.lastClass?.menu === true);
  await owner(held, '1');
  await until(() => unsent(held).length > 0, 4000);
  for (const c of [works, held]) {
    assert.deepEqual([c.written.filter((w) => w === KEYS.enter), c.prompts.filter((p) => p !== 'a report')], [[], []]);
    assert.match(unsent(c).join('|'), STANDS);
  }
  assert.equal(works.written[0], bracketedPaste('run the tests'));
});

test('F12: a spawn\'s first prompt of hers behind which the owner typed before it went in, or that was not typed as they had, is said not sent, with why: so the hub tells a task at work again, and the timeline does not say it was sent', async (t) => {
  const [behind, before, held] = [claude(t), claude(t), claude(t)], first = (c: Claude) => c.events.filter((e) => e.kind.startsWith('session.initial-prompt')).map((e) => [e.kind, (e.data as { reason?: string }).reason ?? '']);
  await Promise.all([behind.idle(), before.idle(), held.idle()]);
  await Promise.all([
    (async () => {
      const sent = behind.s.promptWhenReady('run the tests', true);
      await until(() => behind.written.length > 0);
      await owner(behind, ' wait');
      await sent;
      assert.deepEqual([first(behind), behind.written], [[['session.initial-prompt.skipped', unsent(behind)[0]]], [bracketedPaste('run the tests'), ' wait']]);
      assert.match(unsent(behind).join('|'), STANDS);
    })(),
    (async () => {
      const sent = before.s.promptWhenReady('run the tests', true, 5000);
      await sleep(100); // it is at its prompt, and the paste comes a moment later
      await owner(before, HALF);
      await sent;
      const [[kind, why]] = first(before);
      assert.deepEqual([kind, before.written], ['session.initial-prompt.skipped', [HALF]]);
      assert.match(why, HAS_WORDS);
    })(),
    // The same behind a question that opened before its Enter.
    (async () => {
      held.whenPasted(() => held.asks({ tool_name: 'Bash', tool_input: { command: 'ls' } }));
      held.whenAnswered(() => setTimeout(() => owner(held, 'wait'), 30));
      const sent = held.s.promptWhenReady('run the tests', true);
      await until(() => held.s.lastClass?.menu === true);
      await sleep(2600); // her words did not show: its Enter is held from here on
      await owner(held, '1');
      await sent;
      assert.deepEqual(first(held), [['session.initial-prompt.skipped', unsent(held)[0]]]);
      assert.match(unsent(held).join('|'), STANDS);
      assert.deepEqual(held.s.info.firstPrompt, { text: 'run the tests', why: unsent(held)[0] });
    })(),
  ]);
  assert.deepEqual([behind.prompts, before.prompts, held.prompts], [[], [], []]);
});

test('F12: that a key was typed there is what the node goes by, not what the box shows as her Enter is due: none is pressed where the owner\'s words show later than 2 s, nor in the middle of a frame', async (t) => {
  const [late, frame] = [claude(t, { echoMs: 2600 }), claude(t, { echoMs: 60 })];
  await Promise.all([late, frame].map(async (c) => {
    await c.idle();
    const sent = prompt(c, 'run the tests');
    await until(() => c.written.length > 0);
    await sleep(c === late ? 300 : 100);
    await owner(c, ' wait');
    if (c === frame) { await sleep(110); c.shows('\x1b[?2026h❯ run the tests wait« »'); }
    const { reason, ...told } = await sent;
    assert.deepEqual([told, c.written, c.prompts], [{ accepted: false }, [bracketedPaste('run the tests'), ' wait'], []]);
    assert.match(reason ?? '', STANDS);
    assert.deepEqual(unsent(c), [reason]);
  }));
});

test('F12: what the owner did with both is what is told: sent with an Enter of theirs, her words are in; cleared, they are not, and nothing stands there', async (t) => {
  const [both, cleared] = [claude(t), claude(t)];
  await Promise.all([both.idle(), cleared.idle()]);
  const theirs = async (c: Claude, last: string) => {
    const sent = prompt(c, 'run the tests');
    await until(() => c.written.length > 0);
    await owner(c, ' wait');
    await sleep(60);
    await owner(c, last);
    return sent;
  };
  const [was, gone] = await Promise.all([theirs(both, KEYS.enter), theirs(cleared, KEYS['ctrl-c'])]);
  assert.deepEqual([was, both.prompts, unsent(both), both.written.filter((w) => w === KEYS.enter).length], [{ accepted: true }, ['run the tests wait'], [], 1]);
  assert.deepEqual([gone, cleared.prompts, cleared.written.includes(KEYS.enter)], [{ accepted: false, reason: unsent(cleared)[0] }, [], false]);
  assert.match(unsent(cleared).join('|'), /^somebody typed into its prompt box before anything said that it was taken: that box is empty now[^|]*$/);
});

test('F12: at work, what the owner sent with an Enter of theirs waits in Claude Code\'s queue, hers with it: she is told queued, so that she does not order it twice, and the timeline says nothing; where they cleared hers first, or their Enter was a new line, she is told that nothing says it is in', async (t) => {
  const HERS = 'run the migration', enter = KEYS.enter, both = [`${HERS} please`], EMPTIED = /^somebody typed into its prompt box before anything said that it was taken: that box is empty now/;
  /** What the owner types behind hers, each so many ms after the one before; what waits in the queue then; and why she is told that it is not known to be in (null: it is queued). Shown 600 ms late, as a loaded machine does, a word is sent before it shows. */
  const cases: Array<{ what: string; echoMs?: number; keys: Array<[number, string]>; asks?: true; queue: string[]; why: RegExp | null }> = [
    { what: 'sent', echoMs: 60, keys: [[60, ' please'], [30, enter]], queue: both, why: null },
    { what: 'sent, shown late', keys: [[60, ' please'], [60, enter]], queue: both, why: null },
    { what: 'sent as hers stood there', echoMs: 60, keys: [[110, enter]], queue: [HERS], why: null },
    { what: 'sent, and the next sentence begun', keys: [[60, ' please'], [60, enter], [60, 'and tell'], [60, ' me']], queue: both, why: null },
    { what: 'sent, and a question opened behind it', keys: [[60, ' please'], [60, enter]], asks: true, queue: both, why: null },
    { what: 'cleared, and one of their own sent', keys: [[60, KEYS['ctrl-c']], [60, 'stop there'], [60, enter]], queue: ['stop there'], why: EMPTIED },
    { what: 'an Enter read together with the words before it, which is a new line', echoMs: 60, keys: [[60, ' please'], [0, enter]], queue: [], why: STANDS },
  ];
  await Promise.all(cases.map(async ({ what, echoMs = 600, keys, asks, queue, why }) => {
    const c = claude(t, { queue: true, echoMs });
    await c.idle();
    c.turn('a report');
    const sent = prompt(c, HERS);
    await until(() => c.written.length > 0);
    for (const [ms, k] of keys) { if (ms) await sleep(ms); c.s.write(k, { human: true }); }
    if (asks) { await until(() => c.queued().length > 0); c.asks(bash('ls')); }
    const { reason, ...told } = await sent;
    assert.deepEqual([told, c.queued(), unsent(c)], [{ accepted: false, ...(why ? {} : { queued: true }) }, queue, why ? [reason] : []], what);
    assert.match(reason ?? '', why ?? /^$/, what);
    assert.equal(c.written.filter((w) => w === enter).length, keys.filter(([, k]) => k === enter).length, `${what}: no Enter of hers`);
  }));
});

test('F12: whether an Enter of the owner\'s sent a prompt of hers is told by their keys and by the box as each of those came', () => {
  /** What she is told of a prompt of hers, behind which keys came: each with what the box showed as it came. */
  const after = (...keys: Array<[box: string | null, keys: string]>) => {
    let box: string | null = null;
    const h = new Hers({ notes: { box: () => box, inShell: () => false, under: () => undefined } } as unknown as HersSession);
    h.pasted(true);
    for (const [shown, k] of keys) { box = shown; h.typed(Date.now(), k); }
    return [h.alone, h.sentByThem];
  };
  const W = BOX_HAS_WORDS, { enter, backspace } = KEYS;
  assert.deepEqual(after(), [true, null]);
  assert.deepEqual(after([null, ' please'], [W, enter]), [false, 'sent']);
  assert.deepEqual(after([W, enter]), [false, 'sent']);
  assert.deepEqual(after([W, ' please'], [W, enter], [null, 'and'], [W, enter]), [false, 'went on']);
  assert.deepEqual(after([W, backspace], [W, backspace], [null, 'stop'], [W, enter]), [false, null], 'taken away, and a sentence of their own sent');
  assert.deepEqual(after([W, KEYS['ctrl-c']], [W, 'stop'], [W, enter]), [false, null], 'cleared, which does not show yet');
  assert.deepEqual(after([null, 'x'], [null, enter]), [false, 'sent'], 'a box that never showed hers says nothing of its end');
  assert.deepEqual(after([W, ` please${enter}`]), [false, null], 'read together: a new line');
  assert.deepEqual(after([BOX_NOT_DRAWN, enter]), [true, null], 'it went to a dialog');
});

test('F12: an Esc of hers leaves words of hers that stand there hers only where it stops nothing: no turn, by its hooks and by its screen, and no prompt of hers that waits for its Enter', () => {
  const W = BOX_HAS_WORDS, alone = ({ state = 'idle', open = false, busy = false, box = W, held = null }: { state?: string; open?: boolean; busy?: boolean; box?: string | null; held?: string | null } = {}) => {
    const h: Hers = new Hers({
      questions: () => ({ screen: { busy } }), info: () => ({ state }), works: () => state !== 'idle' || open, notes: { box: () => box, inShell: () => false, under: () => undefined, held: () => held }, write: (d: string) => h.typed(Date.now(), d),
    } as unknown as HersSession);
    h.pasted(true);
    void h.type(KEYS.esc);
    return h.alone;
  };
  assert.deepEqual([alone(), alone({ state: 'busy' }), alone({ open: true }), alone({ busy: true }), alone({ held: 'on its way' }), alone({ box: null })], [true, false, false, false, false, false]);
  assert.equal(alone({ box: BOX_NOT_DRAWN }), true, 'at a dialog it is the no, and changes nothing in the box');
});

test('F12: an Enter of hers that was held for a question is not said lost where the owner, once that was answered, sent both into the queue', async (t) => {
  const c = claude(t, { queue: true, echoMs: 60 });
  await c.idle();
  c.turn('a report');
  c.whenPasted(() => c.asks({ tool_name: 'Bash', tool_input: { command: 'ls' } }));
  c.whenAnswered(() => setTimeout(() => { c.s.write(' please', { human: true }); setTimeout(() => c.s.write(KEYS.enter, { human: true }), 40); }, 20));
  assert.deepEqual(await prompt(c, 'run the migration'), { accepted: false, queued: true });
  await until(() => c.s.lastClass?.menu === true);
  await owner(c, '1');
  await until(() => c.queued().length > 0);
  await sleep(4500); // longer than Fleet looks for what became of it
  assert.deepEqual([c.queued(), unsent(c), c.written.filter((w) => w === KEYS.enter).length], [['run the migration please'], [], 1]);
  c.endTurn();
  assert.deepEqual(c.prompts, ['a report', 'run the migration please']);
});

test('F12: nor where another prompt is sent while Fleet still looks for what became of it: that one waits its turn, or is refused, and its words are not taken for hers', async (t) => {
  await Promise.all([[0, false], [1000, false], [2500, false], [1000, true]].map(async ([ms, hers]) => {
    const c = claude(t, { queue: true, echoMs: 60 }), what = `${hers ? 'hers' : 'the page\'s'}, ${ms} ms later`;
    await c.idle();
    c.turn('a report');
    c.whenPasted(() => c.asks(bash('ls')));
    assert.deepEqual(await prompt(c, 'run the migration'), { accepted: false, queued: true });
    await until(() => c.s.lastClass?.menu === true);
    const sent = new Promise<void>((done) => c.whenAnswered(() => setTimeout(() => { c.s.write(' please', { human: true }); setTimeout(() => { c.s.write(KEYS.enter, { human: true }); done(); }, 40); }, 20)));
    await owner(c, '1');
    await sent;
    await sleep(ms as number);
    if (hers) await refused(prompt(c, 'and lint'), /already under way/);
    else await c.s.submit('and lint');
    await sleep(4500); // longer than Fleet looks for what became of either
    assert.deepEqual([unsent(c), c.queued()], [[], ['run the migration please', ...(hers ? [] : ['and lint'])]], what);
  }));
});

test('F12: a key that the owner typed at a dialog went to that dialog: the Enter of her words behind it, held meanwhile, is pressed as the box is back', async (t) => {
  const c = claude(t);
  await c.idle();
  c.whenPasted(() => c.asks({ tool_name: 'Bash', tool_input: { command: 'ls' } }));
  assert.deepEqual(await prompt(c, 'run the tests'), { accepted: false, queued: true });
  await until(() => c.s.lastClass?.menu === true);
  await owner(c, '1');
  await taken(c, 1);
  assert.deepEqual([c.prompts, unsent(c)], [['run the tests'], []]);
});

test('F12: behind an Enter of hers that got no answer, no second one goes once somebody typed there; and words of a prompt that is not hers are not hers, though they went in behind her own', async (t) => {
  const [hers, theirs] = [typed(t), typed(t)];
  const shows = (w: typeof hers, words: string) => w.draw(BOX.replace('❯ ', `❯ ${words}`));
  await Promise.all([hers, theirs].map(async (w) => { w.draw(BOX); await until(() => w.s.lastClass?.box === true); }));
  await Promise.all([
    (async () => {
      const sent = hers.s.submit('run the tests', { hers: true, wait: false });
      await until(() => hers.written.length > 0);
      shows(hers, 'run the tests');
      await until(() => hers.enters() > 0);
      hers.s.write('wait', { human: true });
      shows(hers, 'run the tests wait');
      const { accepted, reason } = await sent;
      assert.deepEqual([accepted, hers.enters()], [false, 1]);
      assert.match(reason ?? '', STANDS);
      assert.deepEqual(hers.events.filter((e) => e.kind.startsWith('session.submit')).map((e) => [e.kind, e.data.reason]), [['session.submit.undelivered', reason]]);
    })(),
    (async () => {
      await theirs.s.hers.type('run ');
      shows(theirs, 'run ');
      await sleep(5); // her keys came before this prompt, not with it
      const sent = theirs.s.submit('delete the old backups');
      await until(() => theirs.written.length > 1);
      shows(theirs, 'run delete the old backups');
      await sent; // its Enter lost too
      await refused(theirs.s.hers.type(' now'));
    })(),
  ]);
});

test('a prompt of the owner\'s whose Enter nothing answers, as a command\'s own (/compact), is confirmed by a second one only while nobody types there: it would send half a sentence', async (t) => {
  // Its box empty as they begin; or still drawn with the command, which a loaded machine clears late.
  for (const [what, first, words] of [['nobody types', BOX, ''], ['into the empty box', BOX, 'do n'], ['before it is drawn empty', holds('/compact'), 'do n']] as const) {
    const w = typed(t);
    w.draw(BOX);
    await read(w);
    const sent = w.s.submit('/compact');
    while (!w.written.length) await sleep(10);
    w.draw(holds('/compact'));
    while (!w.enters()) await sleep(10);
    w.draw(first);
    await read(w);
    for (let i = 1; i <= words.length; i++) { w.s.write(words[i - 1], { human: true }); w.draw(holds(words.slice(0, i))); await read(w); }
    assert.deepEqual([await sent, w.written], [{ accepted: false }, [bracketedPaste('/compact'), KEYS.enter, ...words, ...(words ? [] : [KEYS.enter])]], what);
    assert.equal(w.events.filter((e) => e.kind === 'session.submit.retry').length, words ? 0 : 1, what);
  }
});

test('nor is a second Enter pressed behind a command that somebody stopped since the first, in the terminal, by the page\'s Stop or by an Esc of the supervisor\'s: the box shows it again, and that would start it anew; an Esc from before it stops nothing of it', async (t) => {
  const stops: Array<[string, (w: ReturnType<typeof typed>) => unknown]> = [['the terminal', (w) => w.s.write(KEYS.esc, { human: true })], ['the page', (w) => w.s.interrupt()], ['the supervisor', (w) => w.s.hers.type(KEYS.esc)]];
  for (const [who, stop] of stops) for (const before of [false, true]) {
    const w = typed(t), what = `${who}${before ? ', before it' : ''}`;
    w.draw(BOX);
    await read(w);
    if (before) { await stop(w); await sleep(3000); }
    const sent = w.s.submit('/compact');
    while (!w.written.includes(bracketedPaste('/compact'))) await sleep(10);
    w.draw(holds('/compact'));
    while (!w.enters()) await sleep(10);
    w.draw(BOX);
    await read(w);
    await sleep(1500);
    if (!before) await stop(w);
    w.draw(holds('/compact'));
    await read(w);
    const typedIn = [bracketedPaste('/compact'), KEYS.enter];
    assert.deepEqual([await sent, w.written], [{ accepted: false }, before ? [KEYS.esc, ...typedIn, KEYS.enter] : [...typedIn, KEYS.esc]], what);
    assert.equal(w.events.filter((e) => e.kind === 'session.submit.retry').length, before ? 1 : 0, what);
  }
});

test('F12: what only looks like words holds nothing of hers back: a greyed hint Fleet does not know, also where a narrow terminal breaks it, the hint of its queue, a frame half drawn; one with the owner\'s words in it does', async (t) => {
  for (const line of ['❯ «f»‡ix the failing test‡', '❯ «T»‹ry "edit <filepath> to..."›', '❯ ', '❯ «r»‡un the tests and fix what‡\r\n  ‡fails in the build‡', '❯ «P»‡ress up to edit queued‡\r\n  ‡messages‡']) {
    const c = claude(t);
    await c.idle();
    c.shows(line);
    await c.s.hers.type('x');
    assert.deepEqual(c.written, ['x'], line);
  }
  // Whatever is drawn in a colour of its own behind a sign was typed, also where the terminal lost focus and no caret is drawn: a slash command, a file, a note.
  for (const line of ['❯ ‡/compact‡', '❯ †@src/a.ts†', '❯ ‡#remember this‡', '❯ ‡/compact‡« »']) {
    const c = claude(t);
    await c.idle();
    c.shows(line);
    await refused(prompt(c, 'run the tests'));
    await refused(c.s.hers.type('x'));
    assert.deepEqual(c.written, [], line);
  }
  const c = claude(t);
  await c.idle();
  c.shows('\x1b[?2026h❯ « »');
  setTimeout(() => c.shows(`\x1b[?2026l❯ ${HALF}« »`), 600);
  await refused(prompt(c, 'run the tests'));
  assert.deepEqual(c.written, []);
});
