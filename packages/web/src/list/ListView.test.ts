// The list's last events: what comes from outside and only waits for Lysica takes no place there; what she decided does. Each says
// whose session it was in, but what she did in her own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { commands } from '../commander.testkit.ts';
import { wsManager } from '../data/index.ts';
import { draw, hub, newPage, put } from '../page.testkit.ts';
import { ListView } from './index.ts';

/** What the hub sends the page. */
let says = (_: object): void => undefined;
put('WebSocket', class {
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  close() { /* closed */ }
});

test('a burst of events from outside pushes nothing out of the last events; a decision about one is there', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const event = (id: number, kind: string) => ({ id, at: '2026-01-01T00:00:00Z', kind, actor: 'system', sessionId: null, data: { event: id, source: 'webhook.ci' } });
  const burst = Array.from({ length: 20 }, (_, i) => event(i + 2, 'event.kept'));
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [], suggestions: [], hub: null, events: [event(1, 'audit.event.triage'), ...burst] }));
  const p = await draw(createElement(ListView));
  const list = p.text('list-view') ?? '';
  assert.match(list, /Decided about something from outside/);
  assert.doesNotMatch(list, /Something from outside waits/);
  await p.close();
  wsManager.stop();
});

test('what she did in her own session names her once; in a worker\'s that is called as she is now, or Lysica, both names stand', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const session = (id: string, name: string, role = 'worker') => ({ id, name, role, state: 'exited', nodeId: 'n', accountId: 'a', cwd: '/w', updatedAt: '' });
  const sessions = [session('her', 'Lysica', 'supervisor'), session('w1', 'Lysica'), session('w2', 'Aurora')];
  const events = sessions.map((s, i) => ({ id: i + 1, at: '2026-01-01T00:00:00Z', kind: 'audit.kill', actor: 'supervisor', sessionId: s.id, data: {} }));
  const rows = async () => {
    wsManager.start();
    await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions, suggestions: [], hub: null, events }));
    const p = await draw(createElement(ListView));
    const said = [...(p.text('list-view') ?? '').matchAll(/Stopped a session(\D*)\d/g)].map((m) => m[1]);
    await p.close();
    wsManager.stop();
    return said;
  };
  assert.deepEqual(await rows(), ['AuroraLysica', 'LysicaLysica', 'Lysica'], 'the newest first');
  await commands('aurora');
  try { assert.deepEqual(await rows(), ['AuroraAurora', 'LysicaAurora', 'Aurora']); } finally { await commands('lysica'); }
});
