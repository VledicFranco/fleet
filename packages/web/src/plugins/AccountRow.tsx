// One of the owner's accounts in a list (E-5): its name, how it stands and the one button that takes it further. An account
// of a plugin says how its reading goes; one in a browser, whether it was logged in to and who may use it.
import type { ConnectionInfo, PluginInstance, PluginState } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { accountsIn, connectionPath, inBrowser, navigate, openToHer, relTime, ToneIcon, troubleOf, useLost } from '../kit/index.ts';
import { mend } from './act.ts';
import { standing } from './place.ts';
import type { Accounts } from './useAccounts.ts';

const Settings = ({ id, title }: { id: string; title: string }) => <button className="btn btn-small" onClick={() => navigate(connectionPath(id))} aria-label={`Settings of ${title}`} data-testid="connection-settings">Settings</button>;

/** `of`: whose account it is is said too, where the list is not of one plugin. */
export function PluginRow({ plugin, instance: i, of = false }: { plugin: PluginState; instance: PluginInstance; of?: boolean }) {
  const t = troubleOf(plugin, i);
  const lost = useLost() !== null;
  return (
    <div className="plugin-row" data-testid={`connection-${i.title}`} data-health={i.health}>
      <ToneIcon tone={t?.tone ?? 'quiet'} label={t ? '' : 'reads'} />
      <div className="grow min0"><b className="name">{i.title}</b><p className="muted small">{of && `${plugin.info?.title ?? plugin.id}. `}{t?.says ?? (i.at ? `Read ${relTime(i.at)}` : 'Not read yet')}</p></div>
      <span className="plugin-acts">
        {t?.fix && t.fix !== 'settings' && <button className={`btn btn-small${t.tone === 'needs-you' ? ' btn-primary' : ''}`} disabled={lost} onClick={() => void mend(i.id, t.fix!)} data-testid="connection-mend">{t.label}</button>}
        <Settings id={i.id} title={i.title} />
      </span>
    </div>
  );
}

/** `settings` false: on its own page, where the browser's switch is too. */
export function AccountRow({ account: a, accounts, settings = true }: { account: ConnectionInfo; accounts: Accounts; settings?: boolean }) {
  const s = standing(a), lost = useLost() !== null;
  return (
    <div className="plugin-row" data-testid={`connection-${a.title}`} data-state={inBrowser(a) ? a.reach.state : 'unknown'}>
      <ToneIcon tone={s.tone} label="" />
      <div className="grow min0"><b className="name">{a.title}</b><p className="muted small">{s.says}</p></div>
      <span className="plugin-acts">
        {inBrowser(a) && s.fix === 'session' && <button className="btn btn-small btn-primary" disabled={lost} onClick={() => ui.open({ kind: 'new-session', nodeId: a.reach.nodeId, profile: a.reach.profile })} data-testid="connection-session">New session</button>}
        {inBrowser(a) && s.fix === 'open' && settings && <button className="btn btn-small" disabled={lost} onClick={() => openToHer(a.reach, accountsIn(accounts.list ?? [], a.reach.nodeId, a.reach.profile).map((x) => x.title), accounts.reload)} data-testid="connection-open">Open it</button>}
        {settings && <Settings id={a.id} title={a.title} />}
      </span>
    </div>
  );
}
