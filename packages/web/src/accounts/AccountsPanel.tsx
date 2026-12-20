// The owner's Claude accounts on the fleet page: who is ready, how much of the week and of the five hours each has
// used, and when it comes back. A row shows one action only when the account needs it (Log in); the rare ones (check
// usage, re-check the login, remove) sit behind one menu, so nothing destructive is a stray click away. Beside the live
// map (`onMap`), whose account nodes carry the usage, a row leaves it out: nothing is said twice (UX rule 14).
import { useRef, useState } from 'react';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { del, errorText, post, ui } from '../data/index.ts';
import { Icon, Meter, navigate, relTime, shortPath } from '../kit/index.ts';

const LABEL: Record<AccountInfo['status'], string> = { unknown: 'checking', 'needs-login': 'needs login', ready: 'ready', depleted: 'depleted' };

export function AccountsPanel({ nodes, accounts, sessions, onMap }: { nodes: NodeInfo[]; accounts: AccountInfo[]; sessions: SessionInfo[]; onMap: boolean }) {
  const nodeName = new Map(nodes.map((n) => [n.id, n.name]));
  return (
    <section className="card panel" data-testid="accounts-panel">
      <div className="section-head">
        <h2><Icon name="user" /> Accounts <span className="count">{accounts.length}</span></h2>
        <button className="btn btn-small" disabled={nodes.length === 0} onClick={() => ui.open({ kind: 'add-account' })} data-testid="add-account"><Icon name="plus" size={14} /> Add</button>
      </div>
      {accounts.length === 0 && <p className="muted small">No accounts yet. Add the one you already use, or log in another subscription.</p>}
      {accounts.map((a) => (
        <AccountRow key={a.id} a={a} onMap={onMap} node={nodes.length > 1 ? nodeName.get(a.nodeId) : undefined} blocked={nodes.find((n) => n.id === a.nodeId)?.claudeBlocked ?? null}
          running={sessions.filter((s) => s.accountId === a.id && s.state !== 'exited' && (s.role === 'worker' || s.role === 'supervisor')).length} />
      ))}
    </section>
  );
}

/** `blocked`: why its computer may start no Claude Code now, so neither a login nor a usage check (O-3). */
function AccountRow({ a, node, running, blocked, onMap }: { a: AccountInfo; node?: string; running: number; blocked: string | null; onMap: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const base = `/api/accounts/${encodeURIComponent(a.id)}`;
  /** Close the menu and give the focus back to its button, so a keyboard user is never left on nothing. */
  const closeMenu = (refocus = true) => {
    const m = menu.current;
    if (!m?.open) return;
    m.open = false;
    if (refocus) m.querySelector('summary')?.focus();
  };
  const run = async (key: string, fn: () => Promise<unknown>) => {
    closeMenu();
    setBusy(key);
    try { await fn(); } catch (e) { ui.toast('err', `${a.name}: that did not work`, errorText(e)); } finally { setBusy(null); }
  };
  const login = () => run('login', async () => {
    const s = await post<SessionInfo>(`${base}/login`);
    navigate(`/session/${encodeURIComponent(s.id)}`);
  });
  const remove = () => {
    closeMenu(false); // the confirm dialog takes the focus
    ui.open({
      kind: 'confirm', danger: true, title: `Remove ${a.name}?`, confirmLabel: 'Remove account',
      body: a.adopted
        ? `Fleet will stop using this account. Its Claude Code login in ${shortPath(a.configDir)} is left exactly as it is.`
        : 'Fleet will forget this account and delete the separate login it created for it. Your subscription is not affected; you can add it again and log in.',
      onConfirm: async () => { await del(base); ui.toast('ok', `${a.name} removed`); },
    });
  };
  const needsLogin = a.status === 'needs-login' || a.status === 'unknown';
  const foot = [
    a.status === 'depleted' && a.depletedUntil ? (onMap ? null : `back ${relTime(a.depletedUntil)}`) : a.usage?.weekResetsText ? `resets ${a.usage.weekResetsText}` : null,
    running > 0 && !onMap ? `${running} session${running === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <div className={`account acc-${a.status}`} data-testid={`account-row-${a.name}`}>
      <div className="row gap">
        <div className="grow min0">
          <div className="row between gap">
            <b className="ellipsis">{a.name}</b>
            <span className="row gap">
              <span className={`badge acc-badge-${a.status}`} data-testid="account-status" data-status={a.status}><i className="dot" />{busy === 'probe' || busy === 'refresh' ? 'checking…' : LABEL[a.status]}</span>
              <details className="menu" ref={menu}
                onKeyDown={(e) => { if (e.key === 'Escape' && menu.current?.open) { e.preventDefault(); e.stopPropagation(); closeMenu(); } }}
                onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) closeMenu(false); }}>
                <summary className="icon-btn" aria-label={`More for ${a.name}`} title="More" data-testid={`account-menu-${a.name}`}><Icon name="more" /></summary>
                <div className="menu-items">
                  {!needsLogin && (
                    <button disabled={!!busy || !!blocked} onClick={() => void run('probe', () => post(`${base}/probe`))} data-testid={`account-probe-${a.name}`}
                      title={blocked ?? 'Reads Claude Code’s /usage screen. Costs no tokens.'}>
                      <Icon name="gauge" size={14} /> Check usage
                    </button>
                  )}
                  <button disabled={!!busy} onClick={() => void run('refresh', () => post(`${base}/refresh`))} data-testid={`account-refresh-${a.name}`}
                    title="Ask Claude Code whether this account is still logged in">
                    <Icon name="refresh" size={14} /> Re-check login
                  </button>
                  <button className="danger" disabled={!!busy} onClick={remove} data-testid={`account-remove-${a.name}`}><Icon name="trash" size={14} /> Remove</button>
                </div>
              </details>
            </span>
          </div>
          <div className="muted small ellipsis">{[a.email, a.plan, node].filter(Boolean).join(' · ') || (needsLogin ? 'Not logged in yet' : '')}</div>
        </div>
      </div>
      {!needsLogin && !onMap && (
        <div className="meters">
          <Meter label="Week" pct={a.usage?.weekPct} testId="account-week" />
          <Meter label="5 hours" pct={a.usage?.sessionPct} testId="account-session" />
        </div>
      )}
      {foot && <div className="muted small" title={a.usage ? `Usage checked ${relTime(a.usage.observedAt)}` : undefined}>{foot}</div>}
      {needsLogin && (
        <button className="btn btn-primary btn-small" disabled={!!busy || !!blocked} title={blocked ?? undefined} onClick={() => void login()} data-testid={`account-login-${a.name}`}><Icon name="login" size={14} /> Log in</button>
      )}
    </div>
  );
}
