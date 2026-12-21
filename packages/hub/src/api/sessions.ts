// The session routes: spawn (with vault secrets and a browser, ADR-010), read, kill, forget, trust (owner only), prompt
// (or a suggestion), keys, interrupt, answer, screen, events, wait, handoff, grant and auto-rotate (owner only). Every
// supervisor write goes through arbitration first, and every write is audited.
import crypto from 'node:crypto';
import { keysToData, PERMISSION_MODES, WORKTREE_SPAWN_MS, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { LYSICA_TRUSTED, type Hub } from '../fleet/index.ts';
import { addToList, campKey, isLysica } from '../lysica/index.ts';
import { browserAsked, grantRefusal, heldSecretsRefusal, profileHolder, profileKey, profileRefusal, secretsAsked, waitPredicate, waitRequest } from '../rules/index.ts';
import { acted, guard, limitParam, mustSession, refs, shadowGate, str } from './common.ts';
import type { TaskRunner } from '../tasks/index.ts';
import type { Router } from './router.ts';
import { needVault, NO_VAULT, type VaultDeps } from './vault.ts';

/** How long a browser profile stays held, and its spawn's chooser pending, after a spawn the node did not answer: past a
 *  node's redial and inventory (one that makes a worktree may take WORKTREE_SPAWN_MS more). */
const UNSURE_SPAWN_MS = 120_000;

export function sessionRoutes(r: Router, hub: Hub, tasks: TaskRunner | null = null, vault: VaultDeps = NO_VAULT): void {
  /** Browser profiles a spawn is starting with right now, by node: a second spawn with one is refused like a live one. */
  const starting = new Set<string>();
  r.route('POST', '/api/sessions', async (c) => {
    const nodeId = str(c.body.nodeId, 'nodeId');
    if (!hub.nodes.has(nodeId)) throw new HttpError(404, 'no such node');
    const mode = c.body.permissionMode ? String(c.body.permissionMode) : undefined;
    if (mode && (!(PERMISSION_MODES as readonly string[]).includes(mode) || !hub.cfg.allowedPermissionModes.includes(mode))) throw new HttpError(403, `permission mode ${mode} is not allowed by hub policy`);
    const accountId = c.body.accountId ? String(c.body.accountId) : hub.pickAccount(nodeId)?.id;
    if (!accountId) throw new HttpError(409, 'no ready account with headroom on this node');
    const acc = hub.accounts.get(accountId);
    if (!acc || acc.nodeId !== nodeId) throw new HttpError(400, 'account is not on that node');
    // One writer per folder: a task's worker owns its folder until the task ends, and only the hub names a session
    // `task-<id>` (the runner adopts such a session as its task's worker; RFC 002 A-4).
    if (tasks && /^task-/i.test(String(c.body.name ?? ''))) throw new HttpError(400, 'names starting with task- belong to Fleet\'s tasks');
    const cwd = str(c.body.cwd, 'cwd');
    // Its own git worktree (N-7). Never a fallback to the shared folder: anything but a yes or a no is refused, and so is
    // a node that would not understand the question.
    const worktree = c.body.worktree ?? false;
    if (typeof worktree !== 'boolean') throw new HttpError(400, 'worktree must be true or false');
    if (worktree && !hub.nodes.get(nodeId)?.worktrees) throw new HttpError(409, 'the Fleet on that computer predates worktrees: update it, or start without one');
    // Resolving costs a round trip, so only when a task is active on that computer. A worktree is a folder no task has.
    const task = !worktree && tasks?.hasActive(nodeId) ? tasks.taskIn(nodeId, await tasks.resolveFolder(nodeId, cwd)) : undefined;
    if (task) throw new HttpError(409, `task ${task.id} is working in that folder`);
    // Vault secrets (each must exist; the supervisor only those open to agents) and a browser (the supervisor only a
    // profile the owner opened to agents; the profile free on that node).
    const asked = secretsAsked(c.body.secrets);
    if ('status' in asked) throw new HttpError(asked.status, asked.error);
    const wants = browserAsked(c.body.browser);
    if ('status' in wants) throw new HttpError(wants.status, wants.error);
    const names = asked.names;
    if (names.length) {
      const refused = grantRefusal(c.actor, names, needVault(vault).list());
      if (refused) throw new HttpError(refused.status, refused.error);
      if (!vault.grants) throw new HttpError(503, 'the vault is not open');
    }
    const profile = wants.browser?.profile ?? null;
    const closed = profileRefusal(c.actor, profile, profile === null ? null : hub.db.profiles.get(nodeId, profileKey(profile)));
    if (closed) throw new HttpError(closed.status, closed.error);
    const lock = profile === null ? null : `${nodeId}\u0000${profileKey(profile)}`;
    const holder = profileHolder(hub.sessions.values(), nodeId, profile);
    if (holder || (lock && starting.has(lock))) throw new HttpError(409, `the browser profile ${profile} is in use by ${holder ? `session ${holder}` : 'a session starting'} on that node`);
    if (c.actor === 'supervisor') shadowGate(hub, 'spawn', { nodeId, accountId, sessionId: null });
    // The supervisor's budget (V-4): the start and its worker are recorded now (the worker by the spawn id the node
    // keeps), taken back if the node refuses; one the node may still start holds a worker's place until its node reports
    // (or, while it stays linked, 2 minutes), across a restart of the hub.
    const spent = hub.budget.start(c.actor, 'spawn');
    const unsureMs = UNSURE_SPAWN_MS + (worktree ? WORKTREE_SPAWN_MS : 0);
    let unsure = false;
    let started: SessionInfo | undefined;
    try {
      const grant = names.length ? vault.grants!.mint() : null;
      const by = c.actor === 'human' ? 'human' : 'supervisor';
      // A named profile's spawn gets an id the node keeps with the session, and its chooser is recorded under that id
      // before the node is asked: only the session carrying it takes that chooser (ADR-010 §7). Written before the lock
      // is taken, so a write that fails holds nothing. A worktree's spawn has one too: it can be long under way (caps.ts).
      const spawnId = spent?.spawnId ?? (profile === null && !worktree ? undefined : crypto.randomUUID());
      if (spawnId && profile !== null) hub.db.profiles.pending(spawnId, nodeId, by, Date.now() + unsureMs);
      if (lock) starting.add(lock);
      let s;
      try {
        s = await hub.rpc(nodeId, 'session.spawn', {
          accountId, cwd: str(c.body.cwd, 'cwd'), name: c.body.name ? String(c.body.name) : undefined, model: c.body.model ? String(c.body.model) : undefined,
          permissionMode: mode, role: 'worker', prompt: c.body.prompt ? String(c.body.prompt) : undefined, autoRotate: Boolean(c.body.autoRotate),
          grant: c.actor === 'human' && c.body.grant === 'drive' ? 'drive' : 'observe',
          browser: wants.browser, spawnId, worktree: worktree || undefined,
          vault: grant ? { token: grant.token, names } : undefined,
        }, worktree ? WORKTREE_SPAWN_MS : undefined);
      } catch (e) {
        // Never reached the node (offline), or the node refused it (`unsent`): settled, nothing will turn up. Otherwise (a
        // timeout, a link lost mid-call) the node may still start it, so the profile stays held, and its chooser pending,
        // until its inventory can show the session. Its vault token is never bound: its reads fail closed.
        if (e instanceof HttpError && e.unsent) {
          spent?.refused();
          if (lock) starting.delete(lock);
          if (spawnId && profile !== null) hub.db.profiles.settled(spawnId);
        } else {
          unsure = true;
          if (lock) setTimeout(() => starting.delete(lock), unsureMs).unref();
        }
        throw e;
      }
      if (lock) starting.delete(lock);
      started = s;
      // The spawn is recorded first: a grant that fails to bind (its reads then fail closed) still leaves the session on record.
      hub.audit(c.actor, 'spawn', refs(s), { cwd: s.cwd, account: acc.name, autoPicked: !c.body.accountId, model: s.model, permissionMode: s.permissionMode, ...(wants.browser ? { browser: wants.browser.profile } : {}), ...(s.worktree ? { branch: s.worktree.branch } : {}) });
      // A profile's first use puts it on record, closed to agents until the owner opens it; who chose it for this session
      // decides whether the hub may start it there again once the owner closes it (Hub.relaunchRefused).
      if (profile !== null) {
        hub.db.profiles.ensure(nodeId, profileKey(profile), profile);
        hub.db.profiles.chose(s.id, nodeId, by);
        hub.db.profiles.settled(spawnId!);
      }
      if (grant) {
        vault.grants!.bind(grant.hash, s, names, c.actor === 'human' ? 'human' : 'supervisor');
        hub.audit(c.actor, 'vault.grant', refs(s), { names });
      }
      return s;
    } finally {
      if (unsure) spent?.unsure(nodeId); else spent?.done(started);
    }
  });
  r.route('GET', '/api/sessions/:id', (c) => mustSession(hub, c.params[0]));
  r.route('DELETE', '/api/sessions/:id', async (c) => {
    const s = mustSession(hub, c.params[0]);
    guard(hub, c, s, 'act', 'kill');
    hub.audit(c.actor, 'kill', refs(s));
    return acted(hub, c, s, 'kill', hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id }));
  });
  r.route('POST', '/api/sessions/:id/forget', async (c) => {
    const s = mustSession(hub, c.params[0]);
    guard(hub, c, s, 'act', 'forget');
    // Audited once the node removed it: a node refuses to forget a running session.
    const r = await hub.rpc(s.nodeId, 'session.forget', { sessionId: s.id });
    // Its worktree stays on that computer, and from here on only this line says where.
    hub.audit(c.actor, 'forget', refs(s), s.worktree ? { worktree: s.worktree.path, branch: s.worktree.branch } : {});
    return r;
  });
  // One-click answer to Claude Code's "trust this folder?" question. Owner only: it is a security decision. For Lysica the
  // answer is remembered, so the keeper can let her back into her base camp when it starts her again (ADR-008).
  r.route('POST', '/api/sessions/:id/trust', async (c) => {
    const s = mustSession(hub, c.params[0]);
    const r = await hub.rpc(s.nodeId, 'session.trust', { sessionId: s.id });
    if (isLysica(s)) hub.db.setSetting(LYSICA_TRUSTED, addToList(hub.db.setting(LYSICA_TRUSTED), campKey(s.nodeId, s.cwd)));
    hub.audit(c.actor, 'trust', { sessionId: s.id, nodeId: s.nodeId }, { cwd: s.cwd, ...(s.worktree ? { repo: s.worktree.repo } : {}) });
    return r;
  }, true);
  r.route('POST', '/api/sessions/:id/prompt', async (c) => {
    await hub.telling.get(c.params[0]); // before anything is decided: who may prompt it is judged as it is afterwards
    const s = mustSession(hub, c.params[0]);
    const text = str(c.body.text, 'text');
    if (guard(hub, c, s, 'prompt', 'prompt') === 'suggest') {
      const sug = hub.db.addSuggestion(s.id, text);
      hub.suggestionChanged(sug);
      hub.audit(c.actor, 'suggest', refs(s), { text: text.slice(0, 2000) });
      c.res.statusCode = 202;
      return { suggestion: sug };
    }
    const refused = hub.submitRefusal(s);
    if (refused) throw new HttpError(409, refused);
    if (c.actor === 'human') hub.markHuman(s.id);
    const r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text });
    hub.audit(c.actor, 'prompt', refs(s), { text: text.slice(0, 2000), accepted: r.accepted });
    return r;
  });
  r.route('POST', '/api/sessions/:id/keys', async (c) => {
    const s = mustSession(hub, c.params[0]);
    guard(hub, c, s, 'act', 'keys');
    const data = Array.isArray(c.body.keys) ? keysToData(c.body.keys.map(String)) : str(c.body.data, 'keys or data');
    hub.audit(c.actor, 'keys', refs(s), { keys: Array.isArray(c.body.keys) ? c.body.keys : '[raw]' });
    return acted(hub, c, s, 'keys', c.actor === 'human' ? hub.type(s, data) : hub.rpc(s.nodeId, 'session.input', { sessionId: s.id, data }), Array.isArray(c.body.keys) ? c.body.keys : [data]);
  });
  r.route('POST', '/api/sessions/:id/interrupt', async (c) => {
    const s = mustSession(hub, c.params[0]);
    guard(hub, c, s, 'act', 'interrupt');
    hub.audit(c.actor, 'interrupt', refs(s));
    return acted(hub, c, s, 'interrupt', hub.rpc(s.nodeId, 'session.interrupt', { sessionId: s.id }));
  });
  r.route('POST', '/api/sessions/:id/answer', async (c) => {
    const s = mustSession(hub, c.params[0]);
    guard(hub, c, s, 'act', 'answer');
    const choice = Number(c.body.choice);
    hub.audit(c.actor, 'answer', refs(s), { choice, permission: s.pendingPermission ?? null });
    return acted(hub, c, s, 'answer', hub.rpc(s.nodeId, 'session.answer', { sessionId: s.id, choice }), [choice]);
  });
  r.route('GET', '/api/sessions/:id/screen', async (c) => { const s = mustSession(hub, c.params[0]); return hub.rpc(s.nodeId, 'session.screen', { sessionId: s.id, scrollback: c.url.searchParams.has('scrollback') }); });
  r.route('GET', '/api/sessions/:id/events', (c) => ({ events: hub.db.sessionEvents(mustSession(hub, c.params[0]).id, limitParam(c, 100)) }));
  r.route('POST', '/api/sessions/:id/wait', async (c) => {
    const s = mustSession(hub, c.params[0]);
    const asked = waitRequest(c.body.until, c.body.timeoutMs);
    if ('error' in asked) throw new HttpError(400, asked.error);
    const pred = waitPredicate(asked.until, s.state);
    const timeoutMs = asked.timeoutMs;
    // A long poll: if the caller hangs up, stop waiting instead of holding a listener for up to 10 minutes.
    const gone = new AbortController();
    c.res.on('close', () => gone.abort());
    const ok = await hub.waitSession(s.id, pred, timeoutMs, gone.signal);
    return { session: hub.sessions.get(s.id) ?? s, timedOut: !ok };
  });
  r.route('POST', '/api/sessions/:id/handoff', async (c) => {
    const s = mustSession(hub, c.params[0]);
    if (c.actor === 'supervisor') {
      guard(hub, c, s, 'act', 'handoff');
      // A relaunch of a session holding a secret the owner closed to agents is the owner's alone (the vault closed:
      // which ones it holds cannot be told, so it is refused too).
      const held = hub.db.grants.namesOf(s.id);
      const refused = held.length ? heldSecretsRefusal(held, needVault(vault).list()) : null;
      if (refused) throw new HttpError(refused.status, refused.error);
    }
    // A handoff starts an exited session again: for the supervisor, a start and a worker of its own (V-4). The session
    // is its worker from now on; the start is taken back only if the node was never asked or refused it (`unsent`) and
    // the session is still exited (a node that fails a handoff may restart it on its own account first, and reports
    // that before it answers); after a timeout or a lost link it may have started it, so it holds a place until its node
    // reports it.
    const restart = s.state === 'exited' ? hub.budget.start(c.actor, 'restart', s.id) : null;
    try {
      const moved = await acted(hub, c, s, 'handoff', hub.handoff(s.id, c.body.accountId ? String(c.body.accountId) : undefined, c.actor));
      restart?.done();
      return moved;
    } catch (e) {
      if (!(e instanceof HttpError && e.unsent)) restart?.unsure(s.nodeId);
      else if (hub.sessions.get(s.id)?.state === 'exited') restart?.refused();
      else restart?.done();
      throw e;
    }
  });
  r.route('POST', '/api/sessions/:id/grant', async (c) => {
    const s = mustSession(hub, c.params[0]);
    const grant = c.body.grant === 'drive' ? 'drive' : 'observe';
    hub.audit(c.actor, 'grant', refs(s), { grant });
    return hub.rpc(s.nodeId, 'session.update', { sessionId: s.id, grant });
  }, true);
  r.route('POST', '/api/sessions/:id/auto-rotate', async (c) => {
    const s = mustSession(hub, c.params[0]);
    hub.audit(c.actor, 'auto-rotate', refs(s), { autoRotate: Boolean(c.body.autoRotate) });
    return hub.rpc(s.nodeId, 'session.update', { sessionId: s.id, autoRotate: Boolean(c.body.autoRotate) });
  }, true);
}
