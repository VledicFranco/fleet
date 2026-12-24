// Test support for the desk's tests: a rule desk on a real hub and its file, serving, with a clock of the test's, cards that are the
// test's own and a computer that ends what it is asked to. Its .testkit.ts name makes it test support: G-FCA refuses a source file
// that imports it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RULE_LOG, type AskedCard, type DecisionCard, type FleetEvent, type HubToBrowser, type RuleLimit, type Rules, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { Hub } from '../fleet/index.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import { Db } from '../store/index.ts';
import { readProposal, RuleDesk } from './index.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const LIMIT: RuleLimit = { idleHours: 24, perDay: 2, days: 30 };
export const WORDS = 'Without asking you, end any worker of The bakery, one you started too, once it has done nothing for 24 hours. What it left running ends with it. At most 2 in 24 hours, for 30 days.';

const OPTIONS = [{ id: 'end', label: 'End it', cost: 'nothing' }, { id: 'keep', label: 'Leave it', cost: 'its memory' }];
const domain = (id: string, name: string) => ({ id, name, folders: [{ path: `/${id}` }], accounts: [], secrets: [], tools: [], channels: [] });

export function desk(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-rules-')), clock = { t: Date.parse('2027-01-10T12:00:00Z') }, cards = new Map<string, DecisionCard>(), domains = [domain('bakery', 'The bakery')]) {
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 0, heartbeatMs: 60_000, release: null, domains: { file: 'domains.json', domains } });
  // As the owner has it who lets her end workers: a rule gives no such power by itself.
  if (db.setting(DRIVE_ALL) === null) db.setSetting(DRIVE_ALL, 'true');
  const sent: HubToBrowser[] = [];
  /** Workers about whom something waits: their own card, or their cut work. */
  const waits = new Set<string>();
  const iso = (ago = 0) => new Date(clock.t - ago).toISOString();
  const w = {
    dir, db, hub, clock, cards, killed: [] as string[],
    /** What the computer does with a stop. */
    kill: async (): Promise<unknown> => ({ ok: true }),
    waits,
    rules: new RuleDesk(hub, { card: (id) => cards.get(id) ?? null, waits: (id) => waits.has(id), coming: () => false, stop: (s) => hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id }) }, { now: () => clock.t, tickMs: 3_600_000 }),
    /** A worker in the bakery's folder that has done nothing for two days, unless said otherwise. */
    session: (id = 's1', over: Partial<SessionInfo> = {}) => {
      const s = { id, nodeId: 'n1', accountId: 'a1', role: 'worker', name: id, cwd: '/bakery/site', state: 'idle', createdAt: iso(3 * DAY), stateAt: iso(2 * DAY), ...over } as SessionInfo;
      hub.domains.mark(s);
      hub.sessions.set(id, s);
      return s;
    },
    /** What its computer says each session takes, in % of a core; null: its first reading. `at`: when, by that computer's clock. */
    takes: (cpu: Record<string, number | null>, at = iso()) => hub.resources.take('n1', { at, tookMs: 1, node: { memMb: 1, totalMb: 2, cpuPct: 1, cores: 8, sessionsMb: 1, limitMb: null }, sessions: Object.entries(cpu).map(([sessionId, cpuPct]) => ({ sessionId, memMb: 1, cpuPct, procs: 1 })) }),
    /** Lysica's act on a worker, as her card names it. */
    act: (session = 's1', allow: (s: SessionInfo) => void = () => {}) => w.rules.act({ kind: 'session.stop', option: 'end', session }, 'api-token', allow),
    /** The owner's switch, as its route sets it. */
    drive: (on: boolean) => { db.setSetting(DRIVE_ALL, String(on)); hub.audit('human', 'lysica.drive', {}, { driveAll: on }); },
    /** A card of hers about `session`, asked with a rule drafted from it, or none (null). */
    ask: (id: string, session = 's1', rule: RuleLimit | null = LIMIT) => {
      const card = { id, state: 'open', by: 'supervisor', options: OPTIONS } as DecisionCard;
      cards.set(id, card);
      return w.rules.drafted(card, readProposal({ kind: 'session.stop', option: 'end', session }, rule ?? undefined));
    },
    answer: (id: string, option = 'end') => {
      cards.set(id, { ...cards.get(id)!, state: 'answered', answer: { option, by: 'human', at: iso() } });
      hub.audit('human', 'card.answer', {}, { card: id, option });
    },
    /** The same question again, now about `session`: she gets the card that is there. `differs`: in what this request is not that card. */
    again: (id: string, session: string, differs: AskedCard['differs'] = []) =>
      w.rules.drafted({ ...cards.get(id)!, already: true, differs }, readProposal({ kind: 'session.stop', option: 'end', session }, LIMIT)),
    /** The same question once more, now about `session`, after she heard how the owner answered it: `yes` is what the option says that is the yes now. */
    heed: (id: string, session: string, yes = 'End it') => w.rules.heed(cards.get(id)!, { kind: 'session.stop', option: 'end', session }, yes),
    /** The whole way to a rule that stands: asked, answered, granted by its words. */
    granted: (id = 'c1', limit: RuleLimit = LIMIT): Rules => {
      w.ask(id, 's1', limit);
      w.answer(id);
      return w.rules.grant(id, w.rules.list().offers[0].words, 'page-cookie');
    },
    /** What the pages were told of the rules, each time. */
    told: () => sent.flatMap((m) => (m.t === 'rules' ? [{ rules: m.rules.map((r) => r.id), offers: m.offers.map((o) => o.id) }] : [])),
    log: (kind: string) => db.recentEvents(500).filter((e: FleetEvent) => e.kind === kind),
    close: () => {
      const unnamed = db.recentEvents(100_000).map((e: FleetEvent) => e.kind).filter((k: string) => /^(?:audit\.)?rule\./.test(k) && !RULE_LOG.includes(k));
      w.rules.standby(); hub.closeAll(); db.close();
      assert.deepEqual(unnamed, [], 'logged of a rule, and not in RULE_LOG');
    },
    done: () => { w.close(); fs.rmSync(dir, { recursive: true, force: true }); },
    /** The hub is gone without a word, and the next one starts on the same file, perhaps with another domains file. */
    restart: (next = domains) => { w.close(); return desk(dir, clock, cards, next); },
    /** The next release's hub on the same file while this one runs (ADR-006). To be closed first. */
    beside: () => desk(dir, clock, cards, domains),
  };
  (hub['relay'] as unknown as { broadcast(m: HubToBrowser): void }).broadcast = (m) => { sent.push(m); };
  // The wire only: the hub's own rules stay.
  hub['links'].rpc = (async (_node: string, method: string, p: { sessionId: string }) => {
    if (method !== 'session.kill') throw new HttpError(400, `the stand-in computer does not answer ${method}`, true);
    w.killed.push(p.sessionId);
    return w.kill();
  }) as never;
  hub.reported.add('n1');
  for (const id of ['s1', 's2', 's3']) w.session(id);
  w.takes({ s1: 0, s2: 1, s3: 2 });
  w.rules.serve();
  return w;
}
export { domain };

export async function refused(f: () => unknown): Promise<[number, string]> {
  try { await f(); } catch (e) { assert.ok(e instanceof HttpError, String(e)); return [e.status, e.message]; }
  throw new assert.AssertionError({ message: 'it was not refused' });
}
