// The New session dialog's vault part (ADR-010): which secrets the session may read, and which browser it works in:
// its own, which keeps nothing; a named profile that keeps its logins; or, picked from those that run on that computer,
// another session's (W-2, ADR-040). Nothing here is remembered between sessions: a grant is the owner's decision each
// time (UX rule 9).
import { useEffect, useState } from 'react';
import type { SessionInfo, VaultEntry } from '@fleet/protocol';
import { sessionName, ui, vault, type BrowserProfile } from '../data/index.ts';
import { ownSecrets, PageLink, profilesOn, sharable, type BrowserChoice } from '../kit/index.ts';

/** The secrets (null: the vault could not be read) and browser profiles to offer, read once when the dialog opens. */
export function useVaultChoices(): { secrets: VaultEntry[] | null; profiles: BrowserProfile[] } {
  const [secrets, setSecrets] = useState<VaultEntry[] | null>(null);
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  useEffect(() => {
    let cancelled = false;
    vault.list().then((r) => { if (!cancelled) setSecrets(ownSecrets(r.secrets)); }, () => { if (!cancelled) setSecrets(null); });
    vault.profiles().then((p) => { if (!cancelled) setProfiles(p); }, () => { /* none to suggest */ });
    return () => { cancelled = true; };
  }, []);
  return { secrets, profiles };
}

const BROWSER_MODES: Array<{ mode: BrowserChoice['mode']; label: string }> = [
  { mode: 'own', label: 'Its own' },
  { mode: 'profile', label: 'Profile' },
  { mode: 'shared', label: 'Shared' },
];

export function VaultFields({ nodeId, nodeName, available, profiles, sessions, secrets, setSecrets, browser, setBrowser }: {
  nodeId: string; nodeName: string; available: VaultEntry[] | null; profiles: BrowserProfile[];
  /** The fleet's sessions: those on that computer with a browser of their own can be shared with. */ sessions: readonly SessionInfo[];
  secrets: string[]; setSecrets: (s: string[]) => void; browser: BrowserChoice; setBrowser: (b: BrowserChoice) => void;
}) {
  const hosts = sharable(sessions, nodeId), joined = browser.mode === 'shared' ? hosts.find((s) => s.id === browser.join) : undefined;
  const toggle = (name: string) => setSecrets(secrets.includes(name) ? secrets.filter((n) => n !== name) : [...secrets, name]);
  const onNode = profilesOn(profiles, nodeId);
  const profileName = browser.mode === 'profile' ? browser.name : '';
  return (
    <div className="fields-2">
      {available !== null && (
        <div className="field">
          <span className="field-label">Secrets <span className="optional">optional</span></span>
          {available.length > 0 ? (
            <div className="pills" role="group" aria-label="Secrets the session may read" data-testid="ns-secrets">
              {available.map((s) => {
                const on = secrets.includes(s.name);
                return (
                  <button key={s.name} type="button" role="checkbox" aria-checked={on} className={`pill pill-mono${on ? ' on' : ''}`} title={[s.note, s.agents ? '' : 'Only you may give this one'].filter(Boolean).join(' · ') || undefined} onClick={() => toggle(s.name)} data-testid={`ns-secret-${s.name}`}>
                    {s.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="field-hint">No secrets yet. <PageLink to="/vault" onGo={() => ui.close()} data-testid="ns-to-vault">Add them in the vault</PageLink></span>
          )}
          {available.length > 0 && <span className="field-hint">The session reads them by name while it runs; the values never go in a prompt.</span>}
        </div>
      )}
      <div className="field">
        <span className="field-label">Browser</span>
        <div className="pills" role="radiogroup" aria-label="Browser">
          {/* Shared is offered only where there is a browser to share: picked, never typed (UX rule 6). */}
          {BROWSER_MODES.filter((m) => m.mode !== 'shared' || hosts.length > 0 || browser.mode === 'shared').map((m) => (
            <button key={m.mode} type="button" role="radio" aria-checked={browser.mode === m.mode} className={`pill${browser.mode === m.mode ? ' on' : ''}`}
              onClick={() => setBrowser(m.mode === 'profile' ? { mode: 'profile', name: profileName || onNode.find((p) => !p.inUse)?.name || '' }
                : m.mode === 'shared' ? { mode: 'shared', join: joined?.id ?? hosts[0]?.id ?? '' } : { mode: 'own' })} data-testid={`ns-browser-${m.mode}`}>
              {m.label}
            </button>
          ))}
          {browser.mode === 'profile' && (
            <>
              <input className="mono grow" value={browser.name} onChange={(e) => setBrowser({ mode: 'profile', name: e.target.value })} placeholder="e.g. whatsapp" list="ns-profiles" maxLength={80} autoComplete="off" spellCheck={false} aria-label="Profile name" data-testid="ns-browser-profile-name" />
              <datalist id="ns-profiles">{onNode.map((p) => <option key={p.name} value={p.name}>{p.inUse ? 'in use' : ''}</option>)}</datalist>
            </>
          )}
        </div>
        {browser.mode === 'shared' && hosts.length > 0 && (
          <div className="pills" role="radiogroup" aria-label="Whose browser" data-testid="ns-browser-hosts">
            {hosts.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={s.id === browser.join} className={`pill${s.id === browser.join ? ' on' : ''}`} title={s.browsing?.site ? `Now on ${s.browsing.site}` : undefined}
                onClick={() => setBrowser({ mode: 'shared', join: s.id })} data-testid={`ns-browser-join-${s.name}`}>{sessionName(s)}{s.browsing?.site ? <small className="ns-site"> · {s.browsing.site}</small> : null}</button>
            ))}
          </div>
        )}
        <span className="field-hint" data-testid="ns-browser-hint">
          {browser.mode === 'own' && 'A browser of its own, on that computer. It keeps nothing when the session ends.'}
          {browser.mode === 'shared' && (joined ? <>It works in {sessionName(joined)}'s browser on {nodeName}: the same tabs and logins. You can watch both there.</> : 'That session no longer runs there. Pick another, or give it its own.')}
          {browser.mode === 'profile' && <>Keeps its logins in this profile on {nodeName}. Sign in once by hand on that computer's screen; later sessions reuse it.</>}
        </span>
      </div>
    </div>
  );
}
