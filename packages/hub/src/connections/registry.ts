// The owner's accounts as one list (E-5, ADR-031) over whoever keeps each: the plugin host its connections, browser.ts the
// accounts in a browser. A keeper keeps its own records and says how each stands; here they are only listed, by domain, and
// removed. A new way to reach an account (a saved workflow, W-3) is one more keeper and one more `reach.by` of the protocol.
import { DEFAULT_DOMAIN, type ConnectionInfo, type ConnectionList, type ConnectionsLeft } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { noSuchDomain } from './rules.ts';

/** `left`: it has accounts, or may have, that it cannot list now, and why. */
export interface Kept { accounts: ConnectionInfo[]; left?: ConnectionsLeft }
/** What ended with an account besides its record: the browser that is closed to Lysica now. */
export interface Ended { closed?: { nodeId: string; name: string } }

export interface AccountKeeper {
  accounts(): Kept;
  /** Everything Fleet keeps of it, gone. Only ever asked for one that `accounts` lists. */
  remove(id: string): Promise<Ended | void> | Ended | void;
}

/** In the place of a keeper this hub runs without. */
export const without = (left: ConnectionsLeft): AccountKeeper => ({ accounts: () => ({ accounts: [], left }), remove: () => {} });

const WHY: Record<ConnectionsLeft, string> = {
  'vault-closed': 'the vault is not open, so the accounts of plugins are not known now: the Vault page says why',
  'plugins-off': 'this hub runs without plugins, so their accounts are not known now',
};

export class Connections {
  /** `domains`: those of the owner's file. */
  constructor(private readonly keepers: readonly AccountKeeper[], private readonly domains: () => readonly { id: string }[]) {}

  /**
   * Every account, or those of one domain (`default`: of none). One whose domain the file dropped is in none of the file's:
   * it is counted and listed there, with the id its record has, so that no list leaves it out unsaid.
   */
  list(domain?: string): ConnectionList {
    const known = this.domains();
    if (domain !== undefined && domain !== DEFAULT_DOMAIN && !known.some((d) => d.id === domain)) throw new HttpError(400, noSuchDomain(known));
    const kept = this.keepers.map((k) => k.accounts());
    const all = kept.flatMap((k) => k.accounts);
    const homeless = (a: ConnectionInfo) => !known.some((d) => d.id === a.domain);
    return {
      connections: domain === undefined ? all : all.filter(domain === DEFAULT_DOMAIN ? homeless : (a) => a.domain === domain),
      noDomain: all.filter(homeless).length,
      left: kept.flatMap((k) => (k.left ? [k.left] : [])),
    };
  }

  /** The account as it was, and what ended with it. While a keeper cannot list its own, «not here» is not known. */
  async remove(id: string): Promise<{ account: ConnectionInfo } & Ended> {
    let left: ConnectionsLeft | undefined;
    for (const k of this.keepers) {
      const kept = k.accounts();
      const account = kept.accounts.find((a) => a.id === id);
      if (account) return { account, ...(await k.remove(id)) };
      left ??= kept.left;
    }
    throw left ? new HttpError(503, WHY[left]) : new HttpError(404, 'no such account');
  }
}
