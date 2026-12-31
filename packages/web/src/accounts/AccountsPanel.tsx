// The owner's Claude accounts, in their panel: who is ready, how much of the week and of the five hours each has
// used, and when it comes back. A row shows one action only when the account needs it (Log in); the rare ones (check
// usage, re-check the login, remove) sit behind one menu, so nothing destructive is a stray click away.
import { useRef, useState } from 'react';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { del, errorText, post, ui } from '../data/index.ts';
import { accountRefused, accountTone, Icon, Meter, navigate, outOfUsage, payAt, PLAN_ENDED, shortPath, ToneBadge, usageNow, usageOld, usageRead, useTick } from '../kit/index.ts';

const LABEL: Record<AccountInfo['status'], string> = { unknown: 'checking', 'needs-login': 'needs login', ready: 'ready', depleted: 'out of usage' };

export function AccountsPanel({ nodes, accounts, sessions }: { nodes: NodeInfo[]; accounts: AccountInfo[]; sessions: SessionInfo[] }) {
  const on = new Map(nodes.map((n) => [n.id, n]));
  useTick(30_000);
  return (
    <section data-testid="accounts-panel">
      {accounts.length === 0 && <p className="muted small">No accounts yet. Add the one you already use, or log in another subscription.</p>}
      {accounts.map((a) => (
        <AccountRow key={a.id} a={a} online={on.get(a.nodeId)?.online ?? false} node={nodes.length > 1 ? on.get(a.nodeId)?.name : undefined}
          running={sessions.filter((s) => s.accountId === a.id && s.state !== 'exited' && (s.role === 'worker' || s.role === 'supervisor')).length} />
      ))}
      <button className="btn add-row" disabled={nodes.length === 0} onClick={() => ui.open({ kind: 'add-account' })} data-testid="add-account"><Icon name="plus" size={15} /> Add an account</button>
    </section>
  );
}

function AccountRow({ a, online, node, running }: { a: AccountInfo; online: boolean; node?: string; running: number }) {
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
  /** Only the owner can mend that, on Claude's own page: said with its address, in the place of figures from before it. */
  const refused = accountRefused(a);
  const used = usageNow(a, Date.now()), old = usageOld(a, Date.now());
  const foot = [
    // The badge says that it is out of usage: here, until when, or in Claude Code's words where Fleet only guesses the hour.
    refused ? `pay or renew at ${payAt(a)}, then «Check usage» here` : a.status === 'depleted' ? outOfUsage(a).replace(/^out of usage(?: · )?/, '').trim() : used.week !== null && a.usage?.weekResetsText ? `resets ${a.usage.weekResetsText}` : null,
    !needsLogin && !refused && usageRead(a),
    running > 0 ? `${running} session${running === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <div className={`account acc-${a.status}`} data-testid={`account-row-${a.name}`}>
      <div className="row gap">
        <div className="grow min0">
          <div className="row between gap">
            <b className="name">{a.name}</b>
            <span className="row gap">
              <ToneBadge tone={busy === 'probe' || busy === 'refresh' ? 'working' : accountTone(a, online)} data-testid="account-status" data-status={a.status}>{busy === 'probe' || busy === 'refresh' ? 'checking…' : refused ? PLAN_ENDED : LABEL[a.status]}</ToneBadge>
              <details className="menu" ref={menu}
                onKeyDown={(e) => { if (e.key === 'Escape' && menu.current?.open) { e.preventDefault(); e.stopPropagation(); closeMenu(); } }}
                onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) closeMenu(false); }}>
                <summary className="icon-btn" aria-label={`More for ${a.name}`} title="More" data-testid={`account-menu-${a.name}`}><Icon name="more" /></summary>
                {/* A press leaves the focus on the menu's button: Safari gives it to no button in here but to what is around, and the menu would close under the press. */}
                <div className="menu-items" onMouseDown={(e) => e.preventDefault()}>
                  {!needsLogin && (
                    <button disabled={!!busy} onClick={() => void run('probe', () => post(`${base}/probe`))} data-testid={`account-probe-${a.name}`}
                      title="Reads Claude Code’s /usage screen. Costs no tokens.">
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
          <div className="muted small name">{[a.email, a.plan, node].filter(Boolean).join(' · ') || (needsLogin ? 'Not logged in yet' : '')}</div>
        </div>
      </div>
      {!needsLogin && !refused && (
        <div className="meters">
          <Meter label="Week" pct={used.week} old={old} testId="account-week" />
          <Meter label="5 hours" pct={used.fiveHours} old={old} testId="account-session" />
        </div>
      )}
      {foot && <div className="muted small" data-testid="account-foot">{foot}</div>}
      {needsLogin && (
        <button className="btn btn-primary btn-small" disabled={!!busy} onClick={() => void login()} data-testid={`account-login-${a.name}`}><Icon name="login" size={14} /> Log in</button>
      )}
    </div>
  );
}
