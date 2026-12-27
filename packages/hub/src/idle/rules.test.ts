// The one verdict on a worker that stands still (ADR-038), row by row: what keeps her from being told comes before what is due.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORKER_PREFERENCES, WORKER_STEPS, type AccountInfo } from '@fleet/protocol';
import { decidedWords } from './decisions.ts';
import { IDLE, runsLow, verdict, type Kept, type Standing } from './rules.ts';

const NOW = 10 * 3_600_000;
const s = (over: Partial<Standing> = {}): Standing => ({ state: 'idle', stop: 'x', seen: 0, ownerAt: null, ownerTypes: false, waits: null, named: false, coming: false, tasked: false, sent: false, hears: false, dismissed: false, ...over });
const says = (over: Partial<Standing>, kept: Partial<Kept> = {}) => { const v = verdict(s(over), { rounds: 0, ...kept }, NOW); return v.does === 'nothing' ? v.why : v.does === 'ask' ? `ask: ${v.why}` : v.does; };
const told = (ago: number, times: number, stop = 'x') => ({ told: { stop, at: NOW - ago, times } });

test('ADR-038 (2) (3) (5) (6): what is done about a worker that stands still', () => {
  const rows: Array<[string, Partial<Standing>, Partial<Kept>]> = [
    ['tell', {}, {}],
    ['too-soon', { seen: NOW - IDLE.afterMs.idle + 1 }, {}],
    ['tell', { state: 'awaiting-permission', seen: NOW - IDLE.afterMs['awaiting-permission'] }, {}],
    ['card', { waits: 'card' }, told(3_600_000, 2)], ['suggestion', { waits: 'suggestion' }, {}], ['cut-work', { waits: 'cut-work' }, {}],
    // The hub's own question says that it is idle, no more.
    ['card', {}, { card: { id: 'c', stop: 'x' } }], ['card', {}, { card: { id: 'c', stop: 'before' }, rounds: IDLE.rounds }], ['tell', { state: 'awaiting-permission' }, { card: { id: 'c', stop: 'x' } }], ['tell', { state: 'limited' }, { card: { id: 'c', stop: 'x' } }],
    ['on-its-way', { coming: true }, {}],
    ['task', { tasked: true }, {}], ['tell', { tasked: true, state: 'awaiting-permission' }, {}],
    ['owner-there', { ownerTypes: true }, {}], ['owner-there', { ownerAt: NOW - IDLE.ownerMs + 1 }, {}], ['tell', { ownerAt: NOW - IDLE.ownerMs }, {}],
    ['left', {}, { left: { stop: 'x', until: NOW + 1 } }], ['tell', {}, { left: { stop: 'x', until: NOW } }], ['tell', {}, { left: { stop: 'before', until: NOW + 1 } }],
    ['told', {}, told(IDLE.stepMs - 1, 1)], ['tell', {}, told(IDLE.stepMs, 1)], ['ask: no-step', {}, told(IDLE.stepMs, 2)], ['tell', {}, told(0, 2, 'before')],
    ['told', { state: 'limited' }, told(IDLE.stepMs, 2)],
    ['ask: rounds', {}, { rounds: IDLE.rounds }], ['tell', { state: 'awaiting-permission' }, { rounds: IDLE.rounds }],
    ['owner-asked', {}, { silent: 'x' }], ['tell', {}, { silent: 'before' }], ['owner-asked', {}, { silent: 'before', rounds: IDLE.rounds }],
    ['owner-asked', { dismissed: true }, {}],
    ['owner-asked', {}, { stays: true }], ['tell', { sent: true }, { stays: true }],
    ['told', { hears: true }, told(IDLE.stepMs, 2)], ['told', { hears: true }, { rounds: IDLE.rounds }],
    // The clock was set back a day: nothing waits for that time to come again.
    ['tell', { seen: NOW + 24 * 3_600_000, ownerAt: NOW + 24 * 3_600_000 }, { ...told(-24 * 3_600_000, 1), left: { stop: 'x', until: NOW + 48 * 3_600_000 } }],
  ];
  assert.deepEqual(rows.map(([, over, kept]) => says(over, kept)), rows.map(([want]) => want));
});

test('ADR-042: where a card that names it waits, the owner is asked no second question about it, and she is told of it as before', () => {
  const rows: Array<[string, Partial<Standing>, Partial<Kept>]> = [
    ['card', { named: true }, told(IDLE.stepMs, 2)], ['card', { named: true }, { rounds: IDLE.rounds }],
    ['tell', { named: true }, {}], ['tell', { named: true }, told(IDLE.stepMs, 1)], ['told', { named: true }, told(IDLE.stepMs - 1, 1)],
    // A permission or a limit it runs into is in the owner's tray as it is, with or without that card.
    ['told', { named: true, state: 'limited' }, told(IDLE.stepMs, 2)], ['tell', { named: true, state: 'awaiting-permission' }, { rounds: IDLE.rounds }],
  ];
  assert.deepEqual(rows.map(([, over, kept]) => says(over, kept)), rows.map(([want]) => want));
});

test('ADR-038 (7): her account runs low from 80 % of its five hours or 90 % of its week, for as long as that window lasts; what is not known holds nothing back', () => {
  const iso = (ms: number) => new Date(ms).toISOString(), H = 3_600_000;
  const low = (sessionPct: number | null, weekPct: number | null, more: object = {}) => runsLow({ status: 'ready', usage: { sessionPct, weekPct, observedAt: iso(NOW - H), source: 'statusline', ...more } } as unknown as AccountInfo, NOW);
  assert.deepEqual([low(79, 89), low(80, 0), low(0, 90), low(null, null), runsLow(undefined, NOW)], [false, true, true, false, false]);
  assert.deepEqual([low(85, 0, { sessionResetsAt: iso(NOW + 1) }), low(85, 0, { sessionResetsAt: iso(NOW) }), low(85, 0, { observedAt: iso(NOW - 5 * H) })], [true, false, false], 'its window is over: nobody read it since, and while she is told nothing nobody would');
});

test('ADR-038: no words Fleet proposes are longer than a preference may be, however long its domain\'s name; a yes to have one go on names what still takes the owner, and none to a permission is proposed', () => {
  for (const step of WORKER_STEPS) for (const yes of [true, false]) assert.ok((decidedWords(step, yes, 'x'.repeat(60)) ?? '').length <= WORKER_PREFERENCES.chars, step);
  assert.match(decidedWords('go-on', true, 'x'.repeat(60))!, /; still ask me for money, messages, logins and what cannot be undone\.$/);
  assert.deepEqual(WORKER_STEPS.flatMap((step) => [true, false].filter((yes) => decidedWords(step, yes, null) === null).map((yes) => [step, yes])), [['answer', true]]);
  assert.match(decidedWords('end', true, null)!, /: end one you started .*; any other takes my yes on a card, or a rule\.$/);
});
