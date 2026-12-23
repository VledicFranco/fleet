// What local CI says of how busy the computer was (load.mjs): the numbers from two readings of its CPUs and from what each
// lane says of itself. That a run says them next to a red verdict, and keeps them: run.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { before, cpuLine, cpuOf, during, reading, taken, takenNow, words } from './load.mjs';

/** 8 cores that were idle this long so far, `at` seconds in. */
const at = (sec, idle) => reading(Array.from({ length: 8 }, () => ({ times: { user: 1, nice: 0, sys: 1, irq: 0, idle: (idle / 8) * 1000 } })), sec * 1000);

test('the cores taken are all those that were not idle, whoever took them', async () => {
  assert.equal(taken(at(10, 100), at(20, 140)), 4);
  assert.equal(taken(at(10, 100), at(20, 100)), 8, 'none idle: all of them');
  assert.equal(taken(at(10, 100), at(20, 181)), 0, 'a system that counts in steps can say more than there is');
  assert.equal(taken(at(10, 100), at(10, 100)), 0, 'no time between them');
  const reads = [at(0, 0), at(0.5, 1)];
  assert.equal(await takenNow(() => reads.shift(), async (ms) => assert.equal(ms, 500)), 6);
  const now = reading();
  assert.ok(now.cores > 0 && now.idle > 0 && now.at > 0, 'this computer\'s own');
});

test('a lane says the CPU it had and what it was held to, in a line of its run\'s own; none where the kernel does not say or the lane did not end', () => {
  assert.match(cpuLine('n1'), /^printf '@@n1 cpu %s %s\\n' "\$\(cat \/sys\/fs\/cgroup\/cpu\.max .*usage_usec/);
  assert.deepEqual(cpuOf('x\n@@n1 cpu max 100000 65400000\n', 'n1'), { seconds: 65, held: null });
  assert.deepEqual(cpuOf('@@n1 cpu 150000 100000 65400000\n', 'n1'), { seconds: 65, held: 1.5 });
  for (const none of ['@@n1 cpu  \n', '@@other cpu max 100000 5\n', '', 'said: @@n1 cpu max 100000 5\n']) assert.equal(cpuOf(none, 'n1'), null, none);
});

test('before it starts a run says what other work takes, from a quarter of the computer on', () => {
  assert.equal(before(7.9, 32), null);
  assert.equal(before(8, 32), "other work takes 8.0 of this computer's 32 cores: this run is slower beside it");
});

test('next to a red verdict: what other work had is all that was taken but the lanes\' own, and a lane held from outside is named', () => {
  const lanes = [{ name: 'unit', cpu: { seconds: 20, held: 1 } }, { name: 'e2e-1', cpu: { seconds: 10, held: null } }];
  const load = during({ from: at(10, 100), to: at(20, 120), lanes, busy: 2.04 });
  assert.deepEqual(load, { cores: 8, before: 2, others: 3 }, '6 were taken, and the lanes had 3 of them');
  assert.equal(words(load, lanes), "other work took 3.0 of this computer's 8 cores while this run worked; something outside this run held its containers to fewer cores (docker update): unit to 1");
  assert.equal(during({ from: at(10, 100), to: at(20, 180), lanes, busy: 0 }).others, 0, 'never less than none');
  const cut = [lanes[0], { name: 'e2e-1', cpu: null }];
  const some = during({ from: at(10, 100), to: at(20, 120), lanes: cut, busy: 2 });
  assert.equal(some.others, null, 'what a lane did not say would be told as other work');
  assert.match(words(some, cut), /^other work took 2\.0 of this computer's 8 cores before this run; a lane that did not end leaves the rest unsaid; .*unit to 1$/);
});
