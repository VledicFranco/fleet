// What the tray says while the hub says nothing: a limit ends by the clock alone, on a page left open over a quiet fleet too.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { draw, hub, newPage, put, wait, withoutStylesheets } from '../page.testkit.ts';

withoutStylesheets();
// React Flow measures a real page. The tray stands beside the canvas, not in it.
registerHooks({ load: (url, context, next) => (url.endsWith('/mission/Canvas.tsx') ? { format: 'module', source: 'import { Component } from "react"; export class Canvas extends Component { render() { return null; } }', shortCircuit: true } : next(url, context)) });
const { Mission } = await import('./Mission.tsx');

/** What the hub sends the page; asked whether it is there, it says so. */
let says = (_: object): void => undefined;
put('WebSocket', class {
  static OPEN = 1;
  readyState = 1;
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  send() { queueMicrotask(() => says({ t: 'pong' })); }
  close() { this.readyState = 3; }
});

test('a session out of usage is said to have some again within a minute of the end its account was told, with no word from the hub meanwhile', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const at = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
  const session = { id: 's1', name: 'shop', nodeId: 'n1', accountId: 'a1', role: 'worker', state: 'limited', cwd: '/w/shop', createdAt: at(-7200), stateAt: at(-3600), limitHit: { at: at(-3600), message: 'You\'ve hit your session limit · resets 3am (UTC)' } } as unknown as SessionInfo;
  // Read before it ran out: its computer calls it ready an hour later, to try, and says nothing more as its five hours end.
  const account = { id: 'a1', name: 'main', nodeId: 'n1', status: 'ready', usage: { sessionPct: 97, sessionResetsAt: at(45), weekPct: 20, weekResetsAt: at(400_000), observedAt: at(-3700), source: 'statusline' } } as unknown as AccountInfo;
  wsManager.start();
  const p = await draw(createElement(Mission, { cover: 'none', dialog: false, dock: false }));
  await act(async () => says({ t: 'fleet', nodes: [{ id: 'n1', name: 'desk', online: true } as unknown as NodeInfo], accounts: [account], sessions: [session], suggestions: [], events: [], hub: null }));
  await wait(20_000);
  assert.match(p.text('need-shop') ?? '', /once its own has some again/);
  await wait(70_000);
  assert.match(p.text('need-shop') ?? '', /Its account has usage again: tell it to go on\./);
  await p.close();
  wsManager.stop();
});
