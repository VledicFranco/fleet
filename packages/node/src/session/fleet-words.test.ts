// What Fleet itself types into the worker of a task the owner filed (`alone`: a retry after a failed check, the brief it was never told) goes in with nobody's
// words, as the supervisor's do (owner-words.test.ts), and is held to nothing else that hers are held to. Against Claude Code as far as its prompt box goes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { claude } from './box.testkit.ts';
import { BOX, typed, until } from './typed.testkit.ts';

const RETRY = 'Fleet checked and the task is not done yet', HALF = 'first tell me what';
const HAS_WORDS = /^It has words in its prompt box that are not part of this/, STANDS = /: what stands there now has to be sent or cleared, in its terminal$/;
type Claude = ReturnType<typeof claude>;
const retry = (c: Pick<Claude, 's'>) => c.s.submit(RETRY, { alone: true, wait: false });
const brief = (c: Pick<Claude, 's'>) => c.s.submit(RETRY, { emptyBox: true, alone: true, wait: false });
const refused = (p: Promise<unknown>, why = HAS_WORDS) => assert.rejects(p, (e: Error) => { assert.match(e.message, why); return true; });
const owner = (c: Claude, keys: string) => { c.s.write(keys, { human: true }); return sleep(5); };
const unsent = (c: Claude) => c.events.filter((e) => e.kind === 'session.submit.undelivered').map((e) => (e.data as { reason: string }).reason);
const at = async (...cs: Claude[]) => { await Promise.all(cs.map((c) => c.idle())); };

// Side by side: each test has a session of its own and spends its time waiting.
describe('what Fleet types into a task\'s worker', { concurrency: 6 }, () => {
test('a retry never goes in behind words that somebody left in the prompt box, the owner or Lysica, shown already or not yet: nothing is typed, and once they are gone it goes in alone', async (t) => {
  const [left, late, hers] = [claude(t), claude(t, { echoMs: 1200 }), claude(t)];
  await at(left, late, hers);
  await owner(left, HALF);
  await owner(late, HALF);
  await hers.s.hers.type(HALF);
  await until(() => [left, hers].every((c) => c.s.mirror.screenText().includes(HALF)));
  await Promise.all([left, late, hers].map((c) => refused(retry(c))));
  assert.deepEqual([left, late, hers].map((c) => [c.written, c.prompts]), Array(3).fill([[HALF], []]));
  await owner(left, KEYS.enter);
  await until(() => left.prompts.length === 1);
  await left.idle();
  assert.deepEqual(await retry(left), { accepted: true });
  assert.deepEqual(left.prompts, [HALF, RETRY]);
});

test('where somebody types between its paste and its Enter, no Enter is pressed, a retry\'s nor a brief\'s: both stand there for them to send or clear, the answer says so, and what stands there is not Lysica\'s to go on with', async (t) => {
  for (const send of [retry, brief]) {
    const c = claude(t);
    await c.idle();
    const sent = send(c);
    await until(() => c.written.length > 0);
    await owner(c, ' wait');
    const { reason, ...told } = await sent;
    assert.deepEqual([told, c.written, c.prompts, unsent(c)], [{ accepted: false }, [bracketedPaste(RETRY), ' wait'], [], [reason]], send.name);
    assert.match(reason ?? '', STANDS);
    await refused(retry(c));
    await refused(c.s.submit('run the tests', { hers: true, wait: false }));
  }
});

test('where a handoff begins while Fleet still looks for what became of words that somebody typed behind, those went with the claude it stops: a retry, a brief and a prompt of Lysica\'s are each answered `cut`, by which a brief and hers are sent again and a retry counts as one that may be in, and nothing is said not sent', async (t) => {
  const hers = (c: Pick<Claude, 's'>) => c.s.submit(RETRY, { hers: true, wait: false });
  // At work what somebody sent with an Enter of theirs waits in Claude Code's queue; at rest they cleared the box, and its hook could still come.
  await Promise.all(([['sent', retry], ['sent', hers], ['cleared', retry], ['cleared', brief], ['cleared', hers]] as const).map(async ([did, send]) => {
    const c = claude(t, { queue: true, echoMs: 60 });
    await c.idle();
    if (did === 'sent') c.turn('a report');
    const sent = send(c);
    await until(() => c.written.length > 0);
    await owner(c, ' and');
    await sleep(60);
    await owner(c, did === 'sent' ? KEYS.enter : KEYS['ctrl-c']);
    await sleep(2700);
    c.s.handingOff = true;
    c.s.set({});
    assert.deepEqual([await sent, unsent(c)], [{ accepted: false, cut: true }, []], `${did}, ${send.name}`);
  }));
});

test('a brief is not typed where somebody typed there while it waited for what Fleet itself had typed to show, though their keys left the box empty: whether they are at the terminal was looked at before that wait', async (t) => {
  const w = typed(t);
  w.draw(BOX);
  await until(() => w.s.lastClass?.box === true && w.s.info.state === 'idle');
  w.s.hers.typed(Date.now()); // an Enter of Fleet's own, say
  const sent = brief(w);
  await sleep(300);
  w.s.write(KEYS.esc, { human: true });
  await refused(sent, /^typing into its terminal is already under way: keys came in since this prompt was sent/);
  assert.deepEqual(w.written, [KEYS.esc]);
});

test('one that nobody typed behind goes in as before; words of Fleet\'s whose Enter was lost are not Lysica\'s, and the next retry may join them', async (t) => {
  const w = typed(t), pasted = () => w.written.filter((x) => x === bracketedPaste(RETRY)).length;
  w.draw(BOX);
  await until(() => w.s.lastClass?.box === true);
  const sent = retry(w);
  await until(() => pasted() === 1);
  w.draw(BOX.replace('❯ ', `❯ ${RETRY}`));
  assert.deepEqual([await sent, w.enters()], [{ accepted: false }, 2], 'pressed once more, as nobody typed there');
  await refused(w.s.submit('run the tests', { hers: true, wait: false }));
  const next = retry(w);
  await until(() => pasted() === 2);
  w.hook('UserPromptSubmit', { prompt: `${RETRY} ${RETRY}` });
  assert.deepEqual(await next, { accepted: true });
});

test('nothing else that holds Lysica\'s words holds it: on a screen Fleet does not know it is typed, and its Enter pressed, as any prompt but hers', async (t) => {
  const w = typed(t);
  w.draw(BOX);
  await until(() => w.s.lastClass?.box === true);
  w.draw('Something a later Claude Code draws');
  await until(() => w.s.lastClass?.box === false);
  await refused(w.s.submit(RETRY, { hers: true, wait: false }), /^It shows no prompt box that Fleet can see/);
  const sent = retry(w);
  await until(() => w.enters() > 0, 6000);
  w.hook('UserPromptSubmit', { prompt: RETRY });
  assert.deepEqual([await sent, w.written], [{ accepted: true }, [bracketedPaste(RETRY), KEYS.enter]]);
});
});
