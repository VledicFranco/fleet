// The Vault page (ADR-010): the owner's secrets as names and notes (never values), where their key lives, adding,
// replacing, revealing (on a deliberate click) and deleting one, and the browser profiles sessions keep their logins in,
// each with a switch for whether Lysica may use it (off until the owner opens it, with one click, or a yes to a question that
// names their accounts in it; closed, the session still holding it is named so the owner can stop it). A secret whose record was changed in the vault file shows as such.
import { useEffect, useMemo, useState } from 'react';
import { connectionsApi, errorText, named, ui, useUi, vault, type BrowserProfile, type VaultList } from '../data/index.ts';
import { accountsIn, Icon, keySourceText, openToHer, PageLink, ownSecrets, profileSwitchText, relTime, useFleet, useTick } from '../kit/index.ts';
import { RevealDialog, SecretDialog } from './Dialogs.tsx';

export function VaultView() {
  const fleet = useFleet();
  const { dialog } = useUi();
  const [list, setList] = useState<VaultList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<BrowserProfile[] | null>(null);
  const [profilesError, setProfilesError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const reload = () => setReloads((n) => n + 1);
  useTick();
  // Its dialogs live on this page: leaving it (Back) closes them, so no invisible dialog keeps the shortcuts off.
  useEffect(() => () => { const d = ui.get().dialog; if (d?.kind === 'vault-secret' || d?.kind === 'vault-reveal') ui.close(); }, []);
  // Refetch when a vault change reaches the live store (another tab, or Lysica), and when a session starts or ends
  // (a profile's "in use").
  // The newest vault event's id: a count could stay put while old events fall off the store's end.
  const vaultMark = useMemo(() => fleet.events.reduce((m, e) => (e.kind.startsWith('audit.vault.') ? Math.max(m, e.id) : m), 0), [fleet.events]);
  const liveMark = useMemo(() => fleet.sessions.filter((s) => s.browser && s.state !== 'exited').map((s) => s.id).join(','), [fleet.sessions]);

  useEffect(() => {
    let cancelled = false;
    vault.list()
      .then((r) => { if (!cancelled) { setList(r); setError(null); } })
      .catch((e) => { if (!cancelled) setError(errorText(e)); });
    return () => { cancelled = true; };
  }, [reloads, vaultMark]);
  useEffect(() => {
    let cancelled = false;
    vault.profiles().then((p) => { if (!cancelled) { setProfiles(p); setProfilesError(null); } }, (e) => { if (!cancelled) setProfilesError(errorText(e)); });
    return () => { cancelled = true; };
  }, [liveMark, vaultMark, reloads]);

  const secrets = ownSecrets(list?.secrets ?? []), ofPlugins = (list?.secrets.length ?? 0) - secrets.length;
  const remove = (name: string) => ui.open({
    kind: 'confirm', title: `Delete ${name}?`, danger: true, confirmLabel: 'Delete it',
    body: `The value is erased from the vault. Sessions that were given ${name} can no longer read it.`,
    onConfirm: async () => { await vault.remove(name); ui.toast('ok', `Deleted ${name}`); reload(); },
  });

  return (
    <div className="vault-page">
      <section className="card" data-testid="vault">
        <div className="section-head">
          <p className="muted small">Passwords and API keys your sessions may use. Claude logins never go here: Fleet refuses them.</p>
          {secrets.length > 0 && <button className="btn btn-primary" onClick={() => ui.open({ kind: 'vault-secret' })} data-testid="vault-add"><Icon name="plus" /> Add a secret</button>}
        </div>
        {list && <p className="fineprint" data-testid="vault-key" data-key={list.key}><Icon name="shield" size={13} /><span>{keySourceText(list.key)} {named('Values never leave the hub except one at a time: to you when you reveal one, to Lysica, or to a session you gave them to.')}</span></p>}
        {error && <div className="error" data-testid="vault-error">{error}</div>}
        {!list && !error && <div className="muted">Loading…</div>}
        {list && secrets.length === 0 && (
          <div className="empty" data-testid="vault-empty">
            <span><Icon name="key" size={28} /></span>
            <b>No secrets yet</b>
            <p className="muted">Keep an API key or a password here instead of pasting it into a prompt. You choose which sessions get it.</p>
            <button className="btn btn-primary btn-glow" onClick={() => ui.open({ kind: 'vault-secret' })} data-testid="vault-add-first"><Icon name="plus" /> Add your first secret</button>
          </div>
        )}
        {secrets.length > 0 && (
          <table className="table">
            <thead><tr><th>Name</th><th>Note</th><th>Agents</th><th>Updated</th><th /></tr></thead>
            <tbody>
              {secrets.map((s) => (
                <tr key={s.name} data-testid={`vault-row-${s.name}`} data-agents={String(s.agents)} data-tampered={s.tampered ? 'true' : undefined}>
                  <td><code data-testid="vault-name">{s.name}</code></td>
                  <td className="muted" data-testid="vault-note">{s.note || '—'}</td>
                  <td>
                    {s.tampered
                      ? <span className="chip chip-warn" data-testid="vault-tampered" title="Its record in the vault file was changed outside Fleet, so no one can read it. Replace it to seal it again.">Changed outside Fleet</span>
                      : (
                        <span className={`chip ${s.agents ? 'chip-on' : ''}`} data-testid="vault-agents" title={named(s.agents ? 'Lysica can read it, and you or she can give it to a session.' : 'Only you can read it, or give it to a session.')}>
                          {s.agents ? 'Agents may use' : 'Only you'}
                        </span>
                      )}
                  </td>
                  <td className="muted small nowrap" title={new Date(s.updatedAt).toLocaleString()}>{relTime(s.updatedAt)}</td>
                  <td><div className="vault-actions">
                    <button className="btn btn-small" onClick={() => ui.open({ kind: 'vault-reveal', name: s.name })} data-testid="vault-reveal"><Icon name="eye" size={13} /> Reveal</button>
                    <button className="btn btn-small" onClick={() => ui.open({ kind: 'vault-secret', name: s.name, note: s.note, agents: s.agents })} data-testid="vault-replace"><Icon name="refresh" size={13} /> Replace</button>
                    <button className="btn btn-small btn-danger" onClick={() => remove(s.name)} data-testid="vault-delete" aria-label={`Delete ${s.name}`}><Icon name="trash" size={13} /></button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {ofPlugins > 0 && <p className="fineprint" data-testid="vault-of-plugins"><Icon name="plug" size={13} /><span>It also keeps what your plugins' accounts need ({ofPlugins}), sealed and only for them: <PageLink to="/plugins">change those in Plugins</PageLink></span></p>}
      </section>

      <Profiles profiles={profiles} error={profilesError} onChanged={reload} />

      {dialog?.kind === 'vault-secret' && <SecretDialog name={dialog.name} note={dialog.note} agents={dialog.agents} taken={(list?.secrets ?? []).map((s) => s.name)} onSaved={reload} />}
      {dialog?.kind === 'vault-reveal' && <RevealDialog name={dialog.name} />}
    </div>
  );
}

/** The browser profiles sessions have used, per computer, with the session holding one now and whether Lysica may use it. */
function Profiles({ profiles, error, onChanged }: { profiles: BrowserProfile[] | null; error: string | null; onChanged: () => void }) {
  const fleet = useFleet();
  const nodeName = (id: string) => fleet.nodes.find((n) => n.id === id)?.name ?? id;
  const session = (id: string) => fleet.sessions.find((s) => s.id === id);
  const [busy, setBusy] = useState<string | null>(null);
  // One click, and explicit: the switch says what it allows (UX rule 9). Lysica can then start a session signed in there. Where
  // the owner's accounts are in it (E-5), a question names them first, as on their own page: they are read now, not remembered.
  const setAgents = async (p: BrowserProfile, agents: boolean) => {
    setBusy(`${p.nodeId}:${p.name}`);
    try {
      const inIt = agents ? accountsIn((await connectionsApi.list()).connections ?? [], p.nodeId, p.name) : [];
      if (inIt.length) { openToHer({ nodeId: p.nodeId, node: nodeName(p.nodeId), profile: p.name }, inIt.map((a) => a.title), onChanged); return; }
      await vault.profileAgents(p.nodeId, p.name, agents);
      const t = profileSwitchText(p, agents, (id) => session(id)?.name ?? id.slice(0, 8));
      ui.toast('ok', t.title, t.body);
      onChanged();
    } catch (e) { ui.toast('err', `Could not change ${p.name}`, errorText(e)); } finally { setBusy(null); }
  };
  const rows = [...(profiles ?? [])].sort((a, b) => nodeName(a.nodeId).localeCompare(nodeName(b.nodeId)) || a.name.localeCompare(b.name));
  return (
    <section className="card" data-testid="vault-profiles">
      <div className="section-head">
        <div>
          <h2><Icon name="globe" /> Browser profiles</h2>
          <p className="muted small">A session can have its own browser. A profile keeps its logins (WhatsApp Web, a Gmail account) for the next session that uses it.</p>
        </div>
      </div>
      <ol className="vault-steps">
        <li>Start a session and pick <b>Browser → Profile</b> with a name, for example <code>whatsapp</code>.</li>
        <li>Ask it to open the site. The browser opens on that computer's screen.</li>
        <li>Sign in there yourself (or scan the QR code) once. Later sessions with that profile are already signed in.</li>
      </ol>
      <p className="fineprint"><Icon name="alert" size={13} /><span>{named('A profile holds live logins: treat it like a password. One session at a time can use a profile. Lysica can start a session with a profile only after you switch it on, here or in the settings of an account in Plugins; switched off, she can no longer start, restart or move a session with it, and a session open now keeps it until you stop it.')}</span></p>
      {error && <div className="error" data-testid="vault-profiles-error">Could not read the profiles: {error}</div>}
      {profiles && !error && rows.length === 0 && (
        <div className="empty" data-testid="vault-profiles-empty">
          <p className="muted">No profiles yet. One is made the first time a session uses it.</p>
          <button className="btn" onClick={() => ui.open({ kind: 'new-session' })} data-testid="vault-profiles-new"><Icon name="plus" /> New session with a browser</button>
        </div>
      )}
      {rows.length > 0 && (
        <table className="table">
          <thead><tr><th>Profile</th><th>Computer</th><th>In use by</th><th>{named('Lysica')}</th></tr></thead>
          <tbody>
            {rows.map((p) => {
              const s = p.inUse ? session(p.inUse) : undefined;
              return (
                <tr key={`${p.nodeId}:${p.name}`} data-testid={`vault-profile-${p.name}`} data-in-use={p.inUse ?? ''} data-agents={String(p.agents)}>
                  <td><code>{p.name}</code></td>
                  <td>{nodeName(p.nodeId)}</td>
                  <td>{p.inUse
                    ? <PageLink to={`/session/${encodeURIComponent(p.inUse)}`} data-testid="vault-profile-session">{s?.name ?? p.inUse.slice(0, 8)}</PageLink>
                    : <span className="muted">not in use</span>}
                    {p.inUse && !p.agents && <div className="muted small" data-testid="vault-profile-still-open">{named('Closed to Lysica: this session keeps it open until it is stopped.')}</div>}</td>
                  <td>
                    <label className="switch-row switch-inline" title={named(p.agents ? 'Lysica may start a session signed in with this profile. Click to keep it yours alone.' : 'Only you can start a session with this profile. Click to let Lysica use it.')}>
                      <input type="checkbox" className="switch" checked={p.agents} disabled={busy === `${p.nodeId}:${p.name}`} onChange={(e) => void setAgents(p, e.target.checked)} data-testid="vault-profile-agents" aria-label={`${named('Lysica')} may use ${p.name}`} />
                      <span className="small">{p.agents ? 'May use' : 'Only you'}</span>
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
