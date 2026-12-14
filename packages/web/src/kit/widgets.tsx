// Small presentational pieces the views share: the session state badge, the usage meter, the event list, the
// modal shell, the confirm dialog, toasts and keyboard hints.
import { useEffect, useState, type ReactNode } from 'react';
import type { FleetEvent, SessionState } from '@fleet/protocol';
import { ui, useUi } from '../data/index.ts';
import { Icon, type IconName } from './icons.tsx';
import { clockTime, compactData } from './format.ts';
import { eventDetail, eventText, eventTone } from './events.ts';

// ---------------------------------------------------------------- session state
export const STATE_LABEL: Record<SessionState, string> = {
  spawning: 'starting',
  gate: 'gate',
  idle: 'idle',
  busy: 'working',
  'awaiting-permission': 'needs approval',
  limited: 'limit reached',
  exited: 'exited',
};

export function StateBadge({ state, gate }: { state: SessionState; gate?: string | null }) {
  return (
    <span className={`badge state-${state}`} data-testid="state-badge" data-state={state}>
      <i className="dot" />{STATE_LABEL[state]}{state === 'gate' && gate ? ` · ${gate}` : ''}
    </span>
  );
}

// ---------------------------------------------------------------- usage meter
export function Meter({ label, pct, testId }: { label: string; pct: number | null | undefined; testId?: string }) {
  const has = typeof pct === 'number';
  const v = has ? Math.max(0, Math.min(100, pct)) : 0;
  const level = !has ? 'none' : v >= 90 ? 'high' : v >= 70 ? 'mid' : 'low';
  return (
    <span className={`meter meter-${level}`} data-testid={testId} title={has ? `${label}: ${Math.round(v)}% used` : `${label}: not measured yet`}>
      <span className="meter-label">{label}</span>
      <span className="meter-bar"><span className="meter-fill" style={{ width: `${v}%` }} /></span>
      <span className="meter-text">{has ? `${Math.round(v)}%` : '—'}</span>
    </span>
  );
}

export function EventList({ events, sessionName, testId }: { events: FleetEvent[]; sessionName?: (id: string) => string | undefined; testId?: string }) {
  return (
    <ul className="events" data-testid={testId}>
      {events.map((e) => (
        <li key={e.id} className={`ev ev-${eventTone(e)}`} title={`${e.kind} ${compactData(e.data)}`}>
          <i className="ev-dot" />
          <span className="ev-body">
            <b>{eventText(e)}</b>
            {e.sessionId && sessionName?.(e.sessionId) ? <span className="chip">{sessionName(e.sessionId)}</span> : null}
            {e.actor && e.actor !== 'system' ? <span className={`chip actor-${e.actor}`}>{e.actor === 'human' ? 'you' : e.actor === 'supervisor' ? 'Lysica' : e.actor}</span> : null}
            {eventDetail(e) && <span className="ev-detail">{eventDetail(e)}</span>}
          </span>
          <time className="ev-time">{clockTime(e.at)}</time>
        </li>
      ))}
      {events.length === 0 && <li className="muted small">Nothing yet.</li>}
    </ul>
  );
}

// ---------------------------------------------------------------- dialog + toasts
export function Modal({ title, icon, onClose, children, wide, testId }: { title: string; icon?: IconName; onClose: () => void; children: ReactNode; wide?: boolean; testId?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} data-testid={testId}>
        <header className="modal-head">
          <h2>{icon && <Icon name={icon} size={18} />}{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close" data-testid="modal-close"><Icon name="x" /></button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog() {
  const { dialog } = useUi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (dialog?.kind !== 'confirm') return null;
  const yes = async () => {
    setBusy(true);
    setError(null);
    try { await dialog.onConfirm(); ui.close(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={dialog.title} icon={dialog.danger ? 'alert' : 'check'} onClose={() => ui.close()} testId="confirm-dialog">
      <p className="modal-text">{dialog.body}</p>
      {error && <div className="error" data-testid="confirm-error">{error}</div>}
      <footer className="modal-foot">
        <button className="btn" onClick={() => ui.close()} data-testid="confirm-no">Cancel</button>
        <button className={`btn ${dialog.danger ? 'btn-danger-solid' : 'btn-primary'}`} disabled={busy} onClick={() => void yes()} data-testid="confirm-yes" autoFocus>{busy ? 'Working…' : dialog.confirmLabel}</button>
      </footer>
    </Modal>
  );
}

export function Toasts() {
  const { toasts } = useUi();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`} data-testid="toast" onClick={() => ui.dismiss(t.id)}>
          <Icon name={t.tone === 'ok' ? 'check' : t.tone === 'info' ? 'sparkles' : 'alert'} />
          <div><b>{t.title}</b>{t.body && <div className="muted small">{t.body}</div>}</div>
        </div>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}
