// The audit log's Session column says her session by the name she goes by (ADR-023: it keeps the name Lysica), and a
// session of the owner's that is named with the word "Lysica" keeps its name.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { draw, hub, newPage, put } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';
import { AuditView } from './index.ts';

let says = (_: object): void => undefined;
put('WebSocket', class {
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  close() { /* closed */ }
});
beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(async () => { wsManager.stop(); await commands('lysica'); });

const session = (id: string, name: string, role: string) => ({ id, name, role, nodeId: 'n', state: 'idle', cwd: `/w/${id}`, createdAt: '2026-01-01T00:00:00Z' });
const event = (id: number, sessionId: string) => ({ id, at: '2026-01-01T00:00:00Z', kind: 'audit.prompt', actor: 'human', sessionId, data: {} });

test('her session is said by her name in the Session column, and follows a switch; a session named Lysica-notes by its own', async () => {
  hub.set('/api/audit', () => ({ events: [event(1, 'her'), event(2, 'notes')] }));
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [session('her', 'Lysica', 'supervisor'), session('notes', 'Lysica-notes', 'worker')], suggestions: [], hub: null, events: [] }));
  const p = await draw(createElement(AuditView));
  await p.show(createElement(AuditView));
  const rows = p.text('audit-log') ?? '';
  assert.match(rows, /Aurora/, rows);
  assert.match(rows, /Lysica-notes/, rows);
  await act(() => commands('lysica'));
  assert.doesNotMatch(p.text('audit-log') ?? '', /Aurora/, 'her name follows a switch');
  await p.close();
});
