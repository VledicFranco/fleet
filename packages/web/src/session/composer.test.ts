// The box under a session's terminal, on the page of Lysica's own session: what is written there is written to her.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { calls, draw, newPage } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';

const session = (role: string, name: string) => ({ id: name, name, role, state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z' }) as unknown as SessionInfo;

test('E-12 AC-3: the box on her own session\'s page tells the hub that the owner writes to her; one on a worker\'s does not', async () => {
  newPage();
  for (const [s, told] of [[session('worker', 'api'), 0], [session('supervisor', 'Lysica'), 1]] as const) {
    const p = await draw(createElement(Composer, { s, asks: null }));
    await p.fire('composer', 'onChange', { target: { value: 'look at the shop' } });
    assert.equal(calls.filter((c) => c.path === '/api/lysica/writing').length, told, s.name);
    await p.close();
  }
});
