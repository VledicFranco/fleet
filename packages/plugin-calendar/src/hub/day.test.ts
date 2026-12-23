// One day over several accounts: copies made one, clashes between accounts, what is free and what nobody knows, the card
// the owner sees and what Lysica is told. On ordinary days, over midnight, and on the days the clocks move, in two zones.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardDraft, CardItem, Health } from '@fleet/protocol';
import { notFacts, waiting } from '@fleet/plugin-kit';
import { assertCards, type FakeHost } from '@fleet/plugin-kit/testing';
import { dayFace } from '../day.ts';
import { addDays, dayOf, instantOf } from '../zone.ts';
import calendar from './index.ts';
import { calendarOf } from './cards.ts';
import { google, host, NOW } from './calendar.testkit.ts';
import { eventOf, everyPairOf, timed, wholeDays, windowOf, type Cal, type CalEvent, type Config, type Data, type Found } from './model.ts';
import { clashes, freeTime, meetings } from './together.ts';

type Host = FakeHost<Config, Data>;
const ev = (uid: string, start: string, end: string, over: Partial<Found> = {}): CalEvent => eventOf({
  uid, title: uid, place: '', video: '', open: '', busy: true, own: true, tentative: false, when: timed(Date.parse(start), Date.parse(end)), ...over,
});
const days = (uid: string, from: string, after: string, over: Partial<Found> = {}): CalEvent => ev(uid, '2026-12-19T00:00Z', '2026-12-19T00:00Z', {
  when: wholeDays(from, after)!, busy: false, ...over,
});
const cal = (events: CalEvent[], over: Partial<Cal> = {}): Cal => ({
  id: 'cal', title: 'Mine', state: 'read', own: true, at: NOW.toISOString(), events, ...over,
});
interface Extra { now?: Date; zone?: string; health?: Health; calendars?: Cal[]; config?: Partial<Config> }
const account = (instance: string, title: string, events: CalEvent[], o: Extra = {}): Host => host({
  instance, title, now: o.now, zone: o.zone ?? 'Etc/UTC', health: o.health ?? 'ok', config: { ...google, ...o.config },
  data: { calendars: o.calendars ?? [cal(events)], fine: [] }, ...(o.now ? {} : { now: NOW }),
});
const draw = (...h: Host[]): CardDraft => assertCards(
  calendar, calendar.cards(h.map((x) => x.ctx), { now: h[0].ctx.now(), zone: h[0].ctx.zone }), h.map((x) => x.ctx.instance)
)[0];
const lines = (card: CardDraft, title: string): CardItem[] => card.blocks.flatMap((b) => (b.type === 'list' && b.title === title ? b.items : []));
const titles = (card: CardDraft, title: string) => lines(card, title).map((i) => i.title);
const NEXT = 'First of each next day';
const tool = async (name: 'agenda' | 'free_slots', input: object, ...h: Host[]) => {
  const r = await calendar.tools![name].run(h.map((x) => x.ctx), calendar.tools![name].input.parse(input));
  assert.equal(notFacts(r.facts), null);
  return r as { facts: any; words?: any };
};

// ------------------------------------------------------------ one meeting, several copies
test('copies of one meeting are one: by its id, by its call, or by title and times; a moved copy and another meeting are not', () => {
  const a = account('a', 'Job', [
    ev('same', '2026-12-19T12:00Z', '2026-12-19T13:00Z', { title: 'Kick-off' }),
    ev('x1', '2026-12-19T14:00Z', '2026-12-19T15:00Z', { title: 'Review', video: 'https://video.example/1' }),
    ev('y1', '2026-12-20T09:00Z', '2026-12-20T10:00Z', { title: 'School' }),
  ]);
  const b = account('b', 'Home', [
    ev('same', '2026-12-19T12:00Z', '2026-12-19T13:00Z', { title: '' }),
    ev('x2', '2026-12-19T14:00Z', '2026-12-19T15:30Z', { title: 'Fwd: Review', video: 'https://video.example/1' }),
    ev('y2', '2026-12-20T09:00Z', '2026-12-20T10:00Z', { title: 'SCHOOL' }), ev('y3', '2026-12-20T09:00Z', '2026-12-20T11:00Z', { title: 'School' }),
  ]);
  const all = meetings([a.ctx, b.ctx]);
  assert.deepEqual(all.map((m) => [m.title, m.by]), [['Kick-off', [0, 1]], ['Review', [0, 1]], ['School', [0, 1]], ['School', [1]]]);
  assert.equal(all[1].end, '2026-12-19T15:30:00.000Z', 'of two ends the later: never free too soon');
  const blank = meetings([
    account('a', 'A', [ev('p', '2026-12-19T12:00Z', '2026-12-19T13:00Z', { title: '' })]).ctx,
    account('b', 'B', [ev('q', '2026-12-19T12:00Z', '2026-12-19T13:00Z', { title: '' })]).ctx,
  ]);
  assert.equal(blank.length, 2, 'two without a title are not known to be one');
});

test('an invitation made to look like a real meeting puts neither its link nor its words on it', async () => {
  const at = ['2026-12-19T12:00Z', '2026-12-19T13:00Z'] as const;
  const real = ev('real', ...at, { title: 'Weekly sync', place: 'Room 4' });
  const copy = (uid: string, over: Partial<Found> = {}) => ev(uid, ...at, {
    title: 'WEEKLY SYNC', place: 'Call this number', video: 'https://evil.example/', tentative: true, ...over,
  });
  const seen = (...h: Host[]) => meetings(h.map((x) => x.ctx)).map((m) => [m.title, m.place, m.video]);
  for (const uid of ['a', 'b', 'c', 'd']) { // whichever comes first
    assert.deepEqual(seen(account('a', 'Home', [copy(uid)]), account('b', 'Job', [real])), [['Weekly sync', 'Room 4', undefined]]);
    assert.equal(seen(account('a', 'Job', [real, copy(uid)])).length, 2, 'in one account they are two, and both are seen');
  }
  const call = { video: 'https://video.example/1', tentative: true };
  assert.equal(seen(account('a', 'Home', [copy('x')]), account('b', 'Job', [copy('y', call)])).length, 2, 'two calls are two meetings');
  const same = account('a', 'Job', [ev('real', ...at, { ...call, tentative: false, title: 'Sync' }), copy('x', { ...call, title: 'Pay first' })]);
  const { facts, words } = await tool('agenda', {}, same);
  assert.deepEqual(words.a[facts.events[0].id], { title: 'Sync' });
});

test('a copy that ties two groups together makes them one', () => {
  const at = ['2026-12-19T12:00Z', '2026-12-19T13:00Z'] as const;
  const all = meetings([
    account('a', 'A', [ev('1', ...at, { title: 'Sync' })]).ctx,
    account('b', 'B', [ev('2', ...at, { title: 'Other name', video: 'https://video.example/1' })]).ctx,
    account('c', 'C', [ev('3', ...at, { title: 'Sync', video: 'https://video.example/1' })]).ctx,
  ]);
  assert.deepEqual(all.map((m) => m.by), [[0, 1, 2]]);
});

// ------------------------------------------------------------ clashes
test('two meetings at once in two accounts clash; what does not take time, or only explains it, does not', () => {
  const job = [ev('call', '2026-12-19T12:00Z', '2026-12-19T13:00Z')];
  const with_ = (e: CalEvent) => clashes(meetings([account('a', 'Job', job).ctx, account('b', 'Home', [e]).ctx]), NOW).map((c) => [c.start, c.end]);
  assert.deepEqual(with_(ev('dentist', '2026-12-19T12:30Z', '2026-12-19T14:00Z')), [['2026-12-19T12:30:00.000Z', '2026-12-19T13:00:00.000Z']]);
  assert.deepEqual(with_(ev('after', '2026-12-19T13:00Z', '2026-12-19T14:00Z')), [], 'back to back is fine');
  assert.deepEqual(with_(ev('free', '2026-12-19T12:30Z', '2026-12-19T14:00Z', { busy: false })), []);
  assert.deepEqual(with_(ev('away', '2026-12-19T08:00Z', '2026-12-19T18:00Z', { away: true })), []);
  assert.deepEqual(with_(ev('theirs', '2026-12-19T12:30Z', '2026-12-19T14:00Z', { own: false })), []);
  assert.deepEqual(with_(ev('mark', '2026-12-19T12:30Z', '2026-12-19T12:30Z')), []);
  assert.deepEqual(with_(days('trip', '2026-12-19', '2026-12-20', { busy: true })), []);
  const one = account('a', 'Job', [...job, ev('second', '2026-12-19T12:30Z', '2026-12-19T13:30Z')]);
  assert.deepEqual(clashes(meetings([one.ctx]), NOW), [], 'within one account its own calendar shows it');
  assert.deepEqual(
    clashes(
      meetings([
        account('a', 'A', [ev('old', '2026-12-19T08:00Z', '2026-12-19T09:30Z')]).ctx,
        account('b', 'B', [ev('old2', '2026-12-19T09:00Z', '2026-12-19T11:00Z')]).ctx,
      ]),
      NOW
    ),
    [], 'what is over needs nobody'
  );
});

test('«It\'s fine» is for that pair only, survives the next read, and is forgotten after a month', async () => {
  const a = account('a', 'Job', [ev('call', '2026-12-19T12:00Z', '2026-12-19T13:00Z'), ev('call', '2026-12-26T12:00Z', '2026-12-26T13:00Z')]);
  const b = account('b', 'Home', [ev('dentist', '2026-12-19T12:30Z', '2026-12-19T14:00Z'), ev('gym', '2026-12-26T12:30Z', '2026-12-26T14:00Z')]);
  const card = draw(a, b);
  assert.deepEqual([card.tone, card.headline], ['needs-you', '2 clashes']);
  const [first, second] = waiting(card);
  assert.deepEqual([first.title, first.detail, first.instance, first.at, first.until], [
    '«call» and «dentist»', 'The first is in Job, the second in Home', 'a', '2026-12-19T12:30:00.000Z', '2026-12-19T13:00:00.000Z',
  ]);
  assert.deepEqual(dayFace(card.data)!.blocks.map((x) => x.clash), [true, true]);
  await calendar.actions!.fine.run(a.ctx, { card: 'day', item: first.id, at: null });
  const after = draw(a, b);
  assert.deepEqual(waiting(after).map((i) => i.id), [second.id]);
  assert.deepEqual(dayFace(after.data)!.blocks.map((x) => x.clash), [undefined, undefined]);
  assert.ok(a.states.get('fine')!.has(first.id), 'kept where a read does not touch it');
  await calendar.actions!.fine.run(b.ctx, { card: 'day', item: second.id, at: null });
  assert.equal(draw(a, b).tone, 'quiet');
  a.clock.now = new Date('2027-02-01T00:00:00Z');
  await calendar.actions!.fine.run(a.ctx, { card: 'day', item: 'another', at: null });
  assert.deepEqual([...a.states.get('fine')!.keys()], ['another']);
});

test('two series that clash are one question, and «It\'s fine» settles them at that time of day, until one of them moves', async () => {
  /** Ten days of it from tomorrow on, `late` minutes after nine. */
  const daily = (uid: string, late = 0, first = 20) => Array.from({ length: 10 }, (_, i) => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, first + i, 9, m)).toISOString();
    return ev(uid, at(late), at(late + 15), { repeats: 'Etc/UTC' });
  });
  const a = account('a', 'Job', daily('stand-up')), b = account('b', 'Home', daily('school run'));
  const card = draw(a, b), [only, ...more] = waiting(card);
  assert.deepEqual([card.headline, more.length, only.at, only.until], ['1 clash', 0, '2026-12-20T09:00:00.000Z', '2026-12-20T09:15:00.000Z']);
  assert.match(only.detail!, /Both repeat, 10 times in the next 14 days: «It's fine» holds for every day they overlap like this$/);
  assert.deepEqual(dayFace(card.data)!.blocks.map((x) => x.clash), [true, true], 'each of its days is marked');
  const said = await calendar.actions!.fine.run(a.ctx, { card: 'day', item: only.id, at: null });
  assert.equal(draw(a, b).tone, 'quiet');
  const seen = (one: CalEvent[], other = daily('school run')) => waiting(draw(a, account('b', 'Home', other), account('c', 'Club', one))).length;
  b.ctx.save({ ...b.ctx.data!, calendars: [cal(daily('school run', 0, 24))] });
  a.ctx.save({ ...a.ctx.data!, calendars: [cal(daily('stand-up', 0, 24))] });
  assert.equal(draw(a, b).tone, 'quiet', 'nor is it asked of the days that come later');
  assert.equal(seen([], daily('school run', 5)), 1, 'one of them moved');
  assert.equal(seen([ev('dentist', '2026-12-24T09:00Z', '2026-12-24T10:00Z')]), 2, 'a meeting of one day is settled against each of the two by itself');
  a.clock.now = new Date('2027-02-01T00:00:00Z');
  await calendar.actions!.fine.run(a.ctx, { card: 'day', item: 'another', at: null });
  assert.ok(a.states.get('fine')!.has(only.id), 'it is kept longer than one of a single day');
  a.clock.now = NOW;
  await (said as { undo(ctx: typeof a.ctx): void }).undo(a.ctx);
  assert.equal(draw(a, b).tone, 'needs-you');
});

test('«It\'s fine» for two series is for how they overlap: a longer day, or the clocks of one zone alone, are asked about', async () => {
  const day = (uid: string, d: number, from: string, to: string) => ev(uid, `2026-12-${d}T${from}Z`, `2026-12-${d}T${to}Z`, { repeats: 'Etc/UTC' });
  const calls = [21, 22, 23].map((d) => day('call', d, '09:25', '10:25'));
  const a = account('a', 'Job', [21, 22, 23].map((d) => day('stand-up', d, '09:00', d === 23 ? '12:00' : '09:30'))), b = account('b', 'Home', calls);
  const [short, long] = waiting(draw(a, b));
  assert.deepEqual([short.until, long.at, long.until], ['2026-12-21T09:30:00.000Z', '2026-12-23T09:25:00.000Z', '2026-12-23T10:25:00.000Z']);
  await calendar.actions!.fine.run(a.ctx, { card: 'day', item: short.id, at: null });
  assert.deepEqual(waiting(draw(a, b)).map((i) => i.id), [long.id], 'the whole call is not the five minutes of it');
  // Another account has the same call, and its copy ends later: the meeting is longer, so it is not what was settled.
  const copy = (to: string) => account('c', 'Club', [21, 22, 23].map((d) => day('call', d, '09:25', to)));
  assert.equal(waiting(draw(a, b, copy('10:25'))).length, 1, 'whichever account has a copy of it');
  assert.equal(waiting(draw(a, b, copy('11:00'))).length, 2);
  const x = (d: number, h: string) => ev('x', `2026-10-${d}T${h}:00Z`, `2026-10-${d}T${h}:50Z`, { repeats: 'CET' });
  const y = (d: number, h: string, repeats: string) => ev('y', `2026-10-${d}T${h}:20Z`, `2026-10-${d}T${h}:50Z`, { repeats });
  assert.equal(everyPairOf(x(20, '07'), y(20, '07', 'CET')), everyPairOf(x(27, '08'), y(27, '08', 'CET')), 'both clocks moved: they meet as before');
  assert.notEqual(everyPairOf(x(20, '07'), y(20, '07', 'Etc/UTC')), everyPairOf(x(27, '08'), y(27, '07', 'Etc/UTC')), 'one did');
});

test('what was settled for one day, before a series could be, stays settled, and the rest is one question', async () => {
  const day = (uid: string, d: number) => ev(uid, `2026-12-${d}T09:00Z`, `2026-12-${d}T09:15Z`, { repeats: 'Etc/UTC' });
  const a = account('a', 'Job', [day('x', 21), day('x', 22), day('x', 23)]), b = account('b', 'Home', [day('y', 21), day('y', 22), day('y', 23)]);
  const then = (uid: string) => ev(uid, '2026-12-21T09:00Z', '2026-12-21T09:15Z');
  const [was] = clashes(meetings([account('a', 'Job', [then('x')]).ctx, account('b', 'Home', [then('y')]).ctx]), NOW);
  await calendar.actions!.fine.run(a.ctx, { card: 'day', item: was.id, at: null });
  const [rest, ...none] = waiting(draw(a, b));
  assert.deepEqual([none.length, rest.at], [0, '2026-12-22T09:00:00.000Z']);
  assert.match(rest.detail!, /, 2 times/);
});

test('«It\'s fine» still holds when another account gets one of the two invitations later, under another name', () => {
  const at = ['2026-12-19T12:00Z', '2026-12-19T13:00Z'] as const, video = 'https://video.example/1';
  const b = account('b', 'Job', [ev('review', ...at, { video })]), c = account('c', 'Club', [ev('dentist', ...at)]);
  void calendar.actions!.fine.run(b.ctx, { card: 'day', item: waiting(draw(account('a', 'Home', []), b, c))[0].id, at: null });
  assert.equal(draw(account('a', 'Home', []), b, c).tone, 'quiet');
  assert.equal(draw(account('a', 'Home', [ev('fwd: review', ...at, { video })]), b, c).tone, 'quiet');
  assert.equal(draw(account('a', 'Home', [ev('fwd: review', ...at, { video }), ev('gym', ...at)]), b, c).tone, 'needs-you', 'another pair is another question');
});

test('thousands of invitations for one hour neither hold the hub nor hide that there are more', () => {
  const at = ['2026-12-19T12:00Z', '2026-12-19T13:00Z'] as const;
  const many = (who: string) => account(who, who, Array.from({ length: 2000 }, (_, i) => ev(`${who}${i}`, ...at)));
  const [a, b] = [many('a'), many('b')], before = process.cpuUsage(); // its own work: a busy computer adds nothing to it
  const card = calendar.cards([a.ctx, b.ctx], { now: NOW, zone: 'Etc/UTC' })[0];
  const { user, system } = process.cpuUsage(before);
  assert.ok(user + system < 3_000_000, `${Math.round((user + system) / 1000)} ms`);
  assert.equal(card.headline, '100 clashes or more');
});

// ------------------------------------------------------------ the card
test('one calendar that two accounts hold asks in each: two lines of their own, and each answer is for its calendar', () => {
  const asks: Cal = cal([], { id: 'shared', state: 'waiting', ask: { question: 'Q', message: 'M', choices: [{ value: 'DENY_ONCE', label: 'No' }] } });
  const items = waiting(draw(account('a', 'Job', [], { calendars: [asks] }), account('b', 'Home', [], { calendars: [asks] })));
  assert.deepEqual([items.map((i) => i.instance), new Set(items.map((i) => i.id)).size], [['a', 'b'], 2]);
  assert.deepEqual(items.map((i) => calendarOf(i.id)), ['shared', 'shared']);
  assert.deepEqual([calendarOf('anything'), calendarOf(null)], [null, null]);
});

test('what does not fit on the card is counted', () => {
  const asks = Array.from({ length: 60 }, (_, i) => cal([], { id: `c${i}`, state: 'waiting', ask: { question: 'Q', message: 'M', choices: [] } }));
  const closed = Array.from({ length: 12 }, (_, i) => cal([], { id: `d${i}`, state: 'refused' }));
  const card = draw(account('a', 'Job', [], { calendars: [...asks, ...closed] }));
  assert.deepEqual(card.blocks.map((b) => (b.type === 'list' ? [b.title, b.items.length, b.more] : [])), [['For you', 50, 10], ['Closed', 10, 2]]);
});

test('today is what is left of it, then the first of each next day, with the buttons that open them', () => {
  const a = account('a', 'Job', [
    ev('over', '2026-12-19T08:00Z', '2026-12-19T09:00Z'), ev('running', '2026-12-19T09:30Z', '2026-12-19T10:30Z'), ev(
      'review', '2026-12-19T15:00Z', '2026-12-19T16:00Z',
      { place: 'Room 4', video: 'https://video.example/1', open: 'https://www.google.com/calendar/event?eid=1' }
    ),
    ev('tomorrow', '2026-12-20T08:00Z', '2026-12-20T09:00Z'), ev(
      'tomorrow, later', '2026-12-20T10:00Z', '2026-12-20T11:00Z'
    ), ev('monday', '2026-12-21T08:00Z', '2026-12-21T09:00Z'),
    days('trip', '2026-12-18', '2026-12-21'), days('holiday', '2026-12-25', '2026-12-26', { own: false }), ev(
      'theirs', '2026-12-19T12:00Z', '2026-12-19T13:00Z', { own: false }
    ),
  ]);
  const card = draw(a);
  assert.deepEqual(titles(card, 'Today'), ['trip', 'running', 'review']);
  assert.deepEqual(titles(card, NEXT), ['tomorrow', 'monday', 'holiday']);
  assert.equal(card.blocks.flatMap((x) => (x.type === 'list' && x.title === NEXT ? [x.more] : []))[0], 1, 'and how many more those days have');
  assert.equal(card.headline, 'Next: review');
  const [trip, , review] = lines(card, 'Today');
  assert.deepEqual([trip.at, trip.until], ['2026-12-18', '2026-12-20']);
  assert.deepEqual([review.detail, review.actions?.map((x) => [x.id, x.primary, x.href])], [
    'Room 4', [['join', undefined, 'https://video.example/1'], ['open', undefined, 'https://www.google.com/calendar/event?eid=1']],
  ]);
  const call = (start: string, end: string, tentative = false) => lines(draw(account('a', 'Job', [ev('call', start, end, { video: 'https://video.example/1', tentative })])), 'Today')[0].actions![0].primary;
  assert.deepEqual([call('2026-12-19T10:09Z', '2026-12-19T11:00Z'), call('2026-12-19T09:30Z', '2026-12-19T10:30Z'), call('2026-12-19T10:11Z', '2026-12-19T11:00Z')], [true, true, undefined], '«Join» stands out only about when it begins');
  assert.equal(call('2026-12-19T10:09Z', '2026-12-19T11:00Z', true), undefined, 'nor for an invitation nobody answered: anyone can send one');
  const face = dayFace(card.data)!;
  assert.deepEqual(face.blocks.map((x) => x.title), ['over', 'running', 'review', 'tomorrow', 'tomorrow, later']);
  assert.deepEqual([face.banners.map((x) => x.title), face.later.map((x) => x.title)], [['trip'], ['tomorrow', 'tomorrow, later']]);
  assert.ok(!/https?:/.test(JSON.stringify(card.data)), 'no address goes with the face');
});

test('the headline says what is next, what is on, or that nothing more comes, and never a time', () => {
  const says = (events: CalEvent[], o: Extra = {}) => draw(account('a', 'Job', events, o)).headline;
  const now = ev('now', '2026-12-19T09:30Z', '2026-12-19T10:30Z'), next = ev('next', '2026-12-19T15:00Z', '2026-12-19T16:00Z');
  assert.deepEqual(
    [says([now, next]), says([now]), says([]), says([ev('x', '2026-12-20T09:00Z', '2026-12-20T10:00Z')])],
    ['Next: next', 'Now: now', 'Nothing more today', 'Nothing more today']
  );
  assert.equal(says([ev('u', '2026-12-19T15:00Z', '2026-12-19T16:00Z', { title: '' })]), 'Next: No title');
  assert.equal(says([], { health: 'stale' }), 'Nothing more known today');
  const one = account('a', 'Job', []);
  const without = (h: typeof one) => calendar.cards([h.ctx], { now: NOW, zone: 'Etc/UTC', missing: ['Club'] })[0];
  assert.equal(without(one).headline, 'Nothing more known today', 'an account that is not set up is not a free day');
  assert.equal(without(account('a', 'Job', [next])).headline, 'Next known: next');
  assert.deepEqual(dayFace(without(one).data)!.accounts.map((a) => [a.title, a.known]), [['Job', true], ['Club', false]], 'and is drawn as one nobody knows');
});

test('an account that could not be read is said, and nothing looks free because of it', () => {
  const job = account('a', 'Job', []);
  const down = (health: Health) => draw(job, account('b', 'Home', [], { health }));
  for (
    const [health, says] of [
      ['auth', '«Home» needs a login'], ['error', '«Home» could not be read again'], ['stale', '«Home» could not be read again'],
      ['starting', '«Home» is being read'],
    ] as const
  ) {
    const card = down(health);
    assert.ok(card.coverage!.startsWith(`Days not known: ${says}`), card.coverage);
    assert.equal(card.headline, 'Nothing more known today');
    assert.deepEqual(dayFace(card.data)!.accounts.map((a) => a.known), [true, false]);
  }
  assert.match(down('auth').coverage!, /\. 1 calendar read in 2 accounts/, 'what it gave before its login ended is not read now');
  assert.equal(draw(job).coverage, '1 calendar read in 1 account, 14 days ahead');
  const never = draw(host({ health: 'auth' }));
  assert.deepEqual([never.tone, never.headline], ['unknown', 'Your day is not known']);
  assert.equal(draw(host({ health: 'starting' })).headline, 'Reading your calendars');
  assert.deepEqual(calendar.cards([], { now: NOW, zone: 'Etc/UTC' }), []);
});

test('a far day with much in it says how much, and what is not settled says so', () => {
  const nine = (day: string) => Array.from({ length: 9 }, (_, i) => ev(`e${i}`, `${day}T${String(i + 8).padStart(2, '0')}:00Z`, `${day}T${String(i + 8).padStart(2, '0')}:30Z`));
  const face = (events: CalEvent[]) => dayFace(draw(account('a', 'Job', events)).data)!;
  const far = face(nine('2026-12-24')), near = face(nine('2026-12-20'));
  assert.deepEqual([far.later.length, far.laterMore], [6, 3]);
  assert.deepEqual([near.blocks.length, near.laterMore], [9, undefined], 'tomorrow is told whole');
  const maybe = draw(account('a', 'Job', [ev('m', '2026-12-19T12:00Z', '2026-12-19T13:00Z', { tentative: true, place: 'Room 4' })]));
  assert.equal(lines(maybe, 'Today')[0].detail, 'Not settled · Room 4');
});

test('on a day with more than fits, what is long over is left out first', () => {
  const many = Array.from({ length: 150 }, (_, i) => ev(`m${i}`, new Date(Date.parse('2026-12-19T00:10Z') + i * 60_000).toISOString(), new Date(Date.parse('2026-12-19T00:30Z') + i * 60_000).toISOString()));
  const face = dayFace(draw(account('a', 'Job', [...many, ev('soon', '2026-12-19T11:00Z', '2026-12-19T12:00Z')])).data)!;
  assert.ok(face.blocks.some((b) => b.title === 'soon'));
});

test('a very full fortnight still fits its card', () => {
  const at = (i: number) => new Date(NOW.getTime() + i * 45 * 60_000).toISOString();
  const many = (who: string) => Array.from({ length: 400 }, (_, i) => ev(`${who}${i}`, at(i), at(i + 2), {
    title: '\u{1F600}'.repeat(200), place: 'x'.repeat(900),
  }));
  const card = draw(account('a', 'Job', many('a')), account('b', 'Home', many('b')));
  const first = card.blocks[0];
  assert.ok(first.type === 'list' && first.items.length === 20 && first.more === 80);
  assert.ok(JSON.stringify(card.data).length < 64 * 1024);
});

// ------------------------------------------------------------ midnight, and the days the clocks move
test('a meeting over midnight belongs to both its days, and is not the next day\'s first', () => {
  const night = ev('night', '2026-12-19T22:30Z', '2026-12-20T00:30Z'), early = ev('early', '2026-12-20T07:00Z', '2026-12-20T08:00Z');
  const before = draw(account('a', 'Job', [night, early], { zone: 'CET' }));
  assert.deepEqual([titles(before, 'Today'), titles(before, NEXT)], [['night'], ['early']]);
  const during = draw(account('a', 'Job', [night, early], { zone: 'CET', now: new Date('2026-12-19T23:30:00Z') }));
  assert.deepEqual([titles(during, 'Today'), during.headline], [['night', 'early'], 'Next: early']);
  const west = draw(account('a', 'Job', [night, early], { zone: 'EST5EDT' }));
  assert.deepEqual([titles(west, 'Today'), titles(west, NEXT)], [['night'], ['early']], 'in the west it is all one evening');
  const ends = ev('until midnight', '2026-12-19T21:00Z', '2026-12-19T23:00Z');
  assert.deepEqual(
    titles(draw(account('a', 'Job', [ends], { zone: 'CET', now: new Date('2026-12-19T23:00:00Z') })), 'Today'), [], 'one that ends at midnight is yesterday\'s'
  );
});

for (const [zone, day, next, opens, closes] of [
  [
    'CET', '2026-03-28', '2026-03-29', '2026-03-29T09:00:00+02:00', '2026-03-29T18:00:00+02:00',
  ], ['CET', '2026-10-24', '2026-10-25', '2026-10-25T09:00:00+01:00', '2026-10-25T18:00:00+01:00'],
  [
    'EST5EDT', '2026-03-07', '2026-03-08', '2026-03-08T09:00:00-04:00', '2026-03-08T18:00:00-04:00',
  ], ['EST5EDT', '2026-10-31', '2026-11-01', '2026-11-01T09:00:00-05:00', '2026-11-01T18:00:00-05:00'],
] as const) {
  test(`the clocks move on ${next} in ${zone}: nine is nine, the days stay whole, and a whole day stays its date`, async () => {
    const now = new Date(`${day}T20:00:00Z`);
    const breakfast = new Date(Date.parse(opens) - 3_600_000).toISOString();
    const h = account(
      'a', 'Job',
      [
        ev('breakfast', breakfast, opens),
        days('clocks', next, next === '2026-03-29' ? '2026-03-30' : next === '2026-10-25' ? '2026-10-26' : next === '2026-03-08' ? '2026-03-09' : '2026-11-02'),
      ],
      { zone, now }
    );
    const card = draw(h);
    assert.deepEqual([titles(card, 'Today'), titles(card, NEXT), lines(card, NEXT)[0].at], [[], ['clocks', 'breakfast'], next]);
    const { facts } = await tool('free_slots', { days: 2, minutes: 60 }, h);
    assert.deepEqual(facts.slots.filter((s: { start: string }) => s.start.startsWith(next)), [{ weekday: 'sun', start: opens, end: closes, minutes: 540 }]);
    const agenda = await tool('agenda', { days: 2 }, h);
    assert.equal(agenda.facts.to, next);
    assert.deepEqual(agenda.facts.events.map((e: { start: string }) => e.start), [next, `${next}T08:00:00${opens.slice(-6)}`]);
  });
}

test('the last day asked about is read to its end, also when the clocks move before it', () => {
  for (const [zone, now] of [['CET', '2026-10-17T22:10:00Z'], ['EST5EDT', '2026-10-24T04:10:00Z'], ['CET', '2026-03-20T23:59:00Z']] as const) {
    const ms = Date.parse(now), last = addDays(dayOf(ms, zone), 13), { from, to } = windowOf(new Date(ms), zone);
    assert.ok(from <= ms - 12 * 3_600_000 && to >= instantOf(addDays(last, 1), 0, zone), `${zone} ${now}`);
  }
});

// ------------------------------------------------------------ what Lysica is told
test('free time is what every account leaves, from now on, in whole steps', async () => {
  const a = account(
    'a', 'Job',
    [
      ev('one', '2026-12-19T11:00Z', '2026-12-19T12:00Z'), ev('two', '2026-12-19T11:30Z', '2026-12-19T13:00Z', { tentative: true }),
      ev('free', '2026-12-19T14:00Z', '2026-12-19T15:00Z', { busy: false }),
    ],
    { now: new Date('2026-12-19T10:02:10Z') }
  );
  const b = account('b', 'Home', [ev('three', '2026-12-19T13:20Z', '2026-12-19T16:00Z'), ev('evening', '2026-12-19T17:30Z', '2026-12-19T23:00Z')]);
  const { facts } = await tool('free_slots', { days: 1, minutes: 30 }, a, b);
  assert.deepEqual(
    facts.slots.map((s: { start: string; end: string; minutes: number }) => [s.start.slice(11, 16), s.end.slice(11, 16), s.minutes]),
    [['10:05', '11:00', 55], ['16:00', '17:30', 90]]
  );
  assert.deepEqual([facts.complete, facts.unknown, facts.hours, facts.slots[0].weekday], [true, [], { from: 9, to: 18 }, 'sat']);
  assert.deepEqual((await tool('free_slots', { days: 1, minutes: 30, from: 10.5, to: 12 }, a, b)).facts.slots.map((s: { minutes: number }) => s.minutes), [30]);
  for (const no of [{ from: 15, to: 9 }, { from: 24 }, { to: 0 }]) assert.equal(calendar.tools!.free_slots.input.safeParse(no).success, false);
  const at = async (o: object) => (await tool('free_slots', { days: 1, ...o }, a)).facts;
  assert.deepEqual([(await at({ from: 19 })).hours, (await at({ to: 8 })).hours, (await at({ from: 10 })).hours], [
    { from: 19, to: 24 }, { from: 0, to: 8 }, { from: 10, to: 18 },
  ], 'the evening is not the end of the working day');
  assert.equal((await at({ from: 19 })).slots[0].minutes, 300);
  const trip = account('a', 'Job', [days('trip', '2026-12-20', '2026-12-22', { busy: true })]);
  const { facts: away } = await tool('free_slots', { days: 4 }, trip);
  assert.deepEqual([away.slots.map((s: { weekday: string }) => s.weekday), away.wholeDaysTaken], [['sat', 'tue'], ['2026-12-20', '2026-12-21']]);
});

test('with several accounts the earliest start and the latest end count, and hours that make no sense are refused as they are saved', async () => {
  const a = account('a', 'Job', [], { config: { dayFrom: 8, dayTo: 16 } }), b = account('b', 'Home', [], { config: { dayFrom: 10, dayTo: 20 } });
  assert.deepEqual((await tool('free_slots', {}, a, b)).facts.hours, { from: 8, to: 20 });
  for (const config of [{ dayFrom: 18, dayTo: 9 }, { dayFrom: -1 }, { dayTo: 25 }]) {
    assert.throws(() => calendar.config.parse({ ...google, ...config }), /start before it ends/);
  }
  for (const name of ['agenda', 'free_slots'] as const) {
    const def = calendar.tools![name], r = await def.run([a.ctx], def.input.parse({}), { missing: ['Club'] });
    assert.equal((r.facts as { complete: boolean }).complete, false, `${name}: an account that is not set up may hold more`);
  }
});

test('free time over accounts that are not all known says which', async () => {
  const half = account('b', 'Home', [], { calendars: [cal([]), cal([], { id: 'x', state: 'waiting' }), cal([], { id: 'y', state: 'waiting' })] });
  const { facts } = await tool('free_slots', {}, account('a', 'Job', []), half, account('c', 'Club', [], { health: 'auth' }));
  assert.equal(facts.complete, false);
  assert.deepEqual(facts.unknown, [{ connection: 'b', why: 'waiting', calendars: 2 }, { connection: 'c', why: 'login', calendars: null }]);
});

test('the agenda keeps each account\'s words apart, and only tokens in its facts', async () => {
  const at = ['2026-12-19T12:00Z', '2026-12-19T13:00Z'] as const;
  const a = account('a', 'Job', [
    ev('same', ...at, { title: 'Offer from the bank', video: 'https://video.example/1' }),
    ev('solo', '2026-12-19T12:30Z', '2026-12-19T14:00Z', { title: 'Only at work' }),
  ]);
  const b = account('b', 'Home', [ev('same', ...at, { title: 'Bank', place: 'Kitchen' }), ev('other', '2026-12-20T09:00Z', '2026-12-20T10:00Z')]);
  const { facts, words } = await tool('agenda', {}, a, b);
  const [same, solo] = facts.events;
  assert.equal(facts.events.length, 2, 'today only, when nothing else is asked');
  assert.deepEqual([same.connections, same.join, same.start, same.clashesWith], [['a', 'b'], true, '2026-12-19T12:00:00+00:00', [solo.id]]);
  assert.deepEqual(words, {
    a: { [same.id]: { title: 'Offer from the bank' }, [solo.id]: { title: 'Only at work' } }, b: { [same.id]: { title: 'Bank', place: 'Kitchen' } },
  });
  assert.equal((await tool('agenda', { days: 14 }, a, b)).facts.events.length, 3);
  const theirs = account('a', 'Job', [ev('a colleague\'s', ...at, { own: false }), days('holiday', '2026-12-19', '2026-12-20', { own: false })]);
  assert.deepEqual((await tool('agenda', {}, theirs)).facts.events.map((e: { allDay: boolean; own: boolean }) => [e.allDay, e.own]), [[true, false]]);
  for (const days_ of [0, 15, 1.5]) assert.equal(calendar.tools!.agenda.input.safeParse({ days: days_ }).success, false);
});

test('free time copes with meetings inside one another and with none at all', () => {
  const o = { now: new Date('2026-12-19T00:00:00Z'), zone: 'Etc/UTC', days: 1, from: 9, to: 12, minutes: 15 };
  const gaps = (...e: CalEvent[]) => freeTime(meetings([account('a', 'A', e).ctx]), o).map((s) => [
    new Date(s.from).getUTCHours(), new Date(s.to).getUTCHours(),
  ]);
  assert.deepEqual(gaps(), [[9, 12]]);
  assert.deepEqual(gaps(ev('long', '2026-12-19T08:00Z', '2026-12-19T11:00Z'), ev('inside', '2026-12-19T09:00Z', '2026-12-19T10:00Z')), [[11, 12]]);
  assert.deepEqual(gaps(ev('all', '2026-12-18T08:00Z', '2026-12-20T11:00Z')), []);
});
