// The plugins and the owner's accounts in them (ADR-017 §5): what each gives, every connection with how it is doing and
// the one button that mends it, and its rare settings behind «Settings»: how far the words in it may go, off, removed.
// A plugin this release does not have any more keeps its connections here, so their access can still be ended.
import { useEffect, useState } from 'react';
import type { PluginInstance, PluginState, WordsGrant } from '@fleet/protocol';
import { errorText, named, pluginsApi, ui } from '../data/index.ts';
import { cardPath, connectionPath, connectPath, Glyph, Icon, navigate, relTime, ToneIcon, troubleOf, useFleet, useLost, useTick } from '../kit/index.ts';
import { mend } from './act.ts';
import { ConnectionForm } from './Form.tsx';

const WORDS: Record<WordsGrant, string> = {
  kept: 'Only you, on this page',
  summary: 'You, and a one-time summary when you or Lysica ask for it',
  lysica: 'You, and Lysica may read them',
};

export function Connections({ connect, edit }: { connect: string | null; edit: string | null }) {
  const { plugins, loaded } = useFleet();
  useTick(30_000);
  const wanted = connect ? plugins.find((p) => p.id === connect && p.info?.multiple) : undefined;
  if (wanted) return <Connect key={wanted.id} plugin={wanted} />;
  const owner = edit ? plugins.find((p) => p.instances.some((i) => i.id === edit)) : undefined;
  const instance = owner?.instances.find((i) => i.id === edit);
  if (owner && instance) return <Settings key={instance.id} plugin={owner} instance={instance} />;
  return (
    <div className="plugins" data-testid="plugins">
      {loaded && !plugins.length && <div className="card empty"><b>No plugins on this hub</b><p className="muted">It runs an older release, or with its plugins switched off.</p></div>}
      {plugins.map((p) => (
        <section key={p.id} className="card plugin" data-testid={`plugin-${p.id}`}>
          <div className="plugin-head">
            <span className="plugin-icon"><Glyph icon={p.info?.icon} size={20} /></span>
            <div className="grow min0"><h2>{p.info?.title ?? p.id}</h2><p className="muted small">{p.info ? `${p.info.summary}.` : 'Not in this release. Its accounts are kept until you remove them.'}</p></div>
            {p.info?.multiple && <button className={`btn btn-small${p.instances.length ? '' : ' btn-primary'}`} onClick={() => navigate(connectPath(p.id))} data-testid={`connect-${p.id}`}><Icon name="plus" size={14} /> Connect</button>}
          </div>
          {p.instances.map((i) => <Row key={i.id} plugin={p} instance={i} />)}
          {!!p.info?.tools.length && (
            <details className="plugin-tools"><summary>{named('What Lysica can do with it')} <span className="count">{p.info.tools.length}</span></summary>
              <ul>{p.info.tools.map((t) => <li key={t.name}><code>{t.name}</code> {t.description}{t.words && <span className="chip">words</span>}</li>)}</ul>
            </details>
          )}
        </section>
      ))}
    </div>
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

function Row({ plugin, instance: i }: { plugin: PluginState; instance: PluginInstance }) {
  const t = troubleOf(plugin, i);
  const lost = useLost() !== null;
  return (
    <div className="plugin-row" data-testid={`connection-${i.title}`} data-health={i.health}>
      <ToneIcon tone={t?.tone ?? 'quiet'} label={t ? '' : 'reads'} />
      <div className="grow min0"><b className="name">{i.title}</b><p className="muted small">{t?.says ?? (i.at ? `Read ${relTime(i.at)}` : 'Not read yet')}</p></div>
      {t?.fix && t.fix !== 'settings' && <button className={`btn btn-small${t.tone === 'needs-you' ? ' btn-primary' : ''}`} disabled={lost} onClick={() => void mend(i.id, t.fix!)} data-testid="connection-mend">{t.label}</button>}
      <button className="btn btn-small" onClick={() => navigate(connectionPath(i.id))} aria-label={`Settings of ${i.title}`} data-testid="connection-settings">Settings</button>
    </div>
  );
}

function Settings({ plugin, instance: i }: { plugin: PluginState; instance: PluginInstance }) {
  const [busy, setBusy] = useState(false);
  const t = troubleOf(plugin, i);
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
          {plugin.info && i.enabled && t?.fix !== 'login' && <button className="btn btn-small" disabled={busy} onClick={() => void change(() => pluginsApi.again(i.id))} data-testid="connection-again"><Icon name="refresh" size={14} /> {t?.tone === 'needs-you' && t.fix === 'again' ? t.label : 'Read now'}</button>}
        </div>
        {plugin.info && <>
          <div className="field">
            <label className="field-label" htmlFor="words">Who may read the words in it</label>
            <select id="words" value={i.words} disabled={busy} onChange={(e) => void change(() => pluginsApi.change(i.id, { words: e.target.value as WordsGrant }))} data-testid="connection-words">
              {(Object.keys(WORDS) as WordsGrant[]).map((w) => <option key={w} value={w}>{named(WORDS[w])}</option>)}
            </select>
            <span className="field-hint">{named("Names, times and counts are always Lysica's to use. What other people wrote is not, until you say so here: a message can try to give her orders.")}</span>
          </div>
          <label className="switch-row"><input type="checkbox" className="switch" checked={i.enabled} disabled={busy} onChange={(e) => void change(() => pluginsApi.change(i.id, { enabled: e.target.checked }))} data-testid="connection-enabled" /><span><b>On</b><small className="muted">Off, it reads nothing and its cards go.</small></span></label>
        </>}
        {plugin.info?.multiple !== false && <button className="btn btn-small btn-danger" onClick={remove} data-testid="connection-remove"><Icon name="trash" size={14} /> Remove</button>}
      </section>
      {plugin.info && plugin.info.fields.length > 0 && <ConnectionForm plugin={plugin} instance={i} onDone={() => navigate('/plugins')} />}
    </div>
  );
}
