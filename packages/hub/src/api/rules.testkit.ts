// Test support for the tests of the standing rules and of Lysica's cards over the wire (H-10, ADR-042): a hub with her and two workers that did nothing for two
// days, the three credentials, and a page. Its .testkit.ts name makes it test support: G-FCA refuses a source file that imports it.
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import type { AskedCard, FleetEvent, HubToBrowser, Rules } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import { owner, until, world, type Refusal } from './world.testkit.ts';

export const HOUR = 3_600_000;
export const LIMIT = { idleHours: 24, perDay: 5, days: 30 };
export const asks = (what: string, session: string) => ({
  what, why: 'It has done nothing for two days.', options: [{ id: 'end', label: 'End it', cost: 'nothing' }, { id: 'keep', label: 'Leave it', cost: 'its memory' }],
  recommend: 'end', undo: 'Start it again from its page.', act: { kind: 'session.stop', option: 'end', session }, rule: LIMIT,
});

/** The same card without its act and its rule, as from an MCP server from before H-10. */
export const bare = (what: string) => { const { act: _act, rule: _rule, ...card } = asks(what, ''); return card; };

/** A hub with Lysica and two workers idle for two days, on a computer that says they take nothing; the three credentials, and a page. */
export async function fleet(o: { drive?: boolean; refuse?: Record<string, Refusal>; hold?: string[]; results?: Record<string, unknown> } = {}) {
  /** How much later than now it is for the two desks. */
  const late = { ms: 0 };
  const w = await world(undefined, null, undefined, { humanActiveMs: 0 }, { cards: { now: () => Date.now() + late.ms }, tasks: true, cuts: true });
  if (o.drive !== false) w.db.setSetting(DRIVE_ALL, 'true');
  const n1 = await w.node('idle', { refuse: o.refuse, hold: o.hold, accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }], results: { ...o.results, 'session.kill': { ok: true }, 'session.revive': { id: 's-n1', nodeId: 'n1', accountId: 'a2', name: 'w', role: 'worker', state: 'spawning', cwd: '/w' } } });
  const stateAt = new Date(Date.now() - 48 * HOUR).toISOString();
  n1.session('idle', { id: 'her', name: 'Lysica', role: 'supervisor' });
  n1.session('idle', { stateAt });
  n1.session('idle', { id: 's2', stateAt, cwd: '/w2' });
  n1.send({ t: 'resources', reading: { at: new Date().toISOString(), tookMs: 1, node: { memMb: 1, totalMb: 2, cpuPct: 1, cores: 8, sessionsMb: 1, limitMb: null }, sessions: ['s-n1', 's2'].map((sessionId) => ({ sessionId, memMb: 1, cpuPct: 0, procs: 1 })) } });
  await n1.heard();
  const { base, cookie } = await owner(w);
  const { apiToken, ownerToken } = loadSecrets(w.dir, {}).secrets;
  const by = (headers: Record<string, string>) => async <T>(method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() as T & { error?: string } };
  };
  const page: Rules[] = [];
  const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
  ws.on('message', (raw, binary) => { const m = binary ? null : JSON.parse(String(raw)) as HubToBrowser; if (m?.t === 'rules') page.push({ rules: m.rules, offers: m.offers }); });
  await until('the page to be greeted with the rules', () => page.length === 1);
  const her = by({ authorization: `Bearer ${apiToken}` }), me = by({ cookie, origin: `http://${base}` });
  return {
    w, n1, page, late, her, me, script: by({ authorization: `Bearer ${ownerToken}` }),
    /** A card of hers that the owner answered with `option`, once she has heard it. */
    heard: async (card: Record<string, unknown>, option: string): Promise<string> => {
      const { id } = (await her<AskedCard>('POST', '/api/cards', card)).body;
      assert.equal((await me('POST', `/api/cards/${id}/answer`, { option })).status, 200);
      await until('her to hear the answer', () => w.cards!.get(id).told === 'told');
      return id;
    },
    ended: () => n1.calls.filter((c) => c.method === 'session.kill').map((c) => c.params.sessionId),
    log: (kind: string) => w.db.recentEvents(500).filter((e: FleetEvent) => e.kind === kind),
    done: async () => { ws.close(); n1.close(); await w.done(); },
  };
}
export const WORDS = 'Without asking you, end any worker, one you started too, once it has done nothing for 24 hours. What it left running ends with it. At most 5 in 24 hours, for 30 days.';
