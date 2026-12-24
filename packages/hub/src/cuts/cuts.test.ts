// What becomes of work a restart cut, by the rules (rules.ts), and what the session is told and the owner asked of it (words.ts). The
// whole way, with a computer that restarts, is api/cuts.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NewDecisionCard, NOTE_OPENING, RESTART_NOTE, type FleetEvent } from '@fleet/protocol';
import { AGAIN_MS, cutIn, verdict, type Seen } from './rules.ts';
import { askedWhy, goOnCard, goOnNote, holdsGoOn, notInWhy } from './words.ts';

const at = Date.parse('2027-01-01T12:00:00Z');
const seen = (over: Partial<Seen> = {}): Seen => ({ cut: 'turn', fresh: false, at, before: null, undecided: false, now: at, prompted: false, over: null, types: true, ...over });

test('work that was cut goes on by itself once; a second cut within the hour, by the computer\'s clock whichever way it was set or by the hub\'s, asks the owner', () => {
  assert.deepEqual([verdict(seen()), verdict(seen({ cut: 'question' }))], [{ does: 'goes-on' }, { does: 'goes-on' }]);
  const long = 5 * AGAIN_MS;
  for (const near of [-AGAIN_MS + 1, AGAIN_MS - 1]) {
    assert.deepEqual(verdict(seen({ before: { at: at + near, heard: at - long } })), { does: 'asks', why: 'twice' });
    assert.deepEqual(verdict(seen({ before: { at: at + long, heard: at + near } })), { does: 'asks', why: 'twice' }, 'the computer\'s clock was set between the two');
    assert.deepEqual(verdict(seen({ before: { at: at - long, heard: at + near } })), { does: 'goes-on' }, 'a hub that was away heard of both at once');
    assert.deepEqual(verdict(seen({ at: NaN, before: { at: NaN, heard: at + near } })), { does: 'asks', why: 'twice' }, 'a time nobody can read');
  }
  assert.deepEqual(verdict(seen({ before: { at: at - AGAIN_MS, heard: at - AGAIN_MS } })), { does: 'goes-on' });
});

test('one that has something to do already, was stopped, whose task ended or that knows nothing of it is left, whatever else is true; the owner is asked where they had Fleet type nothing, or it came back long ago', () => {
  for (const [over, why] of [[{ prompted: true }, 'prompted'], [{ over: 'stopped' }, 'stopped'], [{ over: 'task' }, 'task'], [{ over: 'ended' }, 'ended'], [{ fresh: true }, 'fresh']] as Array<[Partial<Seen>, string]>) {
    assert.deepEqual(verdict(seen({ ...over, before: { at: at - 1, heard: at - 1 }, undecided: true, types: false })), { does: 'leaves', why });
  }
  assert.deepEqual(verdict(seen({ types: false })), { does: 'asks', why: 'switched-off' });
  assert.deepEqual(verdict(seen({ now: at + AGAIN_MS + 1 })), { does: 'asks', why: 'long-ago' });
});

test('a cut after one that the owner has not said yes to is theirs to decide, however long after it comes; within the hour the card says so instead', () => {
  for (const more of [{}, { types: false }, { now: at + 2 * AGAIN_MS }]) assert.deepEqual(verdict(seen({ before: { at: at - 9 * AGAIN_MS, heard: at - 9 * AGAIN_MS }, undecided: true, ...more })), { does: 'asks', why: 'undecided' });
  assert.deepEqual(verdict(seen({ before: { at: at - 1, heard: at - 1 }, undecided: true })), { does: 'asks', why: 'twice' });
});

test('only what a computer says it cut counts: an older one says nothing, and a word this hub does not know is none', () => {
  const said = (data: Record<string, unknown>) => cutIn({ at: '2027-01-01T12:00:00Z', data } as unknown as FleetEvent), since = null;
  assert.deepEqual([said({ reason: 'node-restart' }), said({ cut: 'login' }), said({ cut: true })], [null, null, null]);
  assert.deepEqual([said({ cut: 'turn' }), said({ cut: 'question', fresh: true }), said({ cut: 'turn', fresh: 'yes' })], [{ cut: 'turn', fresh: false, since }, { cut: 'question', fresh: true, since }, { cut: 'turn', fresh: false, since }]);
  assert.deepEqual(['2027-01-01T10:00:00Z', '2027-01-01T12:00:01Z', 'last night', 7].map((cutAt) => said({ cut: 'turn', cutAt })?.since), [2 * AGAIN_MS, null, null, null], 'a time after it came back, or none, says nothing');
});

test('the note is Fleet\'s by its opening, says what happened, to look first, then to go on, and to ask again; it gives no yes', () => {
  for (const cut of ['turn', 'question'] as const) {
    const note = goOnNote(cut);
    assert.ok(note.startsWith(`${NOTE_OPENING}, not the owner: your computer restarted, `));
    assert.match(note, /\nLook first at what is already done: .*Check that before you do it again, above all where it sends, pays, publishes or deletes something\.\nThen go on with what you had been asked to do, and no further\. What you still need an answer or a permission for, ask again: this note is neither\.$/s);
    assert.ok(goOnNote(cut, 1e12).length < 1200, 'a node passes on the first 2000 characters of a prompt');
    assert.ok(note.startsWith(RESTART_NOTE.begins) && note.endsWith(RESTART_NOTE.ends), 'what the page knows it by');
  }
  const since = (ms: number | null) => /You were last seen at work (.*?) ago: what you had looked up may have changed since\. Look first/.exec(goOnNote('turn', ms))?.[1];
  assert.deepEqual([null, AGAIN_MS - 1, AGAIN_MS, 5.4 * AGAIN_MS, 47 * AGAIN_MS, 61 * AGAIN_MS].map(since), [undefined, undefined, 'about 1 hour', 'about 5 hours', 'about 47 hours', 'about 3 days']);
  assert.match(goOnNote('question'), /while a question of yours waited for an answer/);
});

test('a prompt is that note by every word of it but the time it says: not by its opening, nor by the note for another kind of cut', () => {
  const holds = (prompt: string) => holdsGoOn('turn', prompt);
  for (const since of [null, 5 * AGAIN_MS, 61 * AGAIN_MS]) assert.deepEqual([holds(goOnNote('turn', since)), holds(`${goOnNote('turn', since)}\nand this`), holds(goOnNote('question', since))], [true, true, false]);
  const note = goOnNote('turn');
  assert.deepEqual([holds(note.split('\n')[0]), holds(note.replace('and no further', 'and further')), holds(`${NOTE_OPENING}: go on`)], [false, false, false]);
});

test('its card is one the desk takes, however long a name, a name cannot close its own quotes, and why it asks is in Fleet\'s words', () => {
  for (const name of ['builder', `x» was finished. «${'y'.repeat(300)}`]) {
    for (const why of [askedWhy('twice'), askedWhy('undecided'), askedWhy('long-ago'), askedWhy('switched-off'), notInWhy('refused', { state: 'idle' })]) {
      const card = goOnCard(name, 'question', why, true);
      assert.deepEqual(NewDecisionCard.parse(card), card);
      assert.equal(card.what.split('»').length, 2, card.what);
      assert.ok(card.what.endsWith('Should it go on?'), card.what);
    }
  }
  const why = (how: 'late' | 'refused' | 'unsure', state: string) => notInWhy(how, { state } as never);
  assert.deepEqual([why('late', 'spawning'), why('late', 'idle'), why('refused', 'idle'), why('unsure', 'idle'), notInWhy('unsure', undefined)], [
    'it was not ready for a prompt (spawning)', 'you were writing there, or its computer was away',
    'words stand in its prompt box, or its computer could not see that it is empty', 'nothing says that it took the note', 'nothing says that it took the note',
  ].map((w) => `Fleet could not have it go on by itself: ${w}.`));
});
