// The account routes: add (or adopt an existing logged-in config dir), log in through a web terminal, refresh the
// login state, probe usage with /usage, remove. Adding, logging in and removing are the owner's only. Removing one
// removes its sessions, and so their own worktrees: held back beside an active task as a session's removal is (N-7).
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { TaskRunner } from '../tasks/index.ts';
import { mustAccount, str } from './common.ts';
import type { Router } from './router.ts';

export function accountRoutes(r: Router, hub: Hub, tasks: TaskRunner | null = null): void {
  r.route('POST', '/api/accounts', async (c) => {
    const nodeId = str(c.body.nodeId, 'nodeId');
    const adoptConfigDir = c.body.adoptConfigDir ? String(c.body.adoptConfigDir) : undefined;
    const a = await hub.rpc(nodeId, 'account.create', { name: str(c.body.name, 'name'), adoptConfigDir });
    hub.audit(c.actor, 'account.create', { accountId: a.id, nodeId }, { name: a.name, adopted: Boolean(adoptConfigDir) });
    return a;
  }, true);
  r.route('POST', '/api/accounts/:id/login', async (c) => {
    const a = mustAccount(hub, c.params[0]);
    hub.audit(c.actor, 'account.login', { accountId: a.id, nodeId: a.nodeId }, { name: a.name });
    return hub.rpc(a.nodeId, 'account.login', { accountId: a.id });
  }, true);
  r.route('POST', '/api/accounts/:id/refresh', async (c) => { const a = mustAccount(hub, c.params[0]); return hub.rpc(a.nodeId, 'account.refresh', { accountId: a.id }); });
  r.route('POST', '/api/accounts/:id/probe', async (c) => {
    const a = mustAccount(hub, c.params[0]);
    hub.audit(c.actor, 'account.probe', { accountId: a.id, nodeId: a.nodeId }, { name: a.name });
    return hub.rpc(a.nodeId, 'account.probe', { accountId: a.id }, 90_000);
  });
  r.route('DELETE', '/api/accounts/:id', async (c) => {
    const a = mustAccount(hub, c.params[0]);
    // The node removes the account's sessions with it, their worktrees too (ADR-025): not beside an active task there.
    const trees = [...hub.sessions.values()].flatMap((s) => (s.accountId === a.id && s.worktree ? [s.worktree] : []));
    const held = trees.length && tasks?.folders.hasActive(a.nodeId) ? tasks.folders.worktreeRemovalBlocked(a.nodeId, trees) : null;
    if (held) throw new HttpError(409, `${held}: remove the account once the task ends`);
    hub.audit(c.actor, 'account.remove', { accountId: a.id, nodeId: a.nodeId }, { name: a.name });
    return hub.rpc(a.nodeId, 'account.remove', { accountId: a.id });
  }, true);
}
