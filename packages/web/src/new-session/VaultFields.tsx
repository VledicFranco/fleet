// The New session dialog's vault part (ADR-009): which secrets the session may read, and whether it gets a browser
// (none, isolated, or a named profile that keeps its logins). Nothing here is remembered between sessions: a grant is
// the owner's decision each time (UX rule 9).
import { useEffect, useState } from 'react';
import type { VaultEntry } from '@fleet/protocol';
import { ui, vault, type BrowserProfile } from '../data/index.ts';
import { navigate, profilesOn, type BrowserChoice } from '../kit/index.ts';

/** The secrets (null: the vault could not be read) and browser profiles to offer, read once when the dialog opens. */
export function useVaultChoices(): { secrets: VaultEntry[] | null; profiles: BrowserProfile[] } {
  const [secrets, setSecrets] = useState<VaultEntry[] | null>(null);
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  useEffect(() => {
    let cancelled = false;
    vault.list().then((r) => { if (!cancelled) setSecrets([...r.secrets].sort((a, b) => a.name.localeCompare(b.name))); }, () => { if (!cancelled) setSecrets(null); });
    vault.profiles().then((p) => { if (!cancelled) setProfiles(p); }, () => { /* none to suggest */ });
    return () => { cancelled = true; };
  }, []);
  return { secrets, profiles };
}

const BROWSER_MODES: Array<{ mode: BrowserChoice['mode']; label: string }> = [
  { mode: 'none', label: 'None' },
  { mode: 'isolated', label: 'Isolated' },
  { mode: 'profile', label: 'Profile' },
];

export function VaultFields({ nodeId, nodeName, available, profiles, secrets, setSecrets, browser, setBrowser }: {
  nodeId: string; nodeName: string; available: VaultEntry[] | null; profiles: BrowserProfile[];
  secrets: string[]; setSecrets: (s: string[]) => void; browser: BrowserChoice; setBrowser: (b: BrowserChoice) => void;
}) {
  const toggle = (name: string) => setSecrets(secrets.includes(name) ? secrets.filter((n) => n !== name) : [...secrets, name]);
  const onNode = profilesOn(profiles, nodeId);
  const profileName = browser.mode === 'profile' ? browser.name : '';
  const toVault = () => { ui.close(); navigate('/vault'); };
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
            <span className="field-hint">No secrets yet. <a href="#/vault" onClick={(e) => { e.preventDefault(); toVault(); }} data-testid="ns-to-vault">Add them in the vault</a>.</span>
          )}
          {available.length > 0 && <span className="field-hint">The session reads them by name while it runs; the values never go in a prompt.</span>}
        </div>
      )}
      <div className="field">
        <span className="field-label">Browser <span className="optional">optional</span></span>
        <div className="pills" role="radiogroup" aria-label="Browser">
          {BROWSER_MODES.map((m) => (
            <button key={m.mode} type="button" role="radio" aria-checked={browser.mode === m.mode} className={`pill${browser.mode === m.mode ? ' on' : ''}`}
              onClick={() => setBrowser(m.mode === 'profile' ? { mode: 'profile', name: profileName || onNode.find((p) => !p.inUse)?.name || '' } : { mode: m.mode })} data-testid={`ns-browser-${m.mode}`}>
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
        <span className="field-hint">
          {browser.mode === 'none' && 'A browser the session drives with Playwright, on that computer.'}
          {browser.mode === 'isolated' && 'A fresh browser that keeps nothing when the session ends.'}
          {browser.mode === 'profile' && <>Keeps its logins in this profile on {nodeName}. Sign in once by hand on that computer's screen; later sessions reuse it.</>}
        </span>
      </div>
    </div>
  );
}
