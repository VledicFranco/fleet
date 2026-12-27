// The one verdict on a worker that stands still (ADR-038), row by row: what keeps her from being told comes before what is due.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE, runsLow, verdict, type Kept, type Standing } from './rules.ts';

const NOW = 10 * 3_600_000;
const s = (over: Partial<Standing> = {}): Standing => ({ state: 'idle', stop: 'x', seen: 0, ownerAt: null, ownerTypes: false, waits: null, coming: false, tasked: false, dismissed: false, ...over });
const says = (over: Partial<Standing>, kept: Partial<Kept> = {}) => { const v = verdict(s(over), { rounds: 0, ...kept }, NOW); return v.does === 'nothing' ? v.why : v.does === 'ask' ? `ask: ${v.why}` : v.does; };
const told = (ago: number, times: number, stop = 'x') => ({ told: { stop, at: NOW - ago, times } });

test('ADR-038 (2) (3) (5) (6): what is done about a worker that stands still', () => {
  const rows: Array<[string, Partial<Standing>, Partial<Kept>]> = [
    ['tell', {}, {}],
    ['too-soon', { seen: NOW - IDLE.afterMs.idle + 1 }, {}],
    ['tell', { state: 'awaiting-permission', seen: NOW - IDLE.afterMs['awaiting-permission'] }, {}],
    ['card', { waits: 'card' }, told(3_600_000, 2)], ['suggestion', { waits: 'suggestion' }, {}], ['cut-work', { waits: 'cut-work' }, {}],
    ['card', {}, { card: { id: 'c', stop: 'x' } }],
    ['on-its-way', { coming: true }, {}],
    ['task', { tasked: true }, {}], ['tell', { tasked: true, state: 'awaiting-permission' }, {}],
    ['owner-there', { ownerTypes: true }, {}], ['owner-there', { ownerAt: NOW - IDLE.ownerMs + 1 }, {}], ['tell', { ownerAt: NOW - IDLE.ownerMs }, {}],
    ['left', {}, { left: { stop: 'x', until: NOW + 1 } }], ['tell', {}, { left: { stop: 'x', until: NOW } }], ['tell', {}, { left: { stop: 'before', until: NOW + 1 } }],
    ['told', {}, told(IDLE.stepMs - 1, 1)], ['tell', {}, told(IDLE.stepMs, 1)], ['ask: no-step', {}, told(IDLE.stepMs, 2)], ['tell', {}, told(0, 2, 'before')],
    ['told', { state: 'limited' }, told(IDLE.stepMs, 2)],
    ['ask: rounds', {}, { rounds: IDLE.rounds }], ['tell', { state: 'awaiting-permission' }, { rounds: IDLE.rounds }],
    ['owner-asked', {}, { silent: 'x' }], ['tell', {}, { silent: 'before' }], ['owner-asked', {}, { silent: 'before', rounds: IDLE.rounds }],
    ['owner-asked', { dismissed: true }, {}],
  ];
  assert.deepEqual(rows.map(([, over, kept]) => says(over, kept)), rows.map(([want]) => want));
});

test('ADR-038 (7): her account runs low from 80 % of its five hours or 90 % of its week; what is not known holds nothing back', () => {
  const low = (sessionPct: number | null, weekPct: number | null) => runsLow({ usage: { sessionPct, weekPct, observedAt: '', source: 'probe' } });
  assert.deepEqual([low(79, 89), low(80, 0), low(0, 90), low(null, null), runsLow(undefined)], [false, true, true, false, false]);
});
