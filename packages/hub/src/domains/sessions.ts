// Which domain each worker's session is in (ADR-021). The hub decides it from the folder its computer resolved, and writes
// it over whatever the computer reports. Once a session is in a domain of the file that is recorded (ADR-016) and stays,
// whatever the file says later, for as long as the session is on record: a handoff, a revive and a restart keep the
// conversation, so they keep its domain. One in DEFAULT_DOMAIN is not recorded: it joins when the file first lists its
// folder. A hub on standby works domains out and writes nothing; it reads the records again when it serves.
import { DEFAULT_DOMAIN, type DomainBrief, type NewFleetEvent, type NodeInfo, type SessionInfo } from '@fleet/protocol';
import type { Db, FeatureState } from '../store/index.ts';
import type { DomainsConfig } from './file.ts';
import { domainOf } from './match.ts';
import { nameWarnings } from './warnings.ts';

/** The hub's registry, as far as domains need it. */
export interface DomainsFleet {
  nodes: ReadonlyMap<string, NodeInfo>;
  accounts: ReadonlyMap<string, { name: string }>;
  sessions: ReadonlyMap<string, SessionInfo>;
  /** On standby: the database is another hub's to write. */
  readonly handingOver: boolean;
  event(e: Omit<NewFleetEvent, 'at'>): unknown;
}

interface Kept { domain: string; nodeId: string; at: string }
function readKept(v: unknown): Kept {
  const k = v as Partial<Kept> | null;
  if (typeof k?.domain !== 'string' || typeof k.nodeId !== 'string' || typeof k.at !== 'string') throw new Error('not a session\'s domain');
  return { domain: k.domain, nodeId: k.nodeId, at: k.at };
}

export class SessionDomains {
  private readonly stored: FeatureState<Kept>;
  private kept = new Map<string, Kept>();

  constructor(readonly config: DomainsConfig = { file: null, domains: [] }, db: Db, private readonly fleet: DomainsFleet) {
    this.stored = db.state('domains.sessions', readKept);
  }

  /** What everyone with access to the hub sees of the domains, in the file's order. */
  brief(): DomainBrief[] { return this.config.domains.map(({ id, name }) => ({ id, name })); }

  /** Reads the records (another hub may have written meanwhile) and marks every session the hub knows. */
  load(): void {
    this.kept = this.stored.all();
    for (const s of this.fleet.sessions.values()) this.mark(s);
  }

  /** Writes a session's domain on it, in place of what it came with: a worker's, and nobody else's (Lysica works for all). */
  mark(s: SessionInfo): void {
    if (s.role !== 'worker') { delete s.domain; return; }
    const node = this.fleet.nodes.get(s.nodeId);
    s.domain = this.kept.get(s.id)?.domain ?? domainOf(this.config.domains, { cwd: s.cwd, node: node?.name, os: node?.os });
  }

  /** Records the domain a marked session is in, the first time it is in one of the file. */
  keep(s: SessionInfo): void {
    if (!s.domain || s.domain === DEFAULT_DOMAIN || this.kept.has(s.id) || this.fleet.handingOver) return;
    const k = { domain: s.domain, nodeId: s.nodeId, at: new Date().toISOString() };
    this.stored.set(s.id, k);
    this.kept.set(s.id, k);
    this.fleet.event({ kind: 'session.domain', sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId, actor: 'system', data: { domain: s.domain } });
  }

  /**
   * This hub serves now: what it only remembers (a computer that is away) is recorded too, and the log says what the file
   * names that Fleet has never seen. It never throws: a full disk must not stop a hand-over, and a session's next report
   * records it.
   */
  serving(): void {
    for (const w of nameWarnings(this.config.domains, this.names())) console.error(`[fleet-hub] ${this.config.file}: ${w}`);
    try { for (const s of this.fleet.sessions.values()) this.keep(s); } catch (e) { console.error('[fleet-hub] the sessions\' domains were not saved:', e instanceof Error ? e.message : e); }
  }

  /** The names of the computers and accounts Fleet has, connected or not. */
  names(): { nodes: Set<string>; accounts: Set<string> } {
    return { nodes: new Set([...this.fleet.nodes.values()].map((n) => n.name)), accounts: new Set([...this.fleet.accounts.values()].map((a) => a.name)) };
  }

  /** A session was removed: its record goes with it. */
  forget(sessionId: string): void {
    this.kept.delete(sessionId);
    if (!this.fleet.handingOver) this.stored.delete(sessionId);
  }

  /** A computer said all the sessions it has: the records of any other go. */
  prune(nodeId: string, live: ReadonlySet<string>): void {
    for (const [id, k] of this.kept) if (k.nodeId === nodeId && !live.has(id)) this.forget(id);
  }
}
