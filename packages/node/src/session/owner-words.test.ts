// The owner's words and the supervisor's never go in as one (F12, ADR-029): what somebody typed into a session's prompt box, half a sentence or a letter,
// holds back all that is hers until it was sent or cleared there. Against Claude Code as far as its prompt box goes (box.testkit.ts), which writes down each
// prompt it took, so two that went in as one are seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { claude } from './box.testkit.ts';
import { bash, BOX, typed, until } from './typed.testkit.ts';

const HALF = 'delete the old backups but not';
const HAS_WORDS = /^It has words in its prompt box that are not part of this/;
const STANDS = /^somebody typed into its prompt box before anything said that it was taken: what stands there now has to be sent or cleared, in its terminal$/;
type Claude = ReturnType<typeof claude>;
const refused = (p: Promise<unknown>, why = HAS_WORDS) => assert.rejects(p, (e: Error) => { assert.match(e.message, why); return true; });
const prompt = (c: Claude, text: string) => c.s.submit(text, { hers: true, wait: false });
/** Over once a moment passed: a call of hers in the same ms would be one the owner's keys came beside while it waited, which is refused for that. */
const owner = (c: Claude, keys: string) => { c.s.write(keys, { human: true }); return sleep(5); };
const taken = (c: Claude, n: number) => until(() => c.prompts.length >= n, 6000);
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
  const [stopped, cut, hint] = [claude(t), claude(t, { queue: true }), claude(t)];
  await Promise.all([stopped.idle(), cut.idle(), hint.idle()]);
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
  hint.shows('❯ «f»‡ix the failing test‡');
  await hint.s.hers.type('run ');
  await Promise.all([back(stopped), back(cut)]);
  await refused(prompt(stopped, 'and lint'));
  await refused(prompt(cut, 'run the tests'));
  await refused(cut.s.hers.type(` now${KEYS.enter}`));
  await hint.s.hers.type('the tests');
  assert.deepEqual([stopped.written.at(-1), cut.written, hint.written], [KEYS.esc, [HALF, KEYS.enter, KEYS['ctrl-c']], ['run ', 'the tests']]);
});

test('F12: no key she has at the prompt box locks her out of it: up and down, whose words she could neither send nor take away, are not typed at all, and a ctrl-c leaves an empty box, which is hers again', async (t) => {
  const c = claude(t);
  await c.idle();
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
