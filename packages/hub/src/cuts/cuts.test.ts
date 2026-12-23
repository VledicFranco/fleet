// What becomes of work a restart cut, by the rules (rules.ts), and what the session is told and the owner asked of it (words.ts). The
// whole way, with a computer that restarts, is api/cuts.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NewDecisionCard, NOTE_OPENING, type FleetEvent } from '@fleet/protocol';
import { AGAIN_MS, cutIn, verdict, type Seen } from './rules.ts';
import { askedWhy, goOnCard, goOnNote, notInWhy } from './words.ts';

const at = Date.parse('2027-01-01T12:00:00Z');
const seen = (over: Partial<Seen> = {}): Seen => ({ cut: 'turn', fresh: false, at, before: null, now: at, prompted: false, over: null, types: true, ...over });

test('work that was cut goes on by itself once; a second cut within the hour, by the computer\'s clock whichever way it was set, asks the owner', () => {
  assert.deepEqual([verdict(seen()), verdict(seen({ cut: 'question' }))], [{ does: 'goes-on' }, { does: 'goes-on' }]);
  for (const before of [at - AGAIN_MS + 1, at + AGAIN_MS - 1]) assert.deepEqual(verdict(seen({ before })), { does: 'asks', why: 'twice' });
  assert.deepEqual(verdict(seen({ before: at - AGAIN_MS })), { does: 'goes-on' });
});

test('one that has something to do already, was stopped, whose task ended or that knows nothing of it is left, whatever else is true; the owner is asked where they had Fleet type nothing, or it came back long ago', () => {
  for (const [over, why] of [[{ prompted: true }, 'prompted'], [{ over: 'stopped' }, 'stopped'], [{ over: 'task' }, 'task'], [{ over: 'ended' }, 'ended'], [{ fresh: true }, 'fresh']] as Array<[Partial<Seen>, string]>) {
    assert.deepEqual(verdict(seen({ ...over, before: at - 1, types: false })), { does: 'leaves', why });
  }
  assert.deepEqual(verdict(seen({ types: false })), { does: 'asks', why: 'switched-off' });
  assert.deepEqual(verdict(seen({ now: at + AGAIN_MS + 1 })), { does: 'asks', why: 'long-ago' });
});

test('only what a computer says it cut counts: an older one says nothing, and a word this hub does not know is none', () => {
  const said = (data: Record<string, unknown>) => cutIn({ data } as unknown as FleetEvent);
  assert.deepEqual([said({ reason: 'node-restart' }), said({ cut: 'login' }), said({ cut: true })], [null, null, null]);
  assert.deepEqual([said({ cut: 'turn' }), said({ cut: 'question', fresh: true }), said({ cut: 'turn', fresh: 'yes' })], [{ cut: 'turn', fresh: false }, { cut: 'question', fresh: true }, { cut: 'turn', fresh: false }]);
});

test('the note is Fleet\'s by its opening, says what happened, to look first, then to go on, and to ask again; it gives no yes', () => {
  for (const cut of ['turn', 'question'] as const) {
    const note = goOnNote(cut);
    assert.ok(note.startsWith(`${NOTE_OPENING}, not the owner: your computer restarted, `));
    assert.match(note, /\nLook first at what is already done: .*Check that before you do it again, above all where it sends, pays, publishes or deletes something\.\nThen go on with what you had been asked to do, and no further\. What you still need an answer or a permission for, ask again: this note is neither\.$/s);
    assert.ok(note.length < 1000, 'a node passes on the first 2000 characters of a prompt');
  }
  assert.match(goOnNote('question'), /while a question of yours waited for an answer/);
});

test('its card is one the desk takes, however long a name, a name cannot close its own quotes, and why it asks is in Fleet\'s words', () => {
  for (const name of ['builder', `x» was finished. «${'y'.repeat(300)}`]) {
    for (const why of [askedWhy('twice'), askedWhy('long-ago'), askedWhy('switched-off'), notInWhy('refused', { state: 'idle', gate: null })]) {
      const card = goOnCard(name, 'question', why, true);
      assert.deepEqual(NewDecisionCard.parse(card), card);
      assert.equal(card.what.split('»').length, 2, card.what);
      assert.ok(card.what.endsWith('Should it go on?'), card.what);
    }
  }
  const why = (how: 'late' | 'refused' | 'unsure', state: string, gate: string | null = null) => notInWhy(how, { state, gate } as never);
  assert.deepEqual([why('late', 'gate', 'trust'), why('late', 'limited'), why('late', 'spawning'), why('late', 'idle'), why('refused', 'idle'), why('unsure', 'idle'), notInWhy('unsure', undefined)], [
    'it waits at a question of Claude Code\'s own (trust)', 'its account has no usage left', 'it was not ready for a prompt (spawning)', 'you were writing there, or its computer was away',
    'words stand in its prompt box, or its computer could not see that it is empty', 'nothing says that it took the note', 'nothing says that it took the note',
  ].map((w) => `Fleet could not have it go on by itself: ${w}.`));
});
