import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DecisionCard, NewDecisionCard } from './index.ts';

const asked = {
  what: 'Put the new sign-in page online now?', why: 'Its tests pass, and the old one drops one login in ten.',
  options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait for tonight', cost: 'nothing' }],
  recommend: 'now', undo: 'One click puts the old page back.',
};
const missing = (card: unknown) => { const r = NewDecisionCard.safeParse(card); return r.success ? [] : r.error.issues.map((i) => i.message); };

test('a card that says everything is one; a field nobody knows is refused, not dropped', () => {
  assert.deepEqual(missing(asked), []);
  assert.match(missing({ ...asked, mony: true }).join(), /mony/);
  assert.match(missing({ ...asked, options: [{ ...asked.options[0], price: '5' }, asked.options[1]] }).join(), /price/);
});

test('H-9 AC-3: what a card lacks is named, all of it at once', () => {
  const said = missing({ what: ' ', options: [asked.options[0]], recommend: 'now' }).join('; ');
  for (const part of ['"what"', '"why"', '"options" needs at least two', '"undo"']) assert.ok(said.includes(part), `${part} in: ${said}`);
  assert.match(missing({ ...asked, options: [{ id: 'now', label: 'Yes' }, asked.options[1]] }).join(), /"cost" is missing/);
});

test('the recommendation is one of the options, and no two options are the same', () => {
  assert.match(missing({ ...asked, recommend: 'never' }).join(), /one of the options \(now, later\)/);
  assert.match(missing({ ...asked, options: [asked.options[0], { ...asked.options[1], label: 'put it online' }] }).join(), /same/);
  assert.match(missing({ ...asked, options: [asked.options[0], { ...asked.options[1], id: 'now' }] }).join(), /same/);
});

test('a stored card of a newer hub, with a field this one does not know, still reads (ADR-016)', () => {
  const card = { id: 'c1', ...asked, asker: { kind: 'owner', name: 'owner' }, by: 'human', createdAt: '2027-01-01T00:00:00.000Z', until: '2027-01-08T00:00:00.000Z', state: 'open' };
  assert.deepEqual(DecisionCard.parse({ ...card, later: 1 }), card);
});
