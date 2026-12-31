// How a computer stands from one reading to the next (E-11), on made-up readings 10 s apart: when a program starts and is
// over, and when memory is short and enough again, each told once and none for what only moves to and fro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PresenceFile, programKey } from '@fleet/protocol';
import { next, NOTHING, type Stand } from './rules.ts';

const GB = 1000;
/** Readings one after another: what runs, how much is free, and how many seconds after the one before. */
function readings(file: Partial<PresenceFile>, totalMb = 32 * GB) {
  let stand: Stand = NOTHING, list = PresenceFile.parse(file), s = 0;
  const at = () => new Date(Date.parse('2030-01-01T12:00:00Z') + s * 1000).toISOString();
  return {
    write(to: Partial<PresenceFile>) { list = PresenceFile.parse(to); },
    /** The programs that count as running, each with the second it is counted from, and whether memory is short. */
    see(o: { runs?: string[]; freeMb?: number; after?: number } = {}) {
      s += o.after ?? 10;
      stand = next(stand, list, { running: new Set((o.runs ?? []).map(programKey)), freeMb: o.freeMb ?? totalMb, totalMb, ms: 1e6 + s * 1000, at: at() });
      return [[...stand.programs.values()].map((p) => `${p.name} ${(Date.parse(p.since) - Date.parse('2030-01-01T12:00:00Z')) / 1000}`).join(), stand.low === undefined ? 'unknown' : stand.low ? `short ${stand.low.belowMb}` : 'enough'] as const;
    },
  };
}

test('E-11 AC-1: a program of the list runs from the first reading that has it, however it is spelled, and is over once none had it for a minute', () => {
  const r = readings({ programs: ['Game.exe', 'video-call'] });
  assert.equal(r.see({ runs: ['notes.exe'] })[0], '');
  assert.equal(r.see({ runs: ['notes.exe', 'GAME.EXE'] })[0], 'Game.exe 20', 'as the owner spells it');
  assert.equal(r.see({ runs: ['game', 'Video-Call.exe'] })[0], 'Game.exe 20,video-call 30');
  for (let i = 0; i < 6; i++) assert.equal(r.see({ runs: ['video-call'] })[0], 'Game.exe 20,video-call 30', `${i * 10} s gone`);
  assert.equal(r.see({ runs: ['video-call'] })[0], 'video-call 30', 'a minute gone');
  assert.equal(r.see({ runs: ['video-call', 'game.exe'] })[0], 'Game.exe 110,video-call 30', 'and it started again');
});

test('E-11 AC-1: a program that starts itself anew within the minute never stopped, however often', () => {
  const r = readings({ programs: ['game.exe'] });
  r.see({ runs: ['game.exe'] });
  for (let i = 0; i < 5; i++) {
    for (let gone = 0; gone < 5; gone++) assert.equal(r.see()[0], 'game.exe 10');
    assert.equal(r.see({ runs: ['game.exe'] })[0], 'game.exe 10');
  }
});

test('E-11 AC-1: one taken off the list is over at once, one written in two spellings is one, and one only respelled runs on', () => {
  const r = readings({ programs: ['game.exe', 'GAME', 'video-call.exe'] });
  const runs = ['game.exe', 'video-call.exe'];
  assert.equal(r.see({ runs })[0], 'game.exe 10,video-call.exe 10');
  r.write({ programs: ['Game'] });
  assert.equal(r.see({ runs })[0], 'Game 10');
});

test('E-11 AC-3: memory is short once it was under the threshold for 30 s, and enough again once it was a quarter above it for a minute', () => {
  const r = readings({ freeMemoryMb: 3000 });
  for (let i = 0; i < 7; i++) assert.equal(r.see({ freeMb: 9000 })[1], i < 6 ? 'unknown' : 'enough', `${i * 10} s`);
  assert.equal(r.see({ freeMb: 2999 })[1], 'enough');
  assert.equal(r.see({ freeMb: 2999, after: 29 })[1], 'enough', '29 s');
  assert.equal(r.see({ freeMb: 2999, after: 1 })[1], 'short 3000', '30 s');
  for (const freeMb of [3000, 3749, 100]) assert.equal(r.see({ freeMb, after: 300 })[1], 'short 3000', `${freeMb} MB for long`);
  assert.equal(r.see({ freeMb: 3750 })[1], 'short 3000');
  assert.equal(r.see({ freeMb: 3750, after: 59 })[1], 'short 3000', '59 s');
  assert.equal(r.see({ freeMb: 3750, after: 1 })[1], 'enough', '60 s');
});

test('E-11 AC-3: free memory that moves around a line starts its wait anew each time it is back', () => {
  const r = readings({ freeMemoryMb: 3000 });
  for (let i = 0; i < 7; i++) r.see({ freeMb: 9000 });
  for (let i = 0; i < 20; i++) assert.equal(r.see({ freeMb: i % 3 ? 2900 : 3100 })[1], 'enough');
  for (let i = 0; i < 4; i++) r.see({ freeMb: 2900 });
  for (let i = 0; i < 20; i++) assert.equal(r.see({ freeMb: i % 6 ? 3800 : 3700 })[1], 'short 3000');
});

test('E-11 AC-3: a threshold close to all the memory there is can still end, and a computer that slept between two readings is judged by them', () => {
  const r = readings({ freeMemoryMb: 7000 }, 8000);
  r.see({ freeMb: 5000 });
  assert.equal(r.see({ freeMb: 5000, after: 3600 })[1], 'short 7000', 'under it before the sleep and after');
  r.see({ freeMb: 7500 });
  assert.equal(r.see({ freeMb: 7500, after: 60 })[1], 'enough', 'halfway to all of it, where a quarter above would be more than there is');
});

test('E-11 AC-5: a node that has just started does not know how memory stands until it held long enough on one side; between the two lines it goes on not knowing', () => {
  const short = readings({ freeMemoryMb: 3000 });
  assert.deepEqual([0, 1, 2, 3].map(() => short.see({ freeMb: 2000 })[1]), ['unknown', 'unknown', 'unknown', 'short 3000']);
  const between = readings({ freeMemoryMb: 3000 });
  for (let i = 0; i < 20; i++) assert.equal(between.see({ freeMb: 3500 })[1], 'unknown');
});

test('E-11 AC-3: without a threshold memory is never short, and a new one is judged from then on; the old one stands until that is settled', () => {
  const r = readings({ programs: ['game.exe'] });
  assert.equal(r.see({ freeMb: 1 })[1], 'enough');
  r.write({ freeMemoryMb: 3000 });
  assert.deepEqual([0, 1, 2, 3].map(() => r.see({ freeMb: 2000 })[1]), ['enough', 'enough', 'enough', 'short 3000']);
  r.write({ freeMemoryMb: 1000 });
  assert.equal(r.see({ freeMb: 2000 })[1], 'short 3000');
  assert.equal(r.see({ freeMb: 2000, after: 60 })[1], 'enough');
  r.write({});
  assert.equal(r.see({ freeMb: 1 })[1], 'enough');
});
