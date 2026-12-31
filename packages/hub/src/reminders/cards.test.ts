// A card on which Lysica says the day of a to-do ends with that to-do (A-13), on a real hub, its card desk and its event door. The test moves the clock, and
// `look` is what the source does twice a minute; that it hears of a change at once, by the hub's own parts and routes, is ../parts.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { CardDesk } from '../cards/index.ts';
import { EventDesk, type EventDoor } from '../events/index.ts';
import { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { Workstreams } from '../workstreams/index.ts';
import { WorkstreamReminders } from './index.ts';

const [TODAY, TOMORROW, LATER] = ['2030-01-12', '2030-01-13', '2030-01-20'];
const lesson = 'The owner said that it is done.';
type Bench = ReturnType<typeof bench>;

function bench(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${TODAY}T08:00:00Z`) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-day-cards-'));
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 0, heartbeatMs: 60_000, release: null });
  hub.sessions.set('her', { id: 'her', nodeId: 'n1', accountId: 'a1', role: 'supervisor', name: 'Lysica', state: 'idle', createdAt: '2030-01-01T00:00:00Z' } as SessionInfo);
  const cards = new CardDesk(hub, { tickMs: 3_600_000 });
  const source = new WorkstreamReminders(hub, () => 'Etc/UTC', cards);
  let mail!: EventDoor;
  const desk = new EventDesk(hub, [source, { name: 'webhook', origins: () => [{ id: 'mail' }], start: (d) => { mail = d; } }], { cardState: (id) => cards.stateOf(id) });
  const workstreams = new Workstreams(db);
  cards.serve();
  desk.serve();
  t.after(() => { desk.standby(); cards.standby(); hub.closeAll(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const later = () => t.mock.timers.setTime(Date.now() + 60_000);
  const b = {
    hub, cards, desk, workstreams,
    get mail() { return mail; },
    /** A minute later the source looks. */
    look: () => { later(); source.tick(); },
    /** One that waits for today: a to-do and who does it, or with null a workstream. */
    due: (todo: 'owner' | 'lysica' | null = 'owner'): number => workstreams.open({ objective: 'Call the dentist', done: 'a day is set', ...(todo ? { todo } : {}), waits: { kind: 'date', what: TODAY } }, 'supervisor').id,
    /** Her card, a minute later, with the waiting events of these settled to it; or another's. `about`: the ones it names (V-17). */
    says: (what: string, ids: number[], by: 'supervisor' | 'human' = 'supervisor', about?: number[]): string => {
      later();
      const asked = { what, why: 'You asked to be reminded of it today.', options: [{ id: 'done', label: 'Done', cost: 'nothing' }, { id: 'drop', label: 'Drop it', cost: 'nothing' }], recommend: 'done', undo: 'Tell me.', until: new Date(Date.now() + 28 * 86_400_000).toISOString(), ...(about ? { workstreams: about } : {}) };
      const { id } = by === 'supervisor' ? cards.askAsLysica(asked) : cards.ask(asked, 'human');
      for (const e of desk.list({ source: 'workstream.due' }).events) if (ids.includes(Number(e.key.split(':')[0]))) desk.triage(e.id, { outcome: 'carded', ref: `card:${id}` }, 'supervisor');
      return id;
    },
    state: (card: string) => { b.look(); return cards.stateOf(card); },
    plan: (id: number, change: Record<string, unknown>) => { later(); workstreams.update(id, change, 'supervisor'); },
    close: (id: number) => { later(); workstreams.close(id, { lesson }, 'supervisor'); },
    day: (what: string) => ({ waits: { kind: 'date', what } }),
  };
  return b;
}
/** One that came back today, and her card for it. */
function told(b: Bench, todo: 'owner' | 'lysica' | null = 'owner'): { id: number; card: string } {
  const id = b.due(todo);
  b.look();
  const card = b.says(`Is the dentist called (${id})?`, [id]);
  assert.equal(b.state(card), 'open', 'it waits for the owner');
  return { id, card };
}

test('A-13 AC-3: the card that says a to-do of the owner\'s ends as the to-do is closed or given another day, and says why; the new day is said on a card of its own', (t) => {
  const b = bench(t);
  const closed = told(b), moved = told(b);
  b.close(closed.id);
  assert.deepEqual([b.state(closed.card), b.cards.stateOf(moved.card)], ['withdrawn', 'open'], 'its own alone');
  assert.equal(b.cards.get(closed.card).withdrawn?.why, 'each to-do it was for is closed or has another day');
  b.plan(moved.id, b.day(TOMORROW));
  assert.equal(b.state(moved.card), 'withdrawn');
  t.mock.timers.setTime(Date.parse(`${TOMORROW}T08:00:00Z`));
  b.look();
  const next = b.says(`Is the dentist called (${moved.id})?`, [moved.id]);
  assert.notEqual(next, moved.card, 'the same question, asked anew');
  assert.equal(b.state(next), 'open');
});

test('A-13: one card for several ends once each of them is closed or has another day, and not before', (t) => {
  const b = bench(t);
  const [one, two, three] = [b.due(), b.due(), b.due()];
  b.look();
  const card = b.says('Are these three done?', [one, two, three]);
  b.close(one);
  assert.equal(b.state(card), 'open');
  b.plan(two, b.day(LATER));
  assert.equal(b.state(card), 'open', 'the third is asked for still');
  b.close(three);
  assert.equal(b.state(card), 'withdrawn');
});

test('A-13: the card stands while its to-do still needs the answer: with another step, the same day again, a person it waits for, no day, a note, or once it is hers to do, until that is closed', (t) => {
  const b = bench(t);
  const { id, card } = told(b);
  for (const change of [{ next: 'Look up the number' }, b.day(TODAY), { waits: { kind: 'person', what: 'the dentist' } }, { waits: null }, b.day(TODAY), { todo: 'lysica' }, b.day(LATER)]) {
    b.plan(id, change);
    assert.equal(b.state(card), 'open', JSON.stringify(change));
  }
  b.workstreams.add(id, { kind: 'note', text: 'The line was busy' }, 'supervisor');
  assert.equal(b.state(card), 'open', 'a note');
  b.close(id);
  assert.equal(b.state(card), 'withdrawn');
});

test('A-13: a card that asks more than whether a to-do is done stands: one for a workstream, one another event is settled to as well, and one not of hers', (t) => {
  const b = bench(t);
  const work = told(b, null);
  b.plan(work.id, { next: 'Wait for the answer', waits: { kind: 'date', what: LATER } });
  assert.equal(b.state(work.card), 'open', 'a new step of a workstream');
  b.close(work.id);
  assert.equal(b.state(work.card), 'open', 'nor as it ends');

  const mixed = told(b);
  // Its kind is the sender's own word, and here it says what only the hub's own source may say.
  assert.equal(b.mail.offer('mail', { key: `${mixed.id}:${TODAY}`, kind: 'workstream.due', summary: 'The dentist wrote' }), 'kept');
  b.desk.triage(b.desk.list({ source: 'webhook.mail' }).events[0].id, { outcome: 'carded', ref: `card:${mixed.card}` }, 'supervisor');
  b.close(mixed.id);
  assert.equal(b.state(mixed.card), 'open', 'the mail is asked about on it too');

  const theirs = b.due();
  b.look();
  const own = b.says('A card of the owner\'s own', [theirs], 'human');
  b.close(theirs);
  assert.equal(b.state(own), 'open', 'not hers');
});

test('A-13: a card of hers to which no event is settled, or none any more, is another question: it stands at each look, also as the card of a to-do beside it ends', (t) => {
  const b = bench(t);
  const other = b.says('May I write to the landlord?', []);
  assert.equal(b.state(other), 'open');
  const { id, card } = told(b), loose = told(b);
  b.desk.triage(b.desk.list({ state: 'carded' }).events.find((e) => e.key.startsWith(`${loose.id}:`))!.id, { outcome: 'attached', ref: `workstream:${loose.id}` }, 'supervisor');
  b.close(id);
  b.close(loose.id);
  assert.deepEqual([b.state(card), b.cards.stateOf(other), b.cards.stateOf(loose.card)], ['withdrawn', 'open', 'open']);
});

test('A-13: taken back to the day its card ended for, a to-do is not brought again; a card asked anew, with the event of that day settled to it as her tool says, stands and ends with it', (t) => {
  const b = bench(t);
  const { id, card } = told(b);
  b.plan(id, b.day(TOMORROW));
  assert.equal(b.state(card), 'withdrawn');
  b.plan(id, b.day(TODAY));
  b.look();
  assert.equal(b.desk.list().waiting, 0, 'that day came once');
  const anew = b.says('Is the dentist called today after all?', []);
  b.desk.triage(b.desk.list({ state: 'carded', source: 'workstream.due' }).events[0].id, { outcome: 'carded', ref: `card:${anew}` }, 'supervisor');
  assert.equal(b.state(anew), 'open');
  b.close(id);
  assert.equal(b.state(anew), 'withdrawn');
});

test('A-13: also where the owner answered the card itself, by a tap: moved and taken back to today no event waits and no card, so she asks anew with the event of that day', (t) => {
  const b = bench(t);
  const { id, card } = told(b);
  b.cards.answer(card, 'drop', 'human');
  b.plan(id, b.day(TOMORROW));
  b.plan(id, b.day(TODAY));
  assert.deepEqual([b.state(card), b.desk.list().waiting], ['answered', 0]);
  const anew = b.says('Is the dentist called today after all?', []);
  b.desk.triage(b.desk.list({ state: 'carded', source: 'workstream.due' }).events[0].id, { outcome: 'carded', ref: `card:${anew}` }, 'supervisor');
  b.close(id);
  assert.equal(b.state(anew), 'withdrawn');
});

test('A-13: only what came after the card was asked ends it: one asked for a to-do closed by mistake, or given another day before, stands until that is closed, or moved, again', (t) => {
  const b = bench(t);
  const { id, card } = told(b);
  b.close(id);
  assert.equal(b.state(card), 'withdrawn');
  const [event] = b.desk.list({ state: 'carded' }).events;
  const anew = b.says('Is the dentist called after all?', []);
  b.desk.triage(event.id, { outcome: 'carded', ref: `card:${anew}` }, 'supervisor');
  assert.equal(b.state(anew), 'open', 'closed as it was asked');
  b.workstreams.reopen(id, 'supervisor');
  assert.equal(b.state(anew), 'open', 'and taken up again');
  b.close(id);
  assert.equal(b.state(anew), 'withdrawn');

  const early = b.due();
  b.look();
  b.plan(early, b.day(TOMORROW));
  const asked = b.says('Is the dentist called today?', [early]);
  assert.equal(b.state(asked), 'open', 'the day after was set before she asked');
  b.plan(early, b.day(LATER));
  assert.equal(b.state(asked), 'withdrawn');
});

test('A-13: a hub that does not serve ends no card; the one that serves next finds it as it starts', (t) => {
  const b = bench(t);
  const { id, card } = told(b);
  b.desk.standby();
  b.close(id);
  b.hub.audit('supervisor', 'workstream.close', {}, { workstream: id });
  assert.equal(b.state(card), 'open');
  b.desk.serve();
  assert.equal(b.cards.stateOf(card), 'withdrawn');
});

test('A-13: an answer the owner gave stands, though the to-do is closed before she heard it; and a card whose to-do cannot be read stands and holds up no other', (t) => {
  const b = bench(t);
  const log = t.mock.method(console, 'error', () => {});
  const answered = told(b), broken = told(b), fine = told(b);
  b.cards.answer(answered.card, 'done', 'human');
  b.close(answered.id);
  assert.equal(b.state(answered.card), 'answered');
  b.close(fine.id);
  b.hub.db.state('workstreams', (v) => v).set(String(broken.id), { planted: true });
  assert.deepEqual([b.state(broken.card), b.cards.stateOf(fine.card)], ['open', 'withdrawn']);
  assert.ok(log.mock.calls.some((c) => String(c.arguments[0]).startsWith(`[fleet-hub] card ${broken.card} could not end with its to-do: `)));
});

// V-17: one card at a time waits about a to-do. What she does with the event that made her ask is said in fleet_card_ask (mcp/src/cards.ts), and these are why.
const refused = (e: unknown) => (e as { status?: number }).status === 409;

test('V-17 AC-1 AC-2: what a to-do waits for comes while its card waits: a second card is refused, and attached to the to-do the event is on its timeline and the card ends with it; carded to that card, it is on none and the card stands', (t) => {
  const b = bench(t);
  const settled = (['attached', 'carded'] as const).map((outcome) => {
    const { id } = b.workstreams.open({ objective: 'Call the dentist', done: 'a day is set', todo: 'owner', waits: { kind: 'date', what: TODAY, on: 'source:webhook.mail' } }, 'supervisor');
    b.look();
    const card = b.says(`Is the dentist called (${id})?`, [id], 'supervisor', [id]);
    b.mail.offer('mail', { key: `mail-${id}`, kind: 'mail', summary: 'The dentist wrote' });
    const [event] = b.desk.list().events;
    assert.deepEqual([event.source, event.workstreams], ['webhook.mail', [id]]);
    assert.throws(() => b.says(`Does Friday suit you (${id})?`, [], 'supervisor', [id]), refused);
    b.desk.triage(event.id, { outcome, ref: outcome === 'attached' ? `workstream:${id}` : `card:${card}` }, 'supervisor');
    b.close(id);
    return [outcome, b.workstreams.timeline(id).entries.some((e) => e.event === event.id), b.state(card)];
  });
  assert.deepEqual(settled, [['attached', true, 'withdrawn'], ['carded', false, 'open']]);
});

test('V-17: a new day of a to-do whose card for several waits is refused a card of its own: carded to that one, it stands until this to-do is over as well', (t) => {
  const b = bench(t);
  const [one, two] = [b.due(), b.due()];
  b.look();
  const card = b.says('Are these two done?', [one, two], 'supervisor', [one, two]);
  b.plan(one, b.day(TOMORROW));
  t.mock.timers.setTime(Date.parse(`${TOMORROW}T08:00:00Z`));
  b.look();
  const [day] = b.desk.list().events;
  assert.equal(day.key, `${one}:${TOMORROW}`);
  assert.throws(() => b.says('Is the dentist called?', [], 'supervisor', [one]), refused);
  b.desk.triage(day.id, { outcome: 'carded', ref: `card:${card}` }, 'supervisor');
  b.close(two);
  assert.equal(b.state(card), 'open', 'the other one\'s day has come');
  b.close(one);
  assert.equal(b.state(card), 'withdrawn');
});

test('V-17: the day of a to-do comes while a card that asks something else about it waits: attached to the to-do it leaves that question, carded to it the question would go as the to-do gets another day', (t) => {
  const b = bench(t);
  const settled = (['attached', 'carded'] as const).map((outcome) => {
    const id = b.due();
    const card = b.says(`May I look for another dentist (${id})?`, [], 'supervisor', [id]);
    b.look();
    b.desk.triage(b.desk.list().events[0].id, { outcome, ref: outcome === 'attached' ? `workstream:${id}` : `card:${card}` }, 'supervisor');
    b.plan(id, b.day(LATER));
    return [outcome, b.state(card)];
  });
  assert.deepEqual(settled, [['attached', 'open'], ['carded', 'withdrawn']]);
});
