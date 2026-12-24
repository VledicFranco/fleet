// The set of journeys as it is written down: whole, each with its limit, each record with its task.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JOURNEYS } from './journeys.ts';
import { costText } from './rules.ts';
import { WAYS } from './walks.ts';

const run = JOURNEYS.filter((j) => !j.waits);

test('U-11 AC-1: at least ten journeys run, each from the owner\'s words to the finished result, with the screens it crosses', () => {
  assert.ok(run.length >= 10, `${run.length} run`);
  assert.deepEqual(JOURNEYS.map((j) => j.n), JOURNEYS.map((_, i) => i + 1));
  for (const { n, says, over, screens } of JOURNEYS) assert.ok(says && /^(known|done) when /.test(over) && screens.length && screens.every(Boolean), `journey ${n}`);
});

test('U-11 AC-2: each journey states the most seconds and touches it may take on a phone', () => {
  for (const { n, limit } of JOURNEYS) assert.ok(limit.seconds > 0 && limit.touches > 0 && limit.touches <= 2, `journey ${n}`);
});

test('U-11 AC-6: a record names a task of the roadmap and what has to change, and excuses only a journey that is walked and misses', () => {
  for (const { n, limit, record } of JOURNEYS.filter((j) => j.record)) {
    assert.ok(run.some((j) => j.n === n), `journey ${n} is walked`);
    assert.match(record!.task, /^[A-Z]-\d+$/);
    assert.ok(record!.why && (record!.stops || record!.seconds > limit.seconds || record!.touches > limit.touches), `journey ${n}`);
  }
});

test('every journey that is run has a way, and no other', () => assert.deepEqual(Object.keys(WAYS).map(Number), run.map((j) => j.n)));

test('the README has the journeys, their limits and their records as they are here', () => {
  const rows = JOURNEYS.map((j) => `| ${j.n} | «${j.says}» | ${j.over} | ${j.screens.join(', ')} | ${costText(j.limit)} | ${j.waits ? `not run: ${j.waits}` : j.record ? `${costText(j.record)}: ${j.record.task}, ${j.record.why}` : 'within it'} |`);
  const said = fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^\| \d/.test(l));
  assert.deepEqual(said, rows);
});
