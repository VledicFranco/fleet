// Test support for the api folder's tests: a real hub and API server on a temp data dir, a stand-in node, and the owner's
// login. Its .testkit.ts name makes it test support: G-FCA refuses a source file that imports it.
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, type SessionInfo } from '@fleet/protocol';
import { Auth, loadSecrets } from '../auth/index.ts';
import { CardDesk, type CardDeskOptions } from '../cards/index.ts';
import { Cuts, type CutsOptions } from '../cuts/index.ts';
import { MemoryStore } from '@fleet/memory';
import { Digest } from '../digest/index.ts';
import { Hub, type HubConfig } from '../fleet/index.ts';
import { IdleDesk, WorkerPreferences } from '../idle/index.ts';
import { MemoryFeed } from '../memory/index.ts';
import { HerNotes } from '../notes/index.ts';
import { idlePorts, rulePorts } from '../rule-ports.ts';
import { RuleDesk } from '../standing-rules/index.ts';
import { Db } from '../store/index.ts';
import { TaskRunner } from '../tasks/index.ts';
import { hubFeatures } from './features.ts';
import { createServer } from './server.ts';
import type { LysicaDeps } from './lysica.ts';
import type { PluginDeps } from './plugins.ts';
import type { VaultDeps } from './vault.ts';

/** How a stand-in node refuses an RPC: its error, or that and the owner's telling (N-7). */
export type Refusal = string | { error: string; ownerError: string };

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * What `p` gives within `ms`, else 'still waiting': the wait's own timeout also answers false, so "ended" needs a clock. Counted
 * in looks of 10 ms, as `until` counts: a busy computer looks later and waits longer, a calm one still misses what comes late.
 */
export async function soon<T>(p: Promise<T>, ms = 1000): Promise<T | 'still waiting'> {
  let over = false;
  const late = (async () => { for (let n = 0; n < ms / 10 && !over; n++) await sleep(10); return 'still waiting' as const; })();
  try { return await Promise.race([p, late]); } finally { over = true; }
}

/** `more`: Lysica's routes (her studio), a task runner, memory with her digest (A-17; a store of the test's own stays when the hub goes), the decision cards with the standing rules (H-9, H-10), what has cut work go on (`cuts`, with the cards), who sees that no worker stands still (`idle`, with the cards) and the plugins (`close` what they opened yourself), for the tests that need them. */
export async function world(shared?: string, release: string | null = null, vault?: (hub: Hub, db: Db, dir: string) => VaultDeps, cfg: Partial<HubConfig> = {}, more: { lysica?: (hub: Hub, db: Db, dir: string) => LysicaDeps; tasks?: boolean; digest?: boolean | MemoryStore; cards?: CardDeskOptions; cuts?: boolean | CutsOptions; idle?: boolean; plugins?: (db: Db, dir: string) => PluginDeps } = {}) {
  const dir = shared ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hub-world-'));
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 200, heartbeatMs: 60_000, release, ...cfg });
  const deps = vault?.(hub, db, dir);
  // The desk serves, as on the hub that holds the port, and its own timer is an hour away: a test ticks it by hand. So does what has cut work go on.
  const cards = more.cards ? new CardDesk(hub, { tickMs: 3_600_000, ...more.cards }) : null;
  cards?.serve();
  const cuts = more.cuts && cards ? new Cuts(hub, cards, { tickMs: 3_600_000, ...(more.cuts === true ? {} : more.cuts) }) : null;
  cuts?.serve();
  // The runner's own timer is an hour away: a test ticks it by hand.
  const tasks = more.tasks ? new TaskRunner(hub, db.tasks, { tickMs: 3_600_000, log: () => {}, held: (id) => cuts?.holds(id) ?? false }) : null;
  // With the cards, bound as in parts.ts; without a runner no worker has a task.
  const rules = cards ? new RuleDesk(hub, rulePorts(hub, cards, cuts ?? { holds: () => false }, tasks?.workers ?? { stoppedByHand: () => () => {} }), { tickMs: 3_600_000, now: more.cards?.now }) : null;
  rules?.serve();
  const feed = more.digest ? new MemoryFeed(hub, more.digest === true ? new MemoryStore(':memory:') : more.digest, null, { retentionDays: 1, tickMs: 3_600_000 }) : null;
  const digest = feed ? new Digest(hub, feed.store) : undefined;
  if (digest) hub.digestFor = (nodeId, ask) => digest.forStart(nodeId, ask);
  feed?.start();
  const desk = more.idle && cards ? new IdleDesk(hub, idlePorts(hub, cards, cuts ?? { holds: () => false }, tasks?.workers ?? { stoppedByHand: () => () => {} }), new HerNotes(hub, { now: more.cards?.now }), { tickMs: 3_600_000, now: more.cards?.now }) : null;
  desk?.serve();
  const idle = desk ? { desk, preferences: feed && new WorkerPreferences(hub, feed.store, desk.runs) } : undefined;
  const features = hubFeatures(hub, { lysica: more.lysica?.(hub, db, dir), memory: { feed, digest }, tasks, vault: deps, cards, cuts, rules, idle, plugins: more.plugins?.(db, dir) });
  const server = createServer({ hub, auth: new Auth(loadSecrets(dir, { FLEET_NODE_TOKEN: 'node-token' }).secrets), webDir: dir, features, grants: deps?.grants });
  // Not Node's 5 s: a client that lost that long to a busy computer asks on a connection just as the server closes it, and gets «other side closed».
  server.keepAliveTimeout = 60_000;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  /** Dials /ws/node as a node; resolves with the close code, 'open' if the hub answered on the link and kept it 300 ms more, or 'silent' after 10 s of neither. */
  const dial = () => new Promise<number | 'open' | 'silent'>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
    const kept = (as: 'open' | 'silent', ms: number) => setTimeout(() => { ws.close(); resolve(as); }, ms);
    let t = kept('silent', 10_000);
    ws.on('open', () => ws.ping()); // a link the hub closes at once gets its close, never an answer
    ws.on('pong', () => { clearTimeout(t); t = kept('open', 300); });
    ws.on('close', (code) => { clearTimeout(t); resolve(code); });
    ws.on('error', () => undefined);
  });
  /**
   * A stand-in node with one session in `state`; it answers every RPC (but those in `hold`, kept in `held` with their ids to answer by hand) and remembers the calls, the digests it is sent (`told`) and what else it is told (`heardOf`: who watches a browser, the owner's hand in it); `bytes` sends a binary frame.
   * `hello` adds to its hello (its release, a keeper), `results` answers a method, `refuse` refuses one (its error, or
   * that and the owner's telling, `ownerError`), `accounts` are its accounts, `session` adds to its one session.
   * It is given once the hub has its inventory (sent after `before`); `heard` waits for the hub to take all it sent since,
   * `left` for its link to be closed there.
   */
  type StandIn = { calls: Array<{ method: string; params: Record<string, unknown> }>; held: Array<{ method: string; id: number }>; told: Array<{ id: number; text: string | null }>; heardOf: Array<Record<string, unknown>>; bytes(raw: Uint8Array): void; welcome: Record<string, unknown>; session(st: SessionInfo['state'], extra?: Partial<SessionInfo>): void; send(m: Record<string, unknown>): void; forget(): void; removed(): void; close(): void; heard(): Promise<void>; left(): Promise<void> };
  const node = (state: SessionInfo['state'], o: { nodeId?: string; autoPong?: boolean; hello?: Record<string, unknown>; results?: Record<string, unknown>; hold?: string[]; refuse?: Record<string, Refusal>; delayMs?: number; accounts?: Array<{ id: string; status: string; usage?: Record<string, unknown> }>; before?: () => Promise<unknown>; session?: Partial<SessionInfo> } = {}) => new Promise<StandIn>((resolve, reject) => {
    const nodeId = o.nodeId ?? 'n1';
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' }, autoPong: o.autoPong ?? true });
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const held: Array<{ method: string; id: number }> = [];
    const told: StandIn['told'] = [];
    const heardOf: StandIn['heardOf'] = [];
    // The hub takes a link's messages one at a time, each to its end, and answers a ping in its turn.
    let [asked, answered] = [0, 0];
    ws.on('pong', () => { answered++; });
    const heard = () => { const n = ++asked; ws.ping(); return until(`the hub to hear ${nodeId}`, () => answered >= n); };
    const left = () => until(`the hub to see ${nodeId} gone`, () => !hub.nodes.get(nodeId)?.online);
    const t = new Date().toISOString();
    const info = (st: SessionInfo['state']): SessionInfo => ({ id: `s-${nodeId}`, nodeId, accountId: 'a2', name: 'w', cwd: '/w', role: 'worker', state: st, createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: true, grant: 'observe', ...o.session });
    /** Each session as this node last sent it: alone, in an inventory or as an answer. */
    const last = new Map<string, SessionInfo>();
    const say = (m: Record<string, unknown>) => {
      for (const s of [m.session, m.result, ...(Array.isArray(m.sessions) ? m.sessions : [])] as Array<SessionInfo | null | undefined>) if (s?.id && s.state) last.set(s.id, s);
      ws.send(JSON.stringify(m));
    };
    // As a computer answers a handoff and a revive: with the session asked for, starting again on the account it was moved to, or that it has none. The hub records what it is given.
    const relaunched = (method: string, p: Record<string, unknown>) => {
      if (method !== 'session.handoff' && method !== 'session.revive') return undefined;
      const s = last.get(String(p.sessionId));
      return s ? { ok: true, result: { ...s, state: 'spawning', ...(typeof p.toAccountId === 'string' ? { accountId: p.toAccountId } : {}) } } : { ok: false, error: `no session ${String(p.sessionId)}` };
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId, name: nodeId, hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [], guardsTrust: true, ...o.hello })));
    const accounts = (o.accounts ?? []).map((a) => ({ nodeId, name: a.id, configDir: `/c/${a.id}`, ...a }));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as { t: string; id?: number; method?: string; params?: Record<string, unknown> };
      if (m.t === 'welcome') {
        welcomed = true;
        const inventory = async () => {
          await o.before?.();
          say({ t: 'inventory', accounts, sessions: [info(state)] });
          await heard();
          resolve({ calls, held, told, heardOf, bytes: (raw) => ws.send(raw, { binary: true }), heard, left, welcome: m, session: (st, extra = {}) => say({ t: 'session', session: { ...info(st), ...extra } }), send: say,
            forget: () => ws.send(JSON.stringify({ t: 'inventory', accounts, sessions: [] })),
            removed: () => ws.send(JSON.stringify({ t: 'session.removed', sessionId: `s-${nodeId}` })), close: () => ws.close() });
        };
        inventory().catch(reject);
      } else if (m.t === 'digest') told.push(m as unknown as StandIn['told'][number]);
      else if (m.t === 'rpc') {
        calls.push({ method: m.method ?? '', params: m.params ?? {} });
        if (o.hold?.includes(m.method ?? '')) { held.push({ method: m.method ?? '', id: m.id ?? 0 }); return; }
        const refusal = o.refuse?.[m.method ?? ''];
        const result = o.results?.[m.method ?? ''];
        const answer = { t: 'rpc.result', id: m.id, ...(refusal ? { ok: false, ...(typeof refusal === 'string' ? { error: refusal } : refusal) } : (result === undefined && relaunched(m.method ?? '', m.params ?? {})) || { ok: true, result: result === undefined ? { accepted: true } : result }) };
        if (o.delayMs) setTimeout(() => say(answer), o.delayMs); else say(answer);
      } else heardOf.push(m as unknown as Record<string, unknown>);
    });
    ws.on('error', () => undefined);
    // A hub that refuses the link fails the test now, instead of leaving it waiting for a welcome that never comes.
    let welcomed = false;
    ws.on('close', (code) => { if (!welcomed) reject(new Error(`the hub closed the stand-in node's link before its welcome (${code})`)); });
  });
  // A link's close reaches the hub a moment later (it records the node offline): the database stays open for it, and then
  // for the 200 ms that what a test left under way always had.
  const offline = () => until('the hub to see every node gone', () => ![...hub.nodes.values()].some((n) => n.online && hub.linkedNodes().includes(n.id)));
  const done = async (keep = false) => { tasks?.stop(); feed?.stop(); cuts?.standby(); desk?.standby(); rules?.standby(); cards?.standby(); hub.closeAll(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await offline(); await sleep(200); db.close(); if (!keep) fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, hub, db, server, dial, node, done, tasks, cards, cuts, rules, desk, feed };
}

/** Resolves once `cond` holds; a test waits for what it needs, never a fixed time (a busy computer takes longer). */
export async function until(what: string, cond: () => boolean, ms = 10_000): Promise<void> {
  for (let n = 0; !cond(); await sleep(10)) if (n++ > ms / 10) throw new Error(`timed out waiting for ${what}`);
}
/** The first `method` call to reach a stand-in node, once it has. */
export async function arrived(node: { calls: Array<{ method: string; params: Record<string, unknown> }> }, method: string): Promise<{ method: string; params: Record<string, unknown> }> {
  await until(`${method} to reach the node`, () => node.calls.some((c) => c.method === method));
  return node.calls.find((c) => c.method === method)!;
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
/**
 * Closes what a test opened, one step after another: each step runs, also after one before it threw; then what they
 * threw is thrown, one error as itself, more as an AggregateError of all of them.
 */
export async function closeAll(...steps: Array<() => unknown>): Promise<void> {
  const errors: unknown[] = [];
  for (const step of steps) {
    try { await step(); } catch (e) { errors.push(e); }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, `${errors.length} steps of a cleanup failed: ${errors.map(said).join('; ')}`);
}
/**
 * What to throw for a step that failed with `e`, once `close` has closed what it opened: `e` itself, or, when `close`
 * threw too, an AggregateError that names `e` first, so an error of the cleanup never hides the one that failed the test.
 */
export async function closedAfter(e: unknown, close: () => unknown): Promise<unknown> {
  try { await close(); } catch (c) { return new AggregateError([e, c], `${said(e)} (and closing what it had opened failed too: ${said(c)})`); }
  return e;
}

/** The owner's cookie for `w`'s hub, and its address. */
export async function owner(w: Awaited<ReturnType<typeof world>>): Promise<{ base: string; cookie: string }> {
  const base = `127.0.0.1:${(w.server.address() as AddressInfo).port}`;
  const login = await fetch(`http://${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  return { base, cookie: (login.headers.get('set-cookie') ?? '').split(';')[0] };
}
