// What a test of the set leaves running when it goes wrong: nothing. On Linux and macOS it would stay on the owner's computer.
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { Fleet } from '../harness.ts';
import { onStages } from './staged.ts';

/** The hubs and computers this process has started and not ended, each by its command line. */
const running = (): string[] => execFileSync('ps', ['-A', '-ww', '-o', 'ppid=,command=']).toString().split('\n').filter((l) => Number.parseInt(l, 10) === process.pid && /\/bin\/fleet-/.test(l));

test('a walk that throws leaves no Fleet running, neither its own nor one that is still being set', async () => {
  const walks = onStages(async (sets) => {
    const throws = async () => {
      await expect.poll(() => running().length, { timeout: 60_000, message: 'two hubs and a computer' }).toBeGreaterThan(2);
      throw new Error('a walk that throws');
    };
    await Promise.all([sets(), sets(), throws()]);
  });
  await expect(walks).rejects.toThrow('a walk that throws');
  expect(running()).toEqual([]);
});

test('a Fleet that does not start ends what it had started, and its error has what they said last: their logs go with its folder', async () => {
  // No process can be started with this: the hub is up by then, its computer never comes.
  await expect(Fleet.start({ nodes: ['desk'], nodeEnv: { UNSENDABLE: '\0' } })).rejects.toThrow(/null bytes[^]*last 60 lines of the hub log -----\n[^]*listening/);
  expect(running()).toEqual([]);
});
