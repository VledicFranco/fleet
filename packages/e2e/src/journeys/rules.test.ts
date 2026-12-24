// The rules a run of the journeys goes by: what a step costs, and when a run may pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costOf, judged, reckoned, report, type Miss, type Step } from './rules.ts';

const step = (does: string, words: number, touches = 0, said = 0): Step => ({ does, reads: words ? { name: 'the tray', ids: ['needs-you'] } : null, words, touches, said });
const limit = { seconds: 10, touches: 1 };
/** 5 s, then 3.5 s and a touch, then 4 s: over ten with the third. */
const slow = [step('looks', 20), step('opens it', 8, 1), step('reads on', 16)], within = slow.slice(0, 2);
const record: Miss = { task: 'X-1', why: 'one card says it', seconds: 12.5, touches: 1 };

test('U-11 AC-5: a step takes the words read in it divided by four, plus 1.5 seconds for each touch; words said are in none', () => {
  assert.equal(reckoned(step('reads', 10, 2)), 5.5);
  assert.equal(reckoned(step('says it', 0, 1, 30)), 1.5);
  assert.deepEqual(costOf(slow), { seconds: 12.5, touches: 1 });
});

test('U-11 AC-4: over its limit in seconds or in touches, or without its result, and no task recorded: the run fails and names the step', () => {
  const says = (steps: Step[], stops?: string) => { const v = judged({ limit }, { steps, ...(stops ? { stops } : {}) }); assert.equal(v.ok, false); return v.says; };
  assert.match(says(slow), /over its limit \(10 s, 1 touch\) at «reads on», and no task is recorded/);
  assert.match(says([step('looks', 4), step('taps', 0, 1), step('taps again', 0, 1)]), /over its limit .* at «taps again»/);
  assert.match(says(within, 'opens it'), /does not reach its result: it stops at «opens it», and no task is recorded/);
  assert.deepEqual(judged({ limit }, { steps: within }), { ok: true, says: 'within its limit' });
  assert.equal(judged({ limit }, { steps: [step('looks', 34, 1)] }).ok, true, 'ten seconds are within ten');
});

test('U-11 AC-6: while it is recorded with the task that fixes it, one that misses its limit or its result names that task and the run passes', () => {
  assert.deepEqual(judged({ limit, record }, { steps: slow }), { ok: true, says: 'misses it: X-1, one card says it' });
  const lost = judged({ limit, record: { ...record, seconds: 8.5, stops: 'opens it' } }, { steps: within, stops: 'opens it' });
  assert.deepEqual([lost.ok, lost.says], [true, 'misses it: X-1, one card says it']);
  assert.match(judged({ limit, record: { ...record, seconds: 30, touches: 3 } }, { steps: slow }).says, /better than its record: write 12\.5 s, 1 touch there/);
});

test('U-11 AC-7: worse than its record says, in seconds, in touches or by stopping sooner: the run fails and names the step', () => {
  const says = (r: Miss, steps: Step[], stops?: string) => { const v = judged({ limit, record: r }, { steps, ...(stops ? { stops } : {}) }); assert.equal(v.ok, false); return v.says; };
  assert.match(says({ ...record, seconds: 12.25 }, slow), /worse than its record \(X-1: 12\.25 s, 1 touch\) at «reads on»/);
  assert.match(says(record, [step('looks', 1), step('taps', 0, 1), step('taps again', 0, 1)]), /worse than its record .* at «taps again»/);
  assert.match(says(record, within, 'opens it'), /worse than its record \(X-1\): it stops at «opens it»/, 'it had a result');
  const stops: Miss = { ...record, seconds: 8.5, stops: 'opens it' };
  assert.match(says(stops, slow.slice(0, 1), 'looks'), /it stops at «looks»/);
  assert.match(says(stops, [step('looks', 24), step('opens it', 8, 1)], 'opens it'), /at «opens it»/, 'no further, and slower');
  assert.equal(judged({ limit, record: stops }, { steps: slow }).ok, true, 'further than its record is not worse, whatever the rest takes');
});

test('U-11 AC-8: a recorded one that reaches its result within its limit fails the run until its record is deleted', () => {
  const v = judged({ limit, record }, { steps: within });
  assert.deepEqual([v.ok, v.says], [false, 'reaches its result within its limit: delete its record (X-1)']);
});

test('U-11 AC-3: the report has a line for each journey with its seconds, its touches, its limit and the task of one that misses, and a line for each step with the part that was read, by its name and its place on the page', () => {
  assert.deepEqual(report([{ n: 12, says: 'Later', limit, walk: { steps: [{ ...step('looks', 4), reads: { name: 'the whole screen', ids: [] } }, step('says it', 0, 1, 3)] } }, { n: 2, says: 'Done?', limit, record, walk: { steps: slow } }]), [
    ' 2 «Done?»: 12.5 s, 1 touch. Limit 10 s, 1 touch: misses it: X-1, one card says it',
    '     looks: 5 s, 0 touches, 20 words of the tray (needs-you)',
    '     opens it: 3.5 s, 1 touch, 8 words of the tray (needs-you)',
    '     reads on: 4 s, 0 touches, 16 words of the tray (needs-you)',
    '12 «Later»: 2.5 s, 1 touch. Limit 10 s, 1 touch: within its limit',
    '     looks: 1 s, 0 touches, 4 words of the whole screen',
    '     says it: 1.5 s, 1 touch; 3 words said',
  ]);
});
