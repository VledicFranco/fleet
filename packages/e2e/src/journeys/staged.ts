// The test every journey is walked in. It hands out stages, and strikes each one it handed out when it is over, however it ended:
// the first error ends a test while the other walk is under way, whose Fleet would outlive the run.
import { test as base } from '@playwright/test';
import { Stage, type Needs } from './stage.ts';

/** Sets a stage of its own. */
export type Sets = (needs?: Needs) => Promise<Stage>;

export async function onStages(plays: (sets: Sets) => Promise<void>): Promise<void> {
  const begun: Stage[] = [];
  try {
    await plays((needs) => { const stage = new Stage(); begun.push(stage); return stage.set(needs); });
  } finally {
    const struck = await Promise.allSettled(begun.map((s) => s.strike())); // every one, whatever another's end says
    for (const s of struck) if (s.status === 'rejected') throw s.reason;
  }
}

/** What Playwright does with `sets` after a test, it does after an error and after a timeout too. */
export const test = base.extend<{ sets: Sets }>({ sets: async ({}, use) => { await onStages(use); } });
