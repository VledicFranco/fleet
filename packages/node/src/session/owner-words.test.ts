// The owner's words and the supervisor's never go in as one (F12, ADR-029): what somebody typed into a session's prompt box, half a sentence or a letter,
// holds back all that is hers until it was sent or cleared there. Against Claude Code as far as its prompt box goes (box.testkit.ts), which writes down each
// prompt it took, so two that went in as one are seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { claude } from './box.testkit.ts';
import { until } from './typed.testkit.ts';

const HALF = 'delete the old backups but not';
const HAS_WORDS = /^It has words in its prompt box that are not part of this/;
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

test('F12: words that an Esc or an arrow brings back into the box, such as a message of the owner\'s that waited in Claude Code\'s queue, are not taken for hers, whoever pressed it; hers typed over a hint Fleet does not know are', async (t) => {
  const [stopped, up, hint] = [claude(t), claude(t), claude(t)];
  await Promise.all([stopped.idle(), up.idle(), hint.idle()]);
  const back = async (c: Claude) => { await sleep(400); c.shows(`❯ ${HALF}« »`); };
  await prompt(stopped, 'run the tests');
  await taken(stopped, 1);
  stopped.s.interrupt();
  await up.s.hers.type(KEYS.up);
  hint.shows('❯ «f»‡ix the failing test‡');
  await hint.s.hers.type('run ');
  await Promise.all([back(stopped), back(up)]);
  await refused(prompt(stopped, 'and lint'));
  await refused(up.s.hers.type(` now${KEYS.enter}`));
  await hint.s.hers.type('the tests');
  assert.deepEqual([stopped.written.at(-1), up.written, hint.written], [KEYS.esc, [KEYS.up], ['run ', 'the tests']]);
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
  assert.deepEqual(await sent, { accepted: false });
  // A question opens before her Enter; the owner answers it in the terminal, and types into the box as soon as they see it, before the node looks at its screen again.
  held.whenPasted(() => held.asks({ tool_name: 'Bash', tool_input: { command: 'ls' } }));
  held.whenAnswered(() => setTimeout(() => owner(held, 'wait'), 30));
  assert.deepEqual(await prompt(held, 'run the tests'), { accepted: false, queued: true });
  await until(() => held.s.lastClass?.menu === true);
  await owner(held, '1');
  await until(() => unsent(held).length > 0, 4000);
  for (const c of [works, held]) {
    assert.deepEqual([c.written.filter((w) => w === KEYS.enter), c.prompts.filter((p) => p !== 'a report')], [[], []]);
    assert.match(unsent(c).join('|'), /^somebody typed into its prompt box before it was sent: [^|]*$/);
  }
  assert.equal(works.written[0], bracketedPaste('run the tests'));
});

test('F12: what only looks like words holds nothing of hers back: a greyed hint Fleet does not know, the hint of its queue, a frame half drawn; one with the owner\'s words in it does', async (t) => {
  for (const line of ['❯ «f»‡ix the failing test‡', '❯ «T»‹ry "edit <filepath> to..."›', '❯ ']) {
    const c = claude(t);
    await c.idle();
    c.shows(line);
    await c.s.hers.type('x');
    assert.deepEqual(c.written, ['x'], line);
  }
  const c = claude(t);
  await c.idle();
  c.shows('\x1b[?2026h❯ « »');
  setTimeout(() => c.shows(`\x1b[?2026l❯ ${HALF}« »`), 600);
  await refused(prompt(c, 'run the tests'));
  assert.deepEqual(c.written, []);
});
