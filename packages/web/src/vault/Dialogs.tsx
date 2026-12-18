// The vault's two dialogs. Add or replace a secret: the name is checked before submit, the value is a password field
// and "Agents may use it" starts on. Reveal: asks the owner's password again and shows the value with Copy; the value
// lives only in this dialog's state and is gone when it closes.
import { useRef, useState } from 'react';
import { ApiError, errorText, ui, vault } from '../data/index.ts';
import { burstFrom, Icon, Modal, vaultNameProblem } from '../kit/index.ts';

export function SecretDialog({ name: fixedName, note: oldNote, agents: oldAgents, taken, onSaved }: { name?: string; note?: string; agents?: boolean; taken: string[]; onSaved: () => void }) {
  const replacing = fixedName !== undefined;
  const [name, setName] = useState(fixedName ?? '');
  const [value, setValue] = useState('');
  const [note, setNote] = useState(oldNote ?? '');
  const [agents, setAgents] = useState(oldAgents ?? true);
  const [touched, setTouched] = useState(false);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const trimmed = name.trim();
  const nameProblem = vaultNameProblem(trimmed);
  const exists = !replacing && taken.includes(trimmed);
  const blocked = nameProblem ?? (value ? null : 'Enter the value.');

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (busy || blocked) return;
    setBusy(true);
    setError(null);
    try {
      await vault.put(trimmed, { value, note: note.trim(), agents });
      burstFrom(submitRef.current);
      ui.close();
      ui.toast('ok', `Saved ${trimmed}`, agents ? 'Agents may use it.' : 'Only you can use it.');
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={replacing ? `Replace ${fixedName}` : 'Add a secret'} icon="key" onClose={() => ui.close()} testId="vault-secret-dialog">
      <form className="form" onSubmit={submit}>
        {!replacing && (
          <div className="field">
            <label className="field-label" htmlFor="vault-name">Name</label>
            <input id="vault-name" className="mono" value={name} autoFocus autoComplete="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="GITHUB_TOKEN" maxLength={80}
              onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} data-testid="vault-name-input" />
            {touched && nameProblem
              ? <span className="field-hint hint-warn" data-testid="vault-name-problem">{nameProblem}</span>
              : <span className="field-hint">{exists ? 'A secret with this name exists: saving replaces its value.' : 'Letters, digits and _ . - ; a session reads it by this name.'}</span>}
          </div>
        )}
        <div className="field">
          <label className="field-label" htmlFor="vault-value">{replacing ? 'New value' : 'Value'}</label>
          {/* Masked text, not type=password: a password field next to the name would make the browser offer to save the
              value in its own (synced) password manager. The data-* attributes keep password-manager extensions off; phones must not capitalise, correct or learn it. */}
          <div className="row gap">
            <input id="vault-value" type="text" className={`mono grow${shown ? '' : ' masked'}`} value={value} autoFocus={replacing} autoComplete="off" spellCheck={false} autoCapitalize="off" autoCorrect="off"
              data-1p-ignore="true" data-lpignore="true" data-bwignore="true" data-form-type="other"
              onChange={(e) => setValue(e.target.value)} data-testid="vault-value-input" />
            <button type="button" className="btn btn-small" aria-pressed={shown} onClick={() => setShown((v) => !v)} data-testid="vault-value-show">{shown ? 'Hide' : 'Show'}</button>
          </div>
          <span className="field-hint">Encrypted on the hub. It is never shown in lists, events or the audit log.</span>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="vault-note">Note <span className="optional">optional</span></label>
          <input id="vault-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What it is for" maxLength={200} data-testid="vault-note-input" />
        </div>
        <label className="switch-row">
          <input type="checkbox" className="switch" checked={agents} onChange={(e) => setAgents(e.target.checked)} data-testid="vault-agents-input" />
          <span>
            <b>Agents may use it</b>
            <small data-testid="vault-agents-hint">{agents
              ? 'Lysica can read it and give it to the sessions she starts.'
              : 'Only you can read it or give it to a session. Once you give it to a session, whatever can read that session can get it too: its screen and transcript, Lysica, and other sessions on the same computer (that computer keeps the session\'s pass to the vault in its state file).'}</small>
          </span>
        </label>
        {touched && blocked && !nameProblem && <div className="hint hint-warn">{blocked}</div>}
        {error && <div className="error" data-testid="vault-secret-error">{error}</div>}
        <footer className="modal-foot">
          <button type="button" className="btn" onClick={() => ui.close()}>Cancel</button>
          <button ref={submitRef} className="btn btn-primary" type="submit" disabled={busy || !!blocked} data-testid="vault-save">
            <Icon name="check" />{busy ? 'Saving…' : replacing ? 'Replace' : 'Save'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function RevealDialog({ name }: { name: string }) {
  const [password, setPassword] = useState('');
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valueRef = useRef<HTMLInputElement>(null);

  const reveal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    try {
      setValue(await vault.reveal(name, password));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'Wrong password.' : errorText(err));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };
  const copy = async () => {
    if (value === null) return;
    try {
      await navigator.clipboard.writeText(value);
      ui.toast('ok', `Copied ${name}`);
    } catch {
      // No clipboard on a plain-http page: select it, so Ctrl+C copies it.
      valueRef.current?.select();
      ui.toast('info', 'Selected: press Ctrl+C to copy');
    }
  };

  return (
    <Modal title={`Reveal ${name}`} icon="eye" onClose={() => ui.close()} testId="vault-reveal-dialog">
      {value === null ? (
        <form className="form" onSubmit={reveal}>
          <p className="modal-text">Enter your owner password to see this value. It shows here only, until you close this.</p>
          <label>Owner password
            <input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="vault-reveal-password" />
          </label>
          {error && <div className="error" data-testid="vault-reveal-error">{error}</div>}
          <footer className="modal-foot">
            <button type="button" className="btn" onClick={() => ui.close()}>Cancel</button>
            <button className="btn btn-primary" type="submit" disabled={busy || !password} data-testid="vault-reveal-submit"><Icon name="eye" />{busy ? 'Checking…' : 'Reveal'}</button>
          </footer>
        </form>
      ) : (
        <div className="form">
          <div className="combo">
            <input ref={valueRef} className="mono grow" readOnly value={value} onFocus={(e) => e.currentTarget.select()} aria-label={`${name} value`} data-testid="vault-reveal-value" />
          </div>
          <footer className="modal-foot">
            <button type="button" className="btn" onClick={() => void copy()} data-testid="vault-copy"><Icon name="copy" /> Copy</button>
            <button type="button" className="btn btn-primary" onClick={() => ui.close()} data-testid="vault-hide">Hide</button>
          </footer>
        </div>
      )}
    </Modal>
  );
}
