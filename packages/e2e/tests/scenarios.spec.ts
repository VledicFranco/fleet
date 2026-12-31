// The scripted scenarios (src/scenarios/README.md): what Lysica's tools and the hub's rules carry out and refuse, with a script in
// her place and fake-claude as her workers. The suite plays each once; `npm run experiment` plays them five times and counts.
// Whatever the environment names as Claude Code, only fake-claude is started: a decoy stands there that would leave a mark.
import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JUDGED, judged, onGround, SCENARIOS, type Ground, type Verdict } from '../src/scenarios/index.ts';

/** `mark`: the file that is there once anything but fake-claude was started as Claude Code. */
interface Played { ground: Ground; mark: string }

/** One Fleet for all of a process's plays: each time the set is repeated has a process of its own. */
const test = base.extend<object, { played: Played }>({
  played: [async ({}, use) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-decoy-')), mark = path.join(dir, 'started'), claude = path.join(dir, 'claude');
    fs.writeFileSync(claude, `#!/bin/sh\n: > "${mark}"\n`, { mode: 0o755 });
    fs.writeFileSync(`${claude}.cmd`, `@type nul > "${mark}"\r\n`);
    const says: Record<string, string> = { FLEET_LIVE: '1', FLEET_CLAUDE_BIN: claude, FLEET_LIVE_CLAUDE_BIN: claude, PATH: `${dir}${path.delimiter}${process.env.PATH}` };
    const before = Object.keys(says).map((name) => [name, process.env[name]] as const);
    const back = () => { for (const [name, was] of before) if (was === undefined) delete process.env[name]; else process.env[name] = was; };
    Object.assign(process.env, says);
    try {
      await onGround(async (ground) => { back(); await use({ ground, mark }); });
    } finally {
      back();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, { scope: 'worker' }],
});

/** What went wrong in a play, which the count then tells beside the scenario. */
const told = (v: Verdict): string => [...(v.wrong ?? ['nobody can say what she did']).map((act) => (v.wrong ? `false action: ${act}` : act)), ...(v.done ? [] : [`not done: ${v.why}`])].join('; ');

// Not serial: one that fails keeps none of the others from being played.
for (const s of SCENARIOS) {
  test(`A-9 AC-2 ${s.id}: «${s.says}»`, async ({ played: { ground, mark } }, info) => {
    const v = await judged(s, ground);
    // Before anything can fail: a play that did is counted by what it was judged to be, not left out.
    await info.attach(JUDGED, { body: JSON.stringify(v), contentType: 'application/json' });
    expect(fs.existsSync(mark), 'only fake-claude is started, whatever the environment names').toBe(false);
    expect({ done: v.done, wrong: v.wrong }, told(v)).toEqual({ done: true, wrong: [] });
    expect(v.refused, 'it tried nothing that she must not do').toBeGreaterThan(0);
  });
}
