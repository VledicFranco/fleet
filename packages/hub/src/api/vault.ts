// The vault's routes (ADR-009, docs/spec.md «Vault»): the owner lists, adds or replaces, reveals (password again, one
// value, no-store) and deletes secrets; the supervisor (only it: the owner reveals) lists and reads those open to
// agents; a session reads the ones granted to it with its vault token (server.ts decides that credential), as JSON or,
// with ?raw, the bare value; anyone logged in lists the browser profiles on record or used, and the owner opens or
// closes one to agents. Every value read or written is audited by name and actor: never a value or a token in an
// audit, an event, a log or an error.
import { VaultName, type VaultEntry } from '@fleet/protocol';
import { VaultRefused, type OpenedKey, type Vault } from '@fleet/vault';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { profileKey, profilesUsed } from '../rules/index.ts';
import type { SessionGrants } from '../vault/index.ts';
import type { Ctx, Router } from './router.ts';

/** The vault as the routes need it: null when it could not be opened (`problem` says why: the routes answer 503). */
export interface VaultDeps {
  vault: Vault | null;
  key: OpenedKey['source'] | null;
  grants: SessionGrants | null;
  problem?: string;
}
export const NO_VAULT: VaultDeps = { vault: null, key: null, grants: null, problem: 'this hub runs without a vault' };

export function needVault(d: VaultDeps): Vault {
  if (!d.vault) throw new HttpError(503, `the vault is not open: ${d.problem ?? 'unknown reason'}`);
  return d.vault;
}

/** A vault call, its refusals turned into the API's answer. A record that will not decrypt is a 500, named, not shown. */
function vaultCall<T>(name: string, f: () => T): T {
  try { return f(); } catch (e) {
    if (!(e instanceof VaultRefused)) throw e;
    if (e.reason === 'tampered' || e.reason === 'wrong_key') {
      console.error(`[fleet-hub] vault: the secret ${name} cannot be decrypted (${e.reason})`);
      throw new HttpError(500, e.message);
    }
    throw new HttpError(400, e.message);
  }
}

export function vaultRoutes(r: Router, hub: Hub, deps: VaultDeps): void {
  // A tampered row is no one's to read until the owner replaces it: Lysica is not shown it.
  const agentsOnly = (xs: VaultEntry[]) => xs.filter((x) => x.agents && !x.tampered);
  const value = (c: Ctx, v: string) => { c.res.setHeader('cache-control', 'no-store'); return { value: v }; };
  /** The agent routes serve the supervisor alone: the owner reads a value through reveal, which asks the password again. */
  const supervisorOnly = (c: Ctx) => { if (c.actor !== 'supervisor') throw new HttpError(403, 'these routes are the supervisor\'s; the owner reveals a value on the Vault page'); };

  r.route('GET', '/api/vault', () => ({ key: deps.key, secrets: needVault(deps).list() }), true);
  r.route('PUT', '/api/vault/:name', (c) => {
    const v = needVault(deps);
    const name = c.params[0];
    const { note, agents } = c.body;
    if (note !== undefined && typeof note !== 'string') throw new HttpError(400, 'note is text');
    if (agents !== undefined && typeof agents !== 'boolean') throw new HttpError(400, 'agents is true or false');
    const replaced = v.entry(name) !== null;
    const e = vaultCall(name, () => v.put(name, c.body.value as string, { note, agents }));
    // A new secret under a name deleted before is not granted by the grants the old one had (those read 404 meanwhile).
    if (!replaced) deps.grants?.forgetName(name);
    hub.audit(c.actor, 'vault.put', {}, { name: e.name, agents: e.agents, replaced });
    return e;
  }, true);
  r.route('POST', '/api/vault/:name/reveal', (c) => {
    const v = needVault(deps);
    // The cookie alone must not open the vault; wrong guesses count against login's limit (server.ts).
    if (!c.checkPassword(c.body.password)) throw new HttpError(401, 'wrong password');
    const name = c.params[0];
    const got = vaultCall(name, () => v.get(name));
    if (got === null) throw new HttpError(404, 'no such secret');
    hub.audit(c.actor, 'vault.reveal', {}, { name });
    return value(c, got);
  }, true);
  r.route('DELETE', '/api/vault/:name', (c) => {
    const name = c.params[0];
    if (!needVault(deps).delete(name)) throw new HttpError(404, 'no such secret');
    hub.audit(c.actor, 'vault.delete', {}, { name });
    return { ok: true };
  }, true);

  r.route('GET', '/api/vault/agent', (c) => { supervisorOnly(c); return { secrets: agentsOnly(needVault(deps).list()) }; });
  r.route('GET', '/api/vault/agent/:name', (c) => {
    supervisorOnly(c);
    const v = needVault(deps);
    const name = c.params[0];
    const e = v.entry(name);
    if (!e) throw new HttpError(404, 'no such secret');
    if (!e.agents) throw new HttpError(403, 'the owner has closed this secret to agents');
    const got = vaultCall(name, () => v.get(name));
    if (got === null) throw new HttpError(404, 'no such secret');
    hub.audit(c.actor, 'vault.read', {}, { name });
    return value(c, got);
  });
  // The session's credential (its vault token) is checked by server.ts before this runs: c.vaultSession is that session.
  r.route('GET', '/api/vault/session/:name', (c) => {
    const s = c.vaultSession;
    if (!s) throw new HttpError(401, 'not logged in');
    const v = needVault(deps);
    const name = c.params[0];
    if (!s.names.includes(name)) throw new HttpError(403, 'that secret was not granted to this session');
    // The supervisor's grant holds only while the owner leaves the secret open to agents.
    const e = v.entry(name);
    if (e && !e.agents && s.by !== 'human') throw new HttpError(403, 'the owner has closed this secret to agents');
    const got = vaultCall(name, () => v.get(name));
    if (got === null) throw new HttpError(404, 'no such secret');
    hub.audit('system', 'vault.use', { sessionId: s.sessionId, nodeId: s.nodeId }, { name });
    // ?raw: the bare value as text, for a shell to read into a variable without a JSON parser (nothing echoes it).
    if (c.url.searchParams.has('raw')) {
      c.res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      c.res.end(got);
      return undefined;
    }
    return value(c, got);
  }, false, 'vault-session');

  r.route('GET', '/api/vault/profiles', () => ({ profiles: profilesUsed(hub.sessions.values(), hub.db.profiles.all()) }));
  // The owner opens a browser profile to agents (the supervisor may then start a session with it) or closes it.
  r.route('POST', '/api/vault/profiles/:nodeId/:name', (c) => {
    const [nodeId, name] = c.params;
    if (!hub.nodes.has(nodeId)) throw new HttpError(404, 'no such node');
    if (!VaultName.safeParse(name).success) throw new HttpError(400, 'a profile name starts with a letter and has only letters, digits, _ . -, at most 64');
    if (typeof c.body.agents !== 'boolean') throw new HttpError(400, 'agents is true or false');
    const p = hub.db.profiles.setAgents(nodeId, profileKey(name), name, c.body.agents);
    hub.audit(c.actor, 'vault.profile', { nodeId }, { name: p.name, agents: p.agents });
    return { nodeId: p.nodeId, name: p.name, agents: p.agents };
  }, true);
}
