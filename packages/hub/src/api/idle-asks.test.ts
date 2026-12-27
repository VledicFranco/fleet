// Who sees that no worker stands still (ADR-038), beside what Claude Code itself asks: its own question with answers to choose from, which comes as a
// permission, and an offer of its own over the prompt box, at which nobody's words are typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MENU_OPEN } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { cardOf, MIN, on, SECOND, spent } from './idle.testkit.ts';

const OFFER = { state: 'gate', gate: 'other' } as const;

test('a worker that asks to choose among answers of its own is told of as that, never as a permission; the owner is asked by its own card alone', on(async (w) => {
  const asks = (id: string, tool: string) => w.stops(id, { state: 'awaiting-permission', pendingPermission: { tool, summary: 'Which login?\n1. OAuth\n2. None', at: '1' } });
  asks('w1', 'AskUserQuestion');
  asks('w2', 'Bash');
  await w.pass(MIN);
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0].text, /\n- w1: asks to choose among answers of its own\n- w2: waits for a permission\n/);
  assert.doesNotMatch(w.notes[0].text, /OAuth|login/, 'and holds no word of the question');
  await w.pass(60 * MIN);
  assert.equal(w.notes.length, 2, 'told once more, as of any permission');
  assert.deepEqual(w.asked(), [], 'its card in the tray is the one question');
}));

test('at an offer over its prompt box a worker is told of to nobody and asked about by no card of the hub\'s; once that is answered it stands at the stop it stood at', on(async (w) => {
  w.stops('w1');
  await w.pass(2 * MIN);
  assert.equal(w.notes.length, 1);
  const s = w.hub.sessions.get('w1')!;
  w.session({ ...s, ...OFFER });
  await w.pass(60 * MIN);
  assert.deepEqual([w.notes.length, w.asked(), w.desk.list()], [1, [], []], 'the tray says that it asks in its terminal');
  w.session(s);
  await w.pass(2 * MIN);
  assert.equal(w.notes.length, 2, 'the second telling of that stop');
  assert.equal(w.desk.list()[0].roundsLeft, 3);
  await w.pass(12 * MIN);
  assert.deepEqual([w.notes.length, !!cardOf(w, 'w1')], [2, true], 'and then the owner is asked, once');
}));

test('a question of the hub\'s that waits as the offer comes stays the only one of it, and «End it» ends the worker there', on(async (w) => {
  await spent(w, 'w1');
  const card = cardOf(w, 'w1').id;
  w.session({ ...w.hub.sessions.get('w1')!, ...OFFER });
  await w.pass(30 * MIN);
  assert.deepEqual(w.asked().map((c) => c.id), [card]);
  w.answer(card, 'end');
  await w.pass(10 * SECOND);
  assert.deepEqual(w.stopped, ['w1']);
}));

test('while such an offer stands over Lysica\'s own prompt box no note goes in: refused before Fleet sees it, it counts for no limit; taken by it, it goes in again', on(async (w) => {
  const typed = w.note;
  w.note = async () => { throw new HttpError(409, MENU_OPEN, true); };
  w.stops('w1');
  await w.pass(MIN + 10 * SECOND);
  assert.ok(w.notes.length > 0);
  assert.equal(w.desk.brief().notes.hour, 0);
  w.session(OFFER);
  const tried = w.notes.length;
  await w.pass(10 * MIN);
  assert.equal(w.notes.length, tried, 'she asks in her terminal: nothing is sent there');
  w.session();
  w.note = async () => ({ accepted: false, reason: 'it began to ask something as this was typed' });
  await w.pass(40 * SECOND);
  assert.deepEqual([w.notes.length, w.desk.list()[0].roundsLeft], [tried + 1, 5], 'the offer took the words: she was told of nothing');
  w.note = typed;
  await w.pass(7 * MIN);
  assert.deepEqual([w.notes.length, w.desk.list()[0].roundsLeft], [tried + 2, 4]);
}));
