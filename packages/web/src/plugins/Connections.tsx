// The owner's accounts (E-5), by domain, whatever reaches each, with how it is doing and the one button that takes it
// further; then the plugins (ADR-017 §5), what each gives and the way to connect one. An account's rare settings are behind
// «Settings»: how far the words in it may go, off, removed. A plugin this release does not have any more keeps its
// connections here, so their access can still be ended.
import { useEffect, useState } from 'react';
import type { PluginInstance, PluginState, WordsGrant } from '@fleet/protocol';
import { errorText, named, pluginsApi, ui } from '../data/index.ts';
import { cardPath, connectionPath, connectPath, Glyph, Icon, navigate, relTime, ToneIcon, troubleOf, useFleet, useLost, useTick } from '../kit/index.ts';
import { AccountRow, PluginRow } from './AccountRow.tsx';
import { mend, notRead } from './act.ts';
import { BrowserForm, BrowserSettings } from './BrowserAccount.tsx';
import { ConnectionForm } from './Form.tsx';
import { byDomain } from './place.ts';
import { useAccounts, type Accounts } from './useAccounts.ts';

/** The form for an account in a browser, at the address where a plugin's is. No plugin's id has a `_`. */
const IN_BROWSER = '_browser';

const WORDS: Record<WordsGrant, string> = {
  kept: 'Only you, on this page',
  summary: 'You, and a one-time summary when you or Lysica ask for it',
  lysica: 'You, and Lysica may read them',
};

/** What a tool does; the rest of its description tells the model how to use it. */
export const firstSentence = (text: string): string => text.split(/(?<=[.!?])\s+(?=\p{Lu})/u)[0];

export function Connections({ connect, edit }: { connect: string | null; edit: string | null }) {
  const { plugins, loaded } = useFleet();
  const accounts = useAccounts();
  useTick(30_000);
  if (connect === IN_BROWSER) return <BrowserForm accounts={accounts} was={null} />;
  const wanted = connect ? plugins.find((p) => p.id === connect && p.info?.multiple) : undefined;
  if (wanted) return <Connect key={wanted.id} plugin={wanted} />;
  const owner = edit ? plugins.find((p) => p.instances.some((i) => i.id === edit)) : undefined;
  const instance = owner?.instances.find((i) => i.id === edit);
  if (owner && instance) return <Settings key={instance.id} plugin={owner} instance={instance} />;
  const account = edit ? accounts.list?.find((a) => a.id === edit) : undefined;
  if (account) return <BrowserSettings key={account.id} account={account} accounts={accounts} />;
  return (
    <div className="plugins" data-testid="plugins">
      <YourAccounts plugins={plugins} accounts={accounts} />
      {loaded && !plugins.length && <div className="card empty"><b>No plugins on this hub</b><p className="muted">It runs an older release, or with its plugins switched off.</p></div>}
      {plugins.map((p) => (
        <section key={p.id} className="card plugin" data-testid={`plugin-${p.id}`}>
          <div className="plugin-head">
            <span className="plugin-icon"><Glyph icon={p.info?.icon} size={20} /></span>
            <div className="grow min0"><h2>{p.info?.title ?? p.id}</h2><p className="muted small">{p.info ? `${p.info.summary}.` : 'Not in this release. Its accounts are kept until you remove them.'}</p></div>
            {p.info?.multiple && <button className={`btn btn-small${p.instances.length ? '' : ' btn-primary'}`} onClick={() => navigate(connectPath(p.id))} data-testid={`connect-${p.id}`}><Icon name="plus" size={14} /> Connect</button>}
          </div>
          {p.info?.multiple === false && p.instances.map((i) => <PluginRow key={i.id} plugin={p} instance={i} />)}
          {!!p.info?.tools.length && (
            <details className="plugin-tools"><summary>{named('What Lysica can do with it')} <span className="count">{p.info.tools.length}</span></summary>
              <ul>{p.info.tools.map((t) => <li key={t.name} title={t.description}><code>{t.name}</code> {firstSentence(t.description)}{t.words && <span className="chip">words</span>}</li>)}</ul>
            </details>
          )}
        </section>
      ))}
    </div>
  );
}

/** Every account the owner connected, whatever reaches it. What is always there (a plugin of Fleet's own) is in its section. */
function YourAccounts({ plugins, accounts }: { plugins: PluginState[]; accounts: Accounts }) {
  const { domains } = useFleet();
  const lost = useLost() !== null;
  const mine = [
    ...plugins.filter((p) => p.info?.multiple !== false).flatMap((p) => p.instances.map((i) => ({ key: i.id, title: i.title, domain: i.domain, row: <PluginRow key={i.id} plugin={p} instance={i} of /> }))),
    ...(accounts.list ?? []).map((a) => ({ key: a.id, title: a.title, domain: a.domain, row: <AccountRow key={a.id} account={a} accounts={accounts} /> })),
  ].sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  return (
    <section className="card plugin" data-testid="accounts-elsewhere">
      <div className="plugin-head">
        <span className="plugin-icon"><Icon name="plug" size={20} /></span>
        <div className="grow min0"><h2>Your accounts</h2><p className="muted small">{named('What Lysica can look in for you. Connect one with a plugin below, or add one that you use in a browser.')}</p></div>
        <button className="btn btn-small" disabled={lost} onClick={() => navigate(connectPath(IN_BROWSER))} data-testid="connect-browser"><Icon name="plus" size={14} /> In a browser</button>
      </div>
      {byDomain(mine, domains).map((g) => (
        <div key={g.id} className="plugin-domain" data-testid={`accounts-of-${g.id || 'none'}`}>
          {g.name !== null && <h3>{g.name}</h3>}
          {g.items.map((i) => i.row)}
        </div>
      ))}
      {accounts.error && <div className="error" data-testid="accounts-error">Could not read the accounts in a browser: {accounts.error}</div>}
    </section>
  );
}

/** The form, and then the new account's own card: what it needs first (a code for the phone), or what it read, is there. */
function Connect({ plugin }: { plugin: PluginState }) {
  const [made, setMade] = useState<string | null>(null);
  const instance = plugin.instances.find((i) => i.id === made);
  const card = plugin.cards.find((c) => (made ? c.instance === made : false)) ?? (instance && instance.health !== 'starting' ? plugin.cards.find((c) => !c.instance) : undefined);
  const health = instance?.health;
  useEffect(() => {
    if (!made) return;
    if (card) { navigate(cardPath(plugin.id, card.instance, card.id), connectPath(plugin.id)); return; }
    // It has no card yet: its page says how it is doing, and after a while so does that of one that only goes on reading.
    const t = setTimeout(() => navigate(connectionPath(made), connectPath(plugin.id)), health && health !== 'starting' ? 0 : 4000);
    return () => clearTimeout(t);
  }, [made, card?.id, card?.instance, health]);
  if (made) return <div className="card empty" data-testid="connecting"><b>{instance?.title ?? plugin.info?.title}</b><p className="muted">It reads for the first time now.</p></div>;
  return <ConnectionForm plugin={plugin} instance={null} onDone={(id) => { if (id) setMade(id); else navigate('/plugins'); }} />;
}

function Settings({ plugin, instance: i }: { plugin: PluginState; instance: PluginInstance }) {
  const [busy, setBusy] = useState(false);
  const t = troubleOf(plugin, i), asks = t?.tone === 'needs-you' && t.fix === 'again';
  const change = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); } finally { setBusy(false); }
  };
  const remove = () => ui.open({
    kind: 'confirm', danger: true, title: `Remove ${i.title}?`, confirmLabel: 'Remove',
    body: 'Fleet gives back its access where the provider allows that, and forgets what it read and its secrets. Nothing at the provider is deleted.',
    onConfirm: async () => { await pluginsApi.remove(i.id); ui.toast('ok', `${i.title} removed`); navigate('/plugins'); },
  });
  return (
    <div className="plugins">
      <section className="card plugin" data-testid="connection-panel" data-health={i.health}>
        <div className="plugin-row">
          <ToneIcon tone={t?.tone ?? 'quiet'} label={t ? '' : 'reads'} />
          <div className="grow min0"><b>{i.title}</b><p className="muted small">{t?.says ?? (i.at ? `Read ${relTime(i.at)}` : 'Not read yet')}{i.nextAt && !t ? `, again ${relTime(i.nextAt)}` : ''}</p></div>
          {t?.fix === 'login' && <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void change(() => mend(i.id, 'login'))}>{t.label}</button>}
          {plugin.info && i.enabled && t?.fix !== 'login' && <button className="btn btn-small" disabled={busy} onClick={() => void change(() => mend(i.id, 'again', asks ? undefined : notRead))} data-testid="connection-again"><Icon name="refresh" size={14} /> {asks ? t.label : 'Read now'}</button>}
        </div>
        {plugin.info && <>
          <div className="field">
            <label className="field-label" htmlFor="words">Who may read the words in it</label>
            {/* Done with as it is chosen, like what Lysica may do in a session (SessionView): a letter that came before the page is drawn would choose again. */}
            <select id="words" value={i.words} disabled={busy} onChange={(e) => { const words = e.target.value as WordsGrant; e.currentTarget.blur(); void change(() => pluginsApi.change(i.id, { words })); }} data-testid="connection-words">
              {(Object.keys(WORDS) as WordsGrant[]).map((w) => <option key={w} value={w}>{named(WORDS[w])}</option>)}
            </select>
            <span className="field-hint">{named("Names, times and counts are always Lysica's to use. What other people wrote is not, until you say so here: a message can try to give her orders.")}</span>
          </div>
          <label className="switch-row"><input type="checkbox" className="switch" checked={i.enabled} disabled={busy} onChange={(e) => void change(() => pluginsApi.change(i.id, { enabled: e.target.checked }))} data-testid="connection-enabled" /><span><b>On</b><small className="muted">Off, it reads nothing and its cards go.</small></span></label>
        </>}
        {plugin.info?.multiple !== false && <button className="btn btn-small btn-danger" onClick={remove} data-testid="connection-remove"><Icon name="trash" size={14} /> Remove</button>}
      </section>
      {plugin.info && (plugin.info.multiple || plugin.info.fields.length > 0) && <ConnectionForm plugin={plugin} instance={i} onDone={() => navigate('/plugins')} />}
    </div>
  );
}
