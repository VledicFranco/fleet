// The form that connects an account of a plugin, or changes one, drawn from the fields the plugin declares (protocol's
// ConfigField). A secret goes to the vault: the page can say one is set, never show it, and an empty box leaves it alone.
// A plugin that logs in on its provider's page says the address to register there, and goes there once it is saved.
import { useMemo, useState } from 'react';
import type { ConfigField, PluginInstance, PluginState } from '@fleet/protocol';
import { CONNECTION_TITLE_MAX } from '@fleet/protocol/browser';
import { errorText, pluginsApi, ui } from '../data/index.ts';
import { Glyph, Host, Icon, useFleet } from '../kit/index.ts';
import { openLink } from './act.ts';
import { PlaceFields } from './PlaceFields.tsx';
import { startValues, missing, shownFields, valuesToSend, type Values } from './form.ts';

/** Where a provider sends the owner back to: this page's own address. A login comes back only to https, or to this computer. */
const redirect = () => `${location.origin}/oauth`;
const comesBack = () => location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

export function ConnectionForm({ plugin, instance, onDone }: { plugin: PluginState; instance: PluginInstance | null; onDone: (id: string | null) => void }) {
  const info = plugin.info!, { domains } = useFleet();
  const [title, setTitle] = useState(instance?.title ?? '');
  const [domain, setDomain] = useState(instance?.domain ?? '');
  const [purpose, setPurpose] = useState(instance?.purpose ?? '');
  const [values, setValues] = useState<Values>(() => startValues(info.fields, instance));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = useMemo(() => shownFields(info.fields, values), [info.fields, values]);
  const lacks = missing(info.fields, values, instance);
  const set = (name: string, v: Values[string]) => setValues((now) => ({ ...now, [name]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || lacks) return;
    setBusy(true);
    setError(null);
    try {
      const send = valuesToSend(info.fields, values, instance);
      // Without domains there is no field for one: what the account has stays. A plugin that is always there is nobody's account.
      const place = info.multiple ? { purpose: purpose.trim(), ...(domains?.length ? { domain } : {}) } : {};
      const id = instance?.id ?? (await pluginsApi.connect(plugin.id, title.trim() || info.title, send, place)).id;
      if (instance) await pluginsApi.change(id, { title: title.trim() || instance.title, values: send, ...place });
      const login = info.oauth && comesBack() && (!instance || instance.health === 'auth' || instance.health === 'setup') ? await pluginsApi.login(id) : null;
      if (login?.url) { location.assign(login.url); return; }
      if (instance) ui.toast('ok', `${title.trim() || instance.title} changed`);
      onDone(id);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <form className="card form plugin-form" data-writes onSubmit={(e) => void submit(e)} data-testid="plugin-form">
      <h2><Glyph icon={info.icon} size={18} /> {instance ? instance.title : `Connect ${info.title}`}</h2>
      {!instance && <p className="muted small">{info.summary}.</p>}
      <div className="field">
        <label className="field-label" htmlFor="pf-title">Name <span className="optional">how you call this account</span></label>
        <input id="pf-title" value={title} maxLength={CONNECTION_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder="Personal, work, family…" data-testid="pf-title" />
      </div>
      {info.multiple && <PlaceFields domain={domain} setDomain={setDomain} purpose={purpose} setPurpose={setPurpose} optional placeholder={info.summary} />}
      {fields.map((f) => <Field key={f.name} f={f} value={values[f.name]} kept={!!instance?.secrets.includes(f.name)} set={(v) => set(f.name, v)} />)}
      {info.oauth && fields.some((f) => f.name === 'clientId') && <RedirectAddress />}
      {error && <div className="error" data-testid="pf-error">{error}</div>}
      <footer className="modal-foot">
        <span className="foot-summary">{lacks ? `Still needs: ${lacks}` : ''}</span>
        <button className="btn" type="button" onClick={() => onDone(null)}>Cancel</button>
        <button className="btn btn-primary" type="submit" disabled={busy || !!lacks} data-testid="pf-submit">{busy ? 'One moment…' : instance ? 'Save' : 'Connect'}</button>
      </footer>
    </form>
  );
}

function RedirectAddress() {
  const copy = () => void navigator.clipboard?.writeText(redirect()).then(() => ui.toast('ok', 'Address copied'), () => undefined);
  return (
    <div className="field" data-testid="pf-redirect">
      <span className="field-label">Redirect address to register at the provider</span>
      <div className="row gap"><code className="pf-address">{redirect()}</code><button type="button" className="icon-btn" onClick={copy} aria-label="Copy the address" title="Copy"><Icon name="copy" /></button></div>
      {!comesBack() && <span className="hint hint-warn">A login comes back only to an https address, or to this computer. Open Fleet there to log in.</span>}
    </div>
  );
}

function Field({ f, value, kept, set }: { f: ConfigField; value: Values[string]; kept: boolean; set: (v: Values[string]) => void }) {
  const id = `pf-${f.name}`, test = { 'data-testid': id };
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const notes = (f.help || f.link) && (
    <span className="field-hint">{f.help?.replace(/ (?=\d\. )/g, '\n')}{f.link && <> <button type="button" className="link-btn pf-link" onClick={() => openLink(f.link!.href)} title={f.link.href}><Icon name="open" size={12} /> {f.link.label}<Host href={f.link.href} /></button></>}</span>
  );
  if (f.kind === 'toggle' || f.kind === 'accept') {
    return <div className="field"><label className="switch-row" htmlFor={id}><input id={id} type="checkbox" className={f.kind === 'toggle' ? 'switch' : undefined} checked={value === true} onChange={(e) => set(e.target.checked)} {...test} /><span><b>{f.label}</b></span></label>{notes}</div>;
  }
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{f.label}{!f.required && <span className="optional">optional</span>}</label>
      {f.kind === 'choice'
        ? <select id={id} value={text} onChange={(e) => set(e.target.value)} {...test}>{!f.required && <option value="">—</option>}{(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        : <input id={id} type="text" inputMode={f.kind === 'number' ? 'numeric' : undefined} className={f.kind === 'secret' ? 'masked' : undefined} value={text} autoComplete="off" spellCheck={false} autoCapitalize="off"
            placeholder={f.kind === 'secret' && kept ? 'Saved in the vault; empty keeps it' : f.placeholder} onChange={(e) => set(e.target.value)} {...test} />}
      {notes}
    </div>
  );
}

