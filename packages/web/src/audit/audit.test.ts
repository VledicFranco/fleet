// The audit log says that nothing is in it only once it has read it, and a write that belongs to no session says nothing of one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { draw, hub, newPage } from '../page.testkit.ts';
import { AuditView } from './index.ts';

test('nothing in the log, a log that cannot be read, and a write of no session', async () => {
  const says = async () => { const p = await draw(createElement(AuditView)); const text = p.text('audit-log')!; await p.close(); return text; };
  newPage();
  hub.set('/api/audit', () => ({ events: [] }));
  assert.match(await says(), /Nothing here yet\./);
  hub.set('/api/audit', () => { throw new Error('the disk is full'); });
  assert.doesNotMatch(await says(), /Nothing here yet/);
  hub.set('/api/audit', () => ({ events: [{ id: 1, at: '2026-01-01T00:00:00Z', kind: 'audit.auto-rotate', actor: 'human', data: {} }] }));
  assert.doesNotMatch(await says(), /—/);
});
