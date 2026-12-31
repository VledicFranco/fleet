// An account that Fleet reaches in a browser (E-5, ADR-031), for what has no plugin: the form that adds one, and its settings.
// Its login is made by the owner, on that computer's own screen, and stays there: this page never asks for it.
import { useEffect, useState } from 'react';
import type { ConnectionInfo, ConnectionKind } from '@fleet/protocol';
import { CONNECTION_KINDS, CONNECTION_TITLE_MAX, profileKey } from '@fleet/protocol/browser';
import { connectionsApi, errorText, named, ui, vault, type BrowserProfile } from '../data/index.ts';
import {
  accountsIn, addToOpen, closeToHer, connectionPath, holderOf, Icon, inBrowser, listed, navigate, openToHer, profilesOn, useFleet, useLost, vaultNameProblem, type BrowserAccount,
} from '../kit/index.ts';
import { AccountRow } from './AccountRow.tsx';
import { afterRemoval, KIND_WORDS, removalText } from './place.ts';
import { PlaceFields } from './PlaceFields.tsx';
import type { Accounts } from './useAccounts.ts';

/** `was` null: a new one. */
export function BrowserForm({ accounts, was }: { accounts: Accounts; was: BrowserAccount | null }) {
  const { nodes, domains } = useFleet();
  const lost = useLost() !== null;
  const [title, setTitle] = useState(was?.title ?? '');
  const [kind, setKind] = useState<ConnectionKind | ''>(was?.kind ?? '');
  const [domain, setDomain] = useState(was?.domain ?? '');
  const [purpose, setPurpose] = useState(was?.purpose ?? '');
  const [picked, setPicked] = useState(was?.reach.nodeId ?? '');
  // The computers may come after the page does.
  const nodeId = picked || (nodes.find((n) => n.online) ?? nodes[0])?.id || '';
  const [profile, setProfile] = useState(was?.reach.profile ?? '');
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let left = false;
    if (!was) vault.profiles().then((p) => { if (!left) setProfiles(p ?? []); }, () => { /* a name can still be typed */ });
    return () => { left = true; };
  }, [was]);

  const beside = accountsIn(accounts.list ?? [], nodeId, profile.trim()).filter((a) => a.id !== was?.id), names = listed(beside.map((a) => a.title));
  // A browser is one domain's: a new account takes the domain of those already in it, and a change takes them along.
  const theirs = !was && beside.length ? beside[0].domain ?? '' : null;
  const badName = profile.trim() ? vaultNameProblem(profile.trim()) : null;
  const lacks = !title.trim() ? 'Name' : !kind ? 'What kind it is' : !purpose.trim() ? 'What it is for' : !nodeId ? 'Computer' : !profile.trim() ? 'Browser' : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || lost || lacks || badName || !kind) return;
    setBusy(true);
    setError(null);
    // Without domains there is no field for one: what the account has stays.
    const text = { title: title.trim(), kind, purpose: purpose.trim(), ...(domains?.length ? { domain: theirs ?? domain } : {}) };
    try {
      if (was) { await connectionsApi.change(was.id, text); ui.toast('ok', `${text.title} changed`); accounts.reload(); navigate('/plugins'); return; }
      const add = async () => {
        const { id } = await connectionsApi.add({ ...text, nodeId, profile: profile.trim() });
        accounts.reload();
        navigate(connectionPath(id), location.hash.slice(1));
      };
      // Its switch as it is now: a browser that is open to her would be so to this account too, and nobody was asked.
      const open = profilesOn(await vault.profiles(), nodeId).some((p) => p.agents && profileKey(p.name) === profileKey(profile.trim()));
      if (!open) { await add(); return; }
      addToOpen({ nodeId, node: nodes.find((n) => n.id === nodeId)?.name ?? null, profile: profile.trim() }, text.title, beside.map((a) => a.title), add);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <form className="card form plugin-form" data-writes onSubmit={(e) => void submit(e)} data-testid="browser-form">
      <h2><Icon name="globe" size={18} /> {was ? was.title : 'Add an account in a browser'}</h2>
      {!was && <p className="muted small">{named('For a bank, a shop or a utility that has no plugin. You log in once yourself, in a browser on one of your computers; Lysica can then have a session look there, once you open that browser to her.')}</p>}
      <div className="field">
        <label className="field-label" htmlFor="pf-title">Name</label>
        <input id="pf-title" value={title} maxLength={CONNECTION_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder="The power company" autoComplete="off" data-testid="pf-title" />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="pf-kind">What kind it is</label>
        <select id="pf-kind" value={kind} onChange={(e) => setKind(e.target.value as ConnectionKind)} data-testid="pf-kind">
          {!kind && <option value="">Choose one</option>}
          {CONNECTION_KINDS.map((k) => <option key={k} value={k}>{KIND_WORDS[k]}</option>)}
        </select>
      </div>
      <PlaceFields domain={theirs ?? domain} setDomain={setDomain} purpose={purpose} setPurpose={setPurpose} placeholder="The electricity bill of the house"
        fixed={theirs === null ? null : `${names} ${beside.length > 1 ? 'are' : 'is'} in that browser too, and a browser is in one domain: whoever gets it is logged in to everything in it.`}
        note={was && beside.length > 0 && domain !== (was.domain ?? '') ? `${names} ${beside.length > 1 ? 'move' : 'moves'} along: a browser is in one domain.` : null} />
      {!was && <>
        <div className="field">
          <label className="field-label" htmlFor="pf-node">Computer</label>
          <select id="pf-node" value={nodeId} onChange={(e) => setPicked(e.target.value)} data-testid="pf-node">{nodes.map((n) => <option key={n.id} value={n.id}>{n.name}{n.online ? '' : ' (offline)'}</option>)}</select>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="pf-profile">Browser</label>
          <input id="pf-profile" className="mono" value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="e.g. bills" list="pf-profiles" maxLength={64} autoComplete="off" autoCapitalize="off" spellCheck={false} data-testid="pf-profile" />
          <datalist id="pf-profiles">{profilesOn(profiles, nodeId).map((p) => <option key={p.name} value={p.name} />)}</datalist>
          <span className="field-hint">{badName ?? 'The name of a browser on that computer: one you use already, or a new one. Keep a bank in a browser of its own.'}</span>
        </div>
      </>}
      {error && <div className="error" data-testid="pf-error">{error}</div>}
      <footer className="modal-foot">
        <span className="foot-summary">{lacks ? `Still needs: ${lacks}` : ''}</span>
        <button className="btn" type="button" onClick={() => navigate('/plugins')}>Cancel</button>
        <button className="btn btn-primary" type="submit" disabled={busy || lost || !!lacks || !!badName} data-testid="pf-submit">{busy ? 'One moment…' : was ? 'Save' : 'Add'}</button>
      </footer>
    </form>
  );
}

/** One account no plugin reaches: how it stands, its browser's switch, what the owner wrote, and its end. */
export function BrowserSettings({ account: a, accounts }: { account: ConnectionInfo; accounts: Accounts }) {
  const lost = useLost() !== null;
  const [busy, setBusy] = useState(false);
  const all = accounts.list ?? [], mine = inBrowser(a) ? a : null;
  const others = mine ? accountsIn(all, mine.reach.nodeId, mine.reach.profile).filter((x) => x.id !== a.id) : [];
  const close = async (x: BrowserAccount) => {
    setBusy(true);
    try { await closeToHer(x.reach); accounts.reload(); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); } finally { setBusy(false); }
  };
  const remove = () => ui.open({
    kind: 'confirm', danger: true, title: `Remove ${a.title}?`, confirmLabel: 'Remove', body: mine ? removalText(mine, others, holderOf(mine.reach)) : 'Fleet forgets the account.',
    onConfirm: async () => {
      await connectionsApi.remove(a.id);
      // The session that has its browser by now, which may not be the one the question named.
      ui.toast('ok', `${a.title} removed`, (mine && afterRemoval(mine, others, holderOf(mine.reach))) ?? undefined);
      accounts.reload();
      navigate('/plugins');
    },
  });
  return (
    <div className="plugins">
      <section className="card plugin" data-testid="connection-panel">
        <AccountRow account={a} accounts={accounts} settings={false} />
        {mine && (
          <label className="switch-row"><input type="checkbox" className="switch" checked={mine.reach.agents} disabled={busy || lost} onChange={(e) => { if (e.target.checked) openToHer(mine.reach, accountsIn(all, mine.reach.nodeId, mine.reach.profile).map((x) => x.title), accounts.reload); else void close(mine); }} data-testid="connection-agents" />
            <span><b>{named('Lysica may use this browser')}</b><small className="muted">{others.length ? `One switch for everything in it, such as ${listed([a, ...others].map((x) => x.title))}.` : 'She can start a session that is signed in here.'}</small></span></label>
        )}
        <button className="btn btn-small btn-danger" disabled={lost} onClick={remove} data-testid="connection-remove"><Icon name="trash" size={14} /> Remove</button>
      </section>
      {mine && <BrowserForm key={a.id} accounts={accounts} was={mine} />}
    </div>
  );
}
