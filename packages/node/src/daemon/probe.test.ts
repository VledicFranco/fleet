// The reading of an account's usage types into a hidden session of its own (probe.ts): never into a question that has come to stand over its prompt box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS } from '@fleet/protocol';
import type { ManagedSession } from '../session/index.ts';
import { readUsagePanel } from './probe.ts';

const rule = '─'.repeat(60), BOX = `${rule}\n❯ \n${rule}\n  ? for shortcuts`;
const OVER = `${rule}\n  Shorter answers on a small screen?\n\n  ❯ 1. Yes\n    2. Not now\n\n  enter to confirm · esc to cancel\n${BOX}`;

test('it types nothing into a question over the box, and no Enter where one came behind its command', async () => {
  for (const [screens, typed] of [[[OVER], []], [[BOX, OVER], ['/usage']]] as const) {
    const written: string[] = [], left = [...screens];
    const s = { info: { state: 'idle' }, pty: {}, waitFor: async () => true, screen: async () => (left.length > 1 ? left.shift()! : left[0]), write: (d: string) => { written.push(d); } };
    await assert.rejects(readUsagePanel(s as unknown as ManagedSession), /^Error: probe met a question over the prompt box$/);
    assert.deepEqual([written, written.includes(KEYS.enter)], [[...typed], false]);
  }
});
