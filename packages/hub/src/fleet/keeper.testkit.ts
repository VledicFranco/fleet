// The keeper's stand-in hub for its tests: Maps like the real one, an RPC that answers as a node would, and the
// settings the keeper reads; plus her exited session and a helper marking a session as launched with the current charter.
import { EventEmitter } from 'node:events';
import type { AccountInfo, NodeInfo, Persona, SessionInfo } from '@fleet/protocol';
import type { Hub } from './hub.ts';
import { LysicaKeeper, LYSICA_LAUNCHED } from './keeper.ts';
import { ReleaseNews, type NewsState } from './news.ts';
import { UnreadSessions } from './unread.ts';

/** Marks session `id` as launched by this keeper with what it launches her with now (no refresh due). */
export const launchedNow = (t: { keeper: LysicaKeeper; settings: Map<string, string> }, id: string) =>
  t.settings.set(LYSICA_LAUNCHED, JSON.stringify({ id, fp: (t.keeper as unknown as { fingerprint(): string }).fingerprint() }));

export function stub(opts: { fail?: string; exitAtOnce?: boolean; failHandoff?: string; failKill?: boolean | Error; failSubmit?: Error; submitted?: boolean; queued?: true; reason?: string; refreshQuietMs?: number; persona?: () => Persona } = {}) {
  const settings = new Map<string, string>();
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const audits: string[] = [];
  const events: string[] = [];
  const handoffs: Array<[string, string, Record<string, unknown>]> = [];
  /** Who the hub's record of senders (prompts.ts) was told sent each prompt it typed, in order. */
  const senders: string[] = [];
  const kept = new Map<string, NewsState>();
  const node = { id: 'n1', name: 'desk', online: true, roots: ['/camp'], lastSeen: new Date().toISOString() } as NodeInfo;
  const hub = {
    bus: new EventEmitter(),
    nodes: new Map([[node.id, node]]),
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', name: 'main', status: 'ready' } as AccountInfo]]),
    sessions: new Map<string, SessionInfo>(),
    reported: new Set(['n1']),
    unread: new UnreadSessions(new Map(), () => {}, () => {}),
    stopRequested: new Set<string>(),
    news: new ReleaseNews({ get: (k) => kept.get(k) ?? null, set: (k, v) => { kept.set(k, structuredClone(v)); } }),
    humanIsActive: (_id: string) => false,
    commander: (): string => 'nobody yet',
    relaunchFor: (_s: SessionInfo): Record<string, unknown> => ({}),
    handoffRefusal: (_s: SessionInfo): string | null => null,
    relaunched: (_s: SessionInfo, _launch: Record<string, unknown>): void => {},
    submitRefusal: (_s: SessionInfo): string | null => null,
    pendingResume: new Set<string>(),
    hasPendingResume: (id: string) => hub.pendingResume.has(id),
    startedAt: 0,
    fullAccounts: (_except?: string): Set<string> => new Set(),
    release: { release: 'b'.repeat(40) as string | null, releasing: false },
    telling: new Map<string, Promise<unknown>>(),
    prompts: { submit: (s: SessionInfo, text: string, by: string, how = 'session.submit') => { senders.push(by); return hub.rpc(s.nodeId, how, { sessionId: s.id, text }); } },
    releases: { info: () => hub.release, updating: (_id: string): string | null => null, awaitsUpdate: (_id: string): boolean => false, restarting: (): string[] => [] },
    cfg: { publicUrl: 'http://hub', humanActiveMs: 10_000 },
    db: { setting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string) => { settings.set(k, v); } },
    audit: (_a: string, action: string) => { audits.push(action); },
    event: (e: { kind: string }) => { events.push(e.kind); },
    handoff: async (id: string, to: string) => {
      if (opts.failHandoff) throw new Error(opts.failHandoff);
      const launch = hub.relaunchFor(hub.sessions.get(id)!);
      handoffs.push([id, to, launch]);
      hub.relaunched(hub.sessions.get(id)!, launch);
      return hub.sessions.get(id)!;
    },
    rpc: async (_n: string, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'session.kill' && opts.failKill) throw opts.failKill instanceof Error ? opts.failKill : new Error('rpc timeout');
      if (method === 'session.kill') hub.stopRequested.add(String(params.sessionId)); // as the node's exit event says
      if (method === 'session.forget') { hub.sessions.delete(String(params.sessionId)); return { ok: true }; }
      if (method === 'session.submit' || method === 'session.note') { if (opts.failSubmit) throw opts.failSubmit; return { accepted: opts.submitted ?? true, queued: opts.queued, ...(opts.reason ? { reason: opts.reason } : {}) }; }
      if (opts.fail) throw new Error(opts.fail);
      if (method === 'session.spawn') {
        const s = { id: `s${calls.length}`, nodeId: 'n1', accountId: String(params.accountId), role: 'supervisor', name: String(params.name), state: 'gate', gate: 'trust', cwd: String(params.cwd), createdAt: new Date().toISOString() } as SessionInfo;
        hub.sessions.set(s.id, s);
        return s;
      }
      if (method === 'session.revive') { const s = { ...hub.sessions.get(String(params.sessionId))!, state: opts.exitAtOnce ? 'spawning' as const : 'idle' as const }; hub.sessions.set(s.id, s); return s; }
      if (method === 'session.kill') { const s = { ...hub.sessions.get(String(params.sessionId))!, state: 'exited' as const }; hub.sessions.set(s.id, s); }
      return { ok: true };
    },
  };
  const keeper = new LysicaKeeper(hub as unknown as Hub, { apiToken: 'tok', enabled: true, bootGraceMs: 0, refreshQuietMs: opts.refreshQuietMs ?? 0, persona: opts.persona });
  return { hub, keeper, calls, audits, events, settings, handoffs, senders };
}

export const exitedLysica = (accountId = 'a1'): SessionInfo => ({ id: 'old', nodeId: 'n1', accountId, role: 'supervisor', name: 'Lysica', state: 'exited', cwd: '/camp', createdAt: '2026-12-14T00:00:00Z' } as SessionInfo);
