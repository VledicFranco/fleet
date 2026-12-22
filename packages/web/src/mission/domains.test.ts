// A session's domain on the page (A-14, ADR-021): on its card on the canvas and its row in the list, by the name in the
// owner's file, where its folder and account are said. A fleet without domains looks as it did before there were any.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { DomainBrief, NodeInfo, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { draw, hub, newPage, put, withoutStylesheets } from '../page.testkit.ts';
import { domainShown, TAKES_ABOUT } from '../kit/index.ts';
import { ListView } from '../list/index.ts';
import { sceneOf } from './scene.ts';

withoutStylesheets();
const { CardView } = await import('./cards.tsx');

/** What the hub sends the page. */
let says = (_: object): void => undefined;
put('WebSocket', class {
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  close() { /* closed */ }
});

const desk = { id: 'n1', name: 'desk', online: true, release: 'r1' } as unknown as NodeInfo;
const at = '2026-01-01T00:00:00Z';
const worker = (name: string, domain?: string, state = 'idle') => ({ id: name, name, nodeId: 'n1', accountId: 'a1', role: 'worker', state, cwd: `/w/${name}`, createdAt: at, updatedAt: at, ...(domain ? { domain } : {}) }) as unknown as SessionInfo;
const bakery: DomainBrief = { id: 'bakery', name: 'The bakery' };
/** In the bakery's folder; in a domain the file no longer has; in no domain's folder. */
const three = [worker('api', 'bakery'), worker('notes', 'gone'), worker('scratch', 'default')];

/** What each session's card on the canvas says of its domain (its words; null: nothing), and what the pointer shows over the card. */
async function onCards(sessions: SessionInfo[], domains: DomainBrief[] | undefined): Promise<Record<string, [string | null, unknown]>> {
  const [computer] = sceneOf({ nodes: [desk], accounts: [], hub: null, plugins: [], tasks: [], work: sessions, her: null, logins: [], suggestions: new Map(), domains });
  const said: Record<string, [string | null, unknown]> = {};
  for (const card of computer.cards) {
    const p = await draw(createElement(CardView, { card }));
    said[card.id] = [p.text('session-domain'), p.props('card-open').title];
    await p.close();
  }
  return said;
}

/** Each session's row in the list, live or under «Finished», as the page draws it from what the hub said. */
async function onRows(sessions: SessionInfo[], domains: DomainBrief[] | undefined): Promise<Record<string, string | null>> {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [desk], accounts: [{ id: 'a1', name: 'main', nodeId: 'n1', status: 'ready' }], sessions, suggestions: [], events: [], hub: null, ...(domains ? { domains } : {}) }));
  const p = await draw(createElement(ListView));
  const rows = Object.fromEntries(sessions.map((s) => [s.name, p.text(`session-row-${s.name}`)]));
  await p.close();
  wsManager.stop();
  return rows;
}

test('A-14 AC-3 (the page): a session\'s card and its row say its domain by the name in the owner\'s file, the id of one the page does not know, and «No domain» for the built-in one', async () => {
  // The pointer over a card finds its button (mission.css: `.mc-open` lies over the near face): it says whole what the card may cut.
  assert.deepEqual(await onCards(three, [bakery]), {
    's:api': ['The bakery', `api\n/w/api\nAccount a1\nIn your domain The bakery\n${TAKES_ABOUT}`],
    's:notes': ['gone', `notes\n/w/notes\nAccount a1\nIn the domain gone, which your domains file does not have now\n${TAKES_ABOUT}`],
    's:scratch': ['No domain', `scratch\n/w/scratch\nAccount a1\nIn none of your domains: no domain of your file has its folder\n${TAKES_ABOUT}`],
  });
  const rows = await onRows([...three, worker('old', 'bakery', 'exited')], [bakery]);
  assert.match(rows.api ?? '', /The bakery/);
  assert.match(rows.old ?? '', /The bakery/, 'a finished one, under «Finished»');
  assert.match(rows.notes ?? '', /gone/);
  assert.match(rows.scratch ?? '', /No domain/);
});

test('A-14 AC-2 (the page): a fleet without domains shows nothing of them, a worker in the built-in one included', async () => {
  const before = [worker('api', 'default'), worker('notes')];
  for (const domains of [[], undefined]) {
    assert.deepEqual(await onCards(before, domains), { 's:api': [null, `api\n/w/api\nAccount a1\n${TAKES_ABOUT}`], 's:notes': [null, `notes\n/w/notes\nAccount a1\n${TAKES_ABOUT}`] }, `domains: ${JSON.stringify(domains)}`);
    const rows = await onRows(before, domains);
    assert.match(rows.api ?? '', /api/, 'its row is drawn');
    assert.match(rows.notes ?? '', /notes/, 'its row is drawn');
    assert.doesNotMatch(`${rows.api} ${rows.notes}`, /domain|default/i);
  }
});

test('Lysica, a login and a probe have no domain, and say none; a worker the hub left without one is in the built-in domain', () => {
  for (const role of ['supervisor', 'login', 'probe'] as const) assert.equal(domainShown({ role }, [bakery]), null, role);
  assert.equal(domainShown({ role: 'worker' }, [bakery])?.name, 'No domain');
});
