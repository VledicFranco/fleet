// The owner's accounts that Fleet reaches in a browser (E-5, ADR-031): a bank, a shop, a utility without a plugin. One record
// each: which computer and which browser profile there keeps its login (ADR-010), what it is for, and its domain. The record
// holds no secret: the login lies in the profile's folder on that computer, which Fleet never reads. Whether Lysica may use
// it is the profile's own switch, read where it is kept and never copied here. One profile is one domain's: whoever is given
// the browser is logged in to everything in it.
import crypto from 'node:crypto';
import { VaultName, type ConnectionInfo, type NodeInfo, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { profileHolder, profileKey } from '../rules/index.ts';
import type { Db } from '../store/index.ts';
import type { AccountKeeper, Ended, Kept } from './registry.ts';
import { browserState, changedIn, kindAsked, kindShown, placeAsked, placed, titleAsked } from './rules.ts';

const MAX_ACCOUNTS = 40;

/** One account's record. It grows by optional fields, and what a later release added stays through a change made here. */
interface Account { id: string; title: string; kind: string; purpose?: string; domain?: string; nodeId: string; profile: string; createdAt: string }
function readAccount(v: unknown): Account {
  const a = v as Partial<Account> | null;
  const texts = [a?.id, a?.title, a?.kind, a?.nodeId, a?.profile, a?.createdAt];
  if (texts.some((t) => typeof t !== 'string') || [a?.domain, a?.purpose].some((t) => t !== undefined && typeof t !== 'string')) throw new Error('not an account in a browser');
  return a as Account;
}

/** The hub, as far as these accounts need it. */
export interface BrowserFleet {
  readonly db: Pick<Db, 'state' | 'profiles' | 'atomic'>;
  readonly nodes: ReadonlyMap<string, NodeInfo>;
  readonly sessions: ReadonlyMap<string, SessionInfo>;
  /** On standby: the database is another hub's to write. */
  readonly handingOver: boolean;
}

export class BrowserAccounts implements AccountKeeper {
  constructor(private readonly fleet: BrowserFleet, private readonly domains: () => readonly { id: string }[]) {}

  private get rows() { return this.fleet.db.state('connections.browser', readAccount); }
  private all(): Account[] { return [...this.rows.all().values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)); }

  accounts(): Kept { return { accounts: this.all().map((a) => this.info(a)) }; }

  private info(a: Account): ConnectionInfo {
    const { nodes, sessions, db } = this.fleet;
    const node = nodes.get(a.nodeId), key = profileKey(a.profile), record = db.profiles.get(a.nodeId, key);
    const used = record?.used === true || [...sessions.values()].some((s) => s.nodeId === a.nodeId && !!s.browser?.profile && profileKey(s.browser.profile) === key);
    const agents = record?.agents === true;
    const state = browserState({ node, used, agents, held: profileHolder(sessions.values(), a.nodeId, a.profile) !== null });
    return { id: a.id, title: a.title, kind: kindShown(a.kind), domain: a.domain ?? null, purpose: a.purpose ?? null, reach: { by: 'browser', nodeId: a.nodeId, node: node?.name ?? null, profile: a.profile, agents, state } };
  }

  /** One in a browser that has others already is in their domain, also when it names none or the owner's file dropped theirs. */
  add(asked: Record<string, unknown>): ConnectionInfo {
    this.mustWrite();
    const title = titleAsked(asked.title), kind = kindAsked(asked.kind);
    const profile = VaultName.safeParse(asked.profile);
    if (!profile.success) throw new HttpError(400, 'a browser\'s name starts with a letter and has only letters, digits, _ . -, at most 64');
    const node = typeof asked.nodeId === 'string' ? this.fleet.nodes.get(asked.nodeId) : undefined;
    if (!node) throw new HttpError(404, 'no such computer');
    const all = this.all(), at = { id: `b${crypto.randomBytes(5).toString('hex')}`, nodeId: node.id, profile: profile.data };
    const beside = this.beside(at, all), theirs = beside[0]?.domain;
    const place = placeAsked({ domain: asked.domain === undefined ? theirs : asked.domain, purpose: asked.purpose }, this.domains(), theirs);
    if (!place.purpose) throw new HttpError(400, 'what it is for is missing: Lysica finds the account by it');
    if (all.length >= MAX_ACCOUNTS) throw new HttpError(409, `${MAX_ACCOUNTS} accounts in a browser is the most there can be`);
    const a = placed<Account>({ ...at, title, kind, createdAt: new Date().toISOString() }, place);
    const other = beside.find((x) => x.domain !== a.domain);
    if (other) throw new HttpError(409, `«${other.title}» is in that browser too, and in ${other.domain ? `the domain ${other.domain}` : 'no domain'}: a browser is one domain's, for whoever gets it is logged in to everything in it. Pick another browser, or move that account first`);
    this.rows.set(a.id, a);
    return this.info(a);
  }

  /** What the owner changed of it. Its browser is one domain's, so a new domain takes the other accounts in it along (`moved`: their ids). `changed`: what is different now, by name. */
  change(id: string, asked: Record<string, unknown>): { account: ConnectionInfo; changed: string[]; moved: string[] } {
    this.mustWrite();
    const all = this.all(), was = this.must(id, all);
    const place = placeAsked(asked, this.domains(), was.domain);
    if (place.purpose === null) throw new HttpError(400, 'what it is for is missing: Lysica finds the account by it');
    const now = placed<Account>({ ...was, ...(asked.title === undefined ? {} : { title: titleAsked(asked.title) }), ...(asked.kind === undefined ? {} : { kind: kindAsked(asked.kind) }) }, place);
    const along = now.domain === was.domain ? [] : this.beside(was, all).map((x) => placed(x, { domain: now.domain ?? null }));
    this.fleet.db.atomic(() => { for (const x of [now, ...along]) this.rows.set(x.id, x); });
    return { account: this.info(now), changed: changedIn(was, now, ['title', 'kind', 'domain', 'purpose']), moved: along.map((x) => x.id) };
  }

  /**
   * Its record goes; its login stays in the browser on that computer. A browser that no other account is in is closed to
   * Lysica with it: she can start, restart or move no session there with a login the owner took off the list. One that has the
   * browser now keeps it until it is stopped, as when the owner closes the switch.
   */
  remove(id: string): Ended {
    this.mustWrite();
    const all = this.all(), a = this.must(id, all), { profiles } = this.fleet.db;
    const record = this.beside(a, all).length ? null : profiles.get(a.nodeId, profileKey(a.profile));
    this.fleet.db.atomic(() => {
      if (record?.agents) profiles.setAgents(a.nodeId, profileKey(a.profile), record.name, false);
      this.rows.delete(id);
    });
    return record?.agents ? { closed: { nodeId: a.nodeId, name: record.name } } : {};
  }

  /** The other accounts in the same browser. */
  private beside(a: Pick<Account, 'id' | 'nodeId' | 'profile'>, all: readonly Account[]): Account[] {
    return all.filter((x) => x.id !== a.id && x.nodeId === a.nodeId && profileKey(x.profile) === profileKey(a.profile));
  }

  private must(id: string, all: readonly Account[]): Account {
    const a = all.find((x) => x.id === id);
    if (!a) throw new HttpError(404, 'no such account in a browser');
    return a;
  }

  private mustWrite(): void { if (this.fleet.handingOver) throw new HttpError(503, 'a new release of the hub is taking over; ask again in a moment'); }
}
