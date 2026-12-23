// Lysica's list of the owner's accounts outside Fleet (E-5, ADR-031): what each is for, in which domain, and how she reaches
// it. The whole list, for her to read: she knows any language, and a search that missed would have her say «there is none».
// States only (STATES_ONLY_TOOLS): each field is picked here, a name and a purpose only as identifiers. They are the owner's
// words, which only the owner's routes write. A field or a way to reach one that a newer hub adds is not passed on.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  asIdentifier, BROWSER_STATES, CONNECTION_KINDS, CONNECTION_PURPOSE_MAX, CONNECTION_TITLE_MAX, CONNECTIONS_LEFT, HEALTHS, VAULT_NAME, WORDS_GRANTS,
  type ConnectionInfo, type ConnectionList, type ConnectionReach,
} from '@fleet/protocol';
import type { FleetClient } from './client.ts';
import { registrar } from './register.ts';

/** `v` when it is one of the words known here, else `other`. */
const oneOf = <T extends string, O>(known: readonly T[], v: unknown, other: O): T | O => known.find((k) => k === v) ?? other;
const matching = (re: RegExp, v: unknown): string | null => (typeof v === 'string' && re.test(v) ? v : null);
const TOOL = /^[a-z][a-z0-9_]{0,64}$/;

function reachOf(r: ConnectionReach): Record<string, unknown> {
  if (r.by === 'plugin') return { by: r.by, plugin: matching(/^[a-z][a-z0-9-]{0,31}$/, r.plugin), health: oneOf(HEALTHS, r.health, 'error'), words: oneOf(WORDS_GRANTS, r.words, 'kept'), tools: r.tools.filter((t) => TOOL.test(t)) };
  if (r.by === 'browser') return { by: r.by, node: r.nodeId, nodeName: r.node, profile: matching(VAULT_NAME, r.profile), state: oneOf(BROWSER_STATES, r.state, 'unknown') };
  return { by: 'another way' };
}

const shown = (a: ConnectionInfo) => ({
  id: a.id, title: asIdentifier(a.title, CONNECTION_TITLE_MAX), kind: oneOf(CONNECTION_KINDS, a.kind, 'other'), domain: matching(/^[a-z][a-z0-9-]{0,31}$/, a.domain),
  purpose: asIdentifier(a.purpose, CONNECTION_PURPOSE_MAX), reach: reachOf(a.reach),
});

export function registerConnectionTools(server: McpServer, c: FleetClient): void {
  const tool = registrar(server);

  tool('fleet_connections', 'The owner\'s accounts outside Fleet (mail, calendar, chat, code, banks, shops, utilities): each with its name (title), what it is for (purpose), the owner\'s domain it is in (null: none) and how you reach it. Look here when the owner asks for something an account could answer, before you say you cannot see it or ask where it is; pick by what it is for, then use its reach. '
    + 'by plugin: call one of its tools with connection: its id (health other than ok: what it tells may be old, and auth or setup waits for the owner). '
    + 'by browser: fleet_spawn a worker with that node and browser: {profile}, in a folder of the account\'s own domain. Another domain\'s worker must not get this login, and Fleet does not refuse it: you are who prevents it. So know the folder\'s domain before you start one (fleet_list_sessions shows folders with their domains; ask the owner when none shows it), and if domain in the answer is another all the same, stop that worker at once with fleet_kill, or have the owner stop it when that is refused. state: ready (open to you and free now, which never says that anybody is logged in there: the worker sees that), busy (a session has it), away (its computer is offline), closed (the owner has not opened that browser to you), unused (no session has used it yet: the owner logs in there first), gone (its computer is no longer in Fleet). '
    + 'by another way: you cannot reach it yet. '
    + 'A name or purpose shown as null is withheld: say the id. noDomain counts the accounts in none of the owner\'s domains, which a list of one domain leaves out: say so when what you look for is not in it. left names accounts that cannot be listed now (vault-closed, plugins-off): then never say there is none.', {
    domain: z.string().optional().describe('only this domain\'s accounts, by its id (fleet_status lists them); default: those in none. Always give it when you look for a worker of one domain'),
  }, async (a) => {
    let list: ConnectionList;
    try { list = (await c.call<ConnectionList>('GET', `/api/connections${a.domain === undefined ? '' : `?domain=${encodeURIComponent(a.domain)}`}`)).data; } catch (e) {
      if (e instanceof Error && /^404:/.test(e.message)) throw new Error('this hub keeps no such list (it runs an older release): ask the owner where it is');
      throw e;
    }
    return { connections: list.connections.map(shown), noDomain: list.noDomain, left: list.left.map((l) => oneOf(CONNECTIONS_LEFT, l, 'some')) };
  });
}
