// The set itself, against a seeded Fleet: every journey that can be walked is walked twice, each time on a Fleet of its own, and
// judged (rules.ts). What it took stands in the report that ends the run (report.ts).
import { test, expect, type Browser } from '@playwright/test';
import { JOURNEYS } from './journeys.ts';
import { Phone } from './phone.ts';
import { WALKED } from './report.ts';
import { judged, type Walk } from './rules.ts';
import { Stage } from './stage.ts';
import { WAYS } from './walks.ts';

async function walked(browser: Browser, n: number): Promise<Walk> {
  const { stage: needs, before, walk } = WAYS[n], stage = await Stage.set(needs);
  try {
    await before?.(stage);
    await stage.measured();
    return await Phone.walked(browser, stage.fleet, stage.day, (phone) => walk(phone, stage));
  } finally { await stage.strike(); }
}

for (const j of JOURNEYS.filter((x) => !x.waits)) {
  test(`U-11 AC-3 AC-9: journey ${j.n} «${j.says}» tells its seconds and touches, the same twice, and keeps its limit or its record`, async ({ browser }, info) => {
    const [walk, again] = await Promise.all([walked(browser, j.n), walked(browser, j.n)]);
    await info.attach(WALKED, { body: JSON.stringify({ n: j.n, walk }), contentType: 'application/json' });
    expect(again, 'the same code, walked again').toEqual(walk);
    const verdict = judged(j, walk);
    expect(verdict.ok, `journey ${j.n} «${j.says}» ${verdict.says}`).toBe(true);
  });
}
