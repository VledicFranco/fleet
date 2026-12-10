// Shared hooks and small presentational pieces.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AccountInfo, FleetEvent, SessionInfo, SessionState } from '@fleet/protocol';
import { wsManager, type StoreState } from './ws.ts';
import { ui, useUi } from './store.ts';

export function useFleet(): StoreState {
  return useSyncExternalStore(wsManager.subscribe, wsManager.getState);
}

export type Route = { name: 'fleet' } | { name: 'session'; id: string } | { name: 'audit' };

function parseHash(): Route {
  const h = location.hash.replace(/^#/, '');
  const m = h.match(/^\/session\/([^/?#]+)/);
  if (m) return { name: 'session', id: decodeURIComponent(m[1]) };
  if (h.startsWith('/audit')) return { name: 'audit' };
  return { name: 'fleet' };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function navigate(path: string): void {
  location.hash = `#${path}`;
}

/** Re-render every `ms` (for relative timestamps). */
export function useTick(ms = 15000): void {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function relTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = Math.round((Date.now() - t) / 1000);
  const abs = Math.abs(d);
  if (abs < 5) return 'just now';
  const unit = abs < 60 ? `${abs}s` : abs < 3600 ? `${Math.round(abs / 60)}m` : abs < 86400 ? `${Math.round(abs / 3600)}h` : `${Math.round(abs / 86400)}d`;
  return d >= 0 ? `${unit} ago` : `in ${unit}`;
}

export function clockTime(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleTimeString();
}

/** `/Users/me/Repositories/x` -> `~/Repositories/x` (best effort: any /Users/<name> or /home/<name> prefix). */
export function shortPath(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+/, '~');
}
export function baseName(p: string): string {
  return p.replace(/\/+$/, '').split('/').pop() || p;
}

// ---------------------------------------------------------------- icons (24px stroke set)
const ICONS = {
  plus: 'M12 5v14M5 12h14',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
  refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  terminal: 'M4 17l6-5-6-5M12 19h8',
  computer: 'M3 5h18v11H3zM8 20h8M12 16v4',
  user: 'M20 21a8 8 0 0 0-16 0M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7l1-8z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z',
  search: 'M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM21 21l-4.3-4.3',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z',
  git: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
  check: 'M5 12l5 5L20 6',
  x: 'M6 6l12 12M18 6L6 18',
  chevron: 'M6 9l6 6 6-6',
  sparkles: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  login: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  back: 'M19 12H5M12 19l-7-7 7-7',
  gauge: 'M12 14l4-4M3.3 17a9 9 0 1 1 17.4 0',
  swap: 'M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7',
  stop: 'M6 6h12v12H6z',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  bot: 'M12 8V4H8M4 8h16v12H4zM2 14h2M20 14h2M9 13v2M15 13v2',
  keyboard: 'M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  fit: 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3',
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** The Fleet mark: an orbiting pair, drawn with the brand gradient. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span className="logo" style={{ width: size, height: size }} aria-hidden="true"><i /><i /><i /></span>
  );
}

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

/** Why a session needs the owner right now, or null. Drives the "Needs you" strip and card accents. */
export function attention(s: SessionInfo, suggestions: number): { kind: 'permission' | 'trust' | 'gate' | 'limited' | 'suggestion'; text: string } | null {
  if (s.state === 'awaiting-permission') return { kind: 'permission', text: s.pendingPermission ? `Wants to use ${s.pendingPermission.tool}: ${s.pendingPermission.summary}` : 'Waiting for a permission answer' };
  if (s.state === 'limited') return { kind: 'limited', text: s.limitHit?.message ?? 'Usage limit reached on its account' };
  if (s.state === 'gate' && s.gate === 'trust') return { kind: 'trust', text: `Asks whether to trust ${shortPath(s.cwd)}` };
  if (s.state === 'gate' && s.role !== 'login') return { kind: 'gate', text: s.gate === 'login' ? 'Needs you to log in' : 'Waiting at a setup screen' };
  if (suggestions > 0) return { kind: 'suggestion', text: `${suggestions} supervisor suggestion${suggestions === 1 ? '' : 's'} waiting` };
  return null;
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

export function accountLabel(a: AccountInfo | undefined, fallback: string): string {
  return a ? a.name : fallback;
}

export function compactData(data: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined || v === '') continue;
    let s = typeof v === 'string' ? v : JSON.stringify(v);
    if (s.length > 80) s = `${s.slice(0, 77)}…`;
    parts.push(`${k}=${s}`);
    if (parts.length >= 4) break;
  }
  return parts.join(' · ');
}

// ---------------------------------------------------------------- events in plain words
const EVENT_TEXT: Record<string, string> = {
  'node.connected': 'Computer came online',
  'node.disconnected': 'Computer went offline',
  'account.created': 'Account added',
  'account.depleted': 'Account ran out of usage',
  'account.recovered': 'Account has headroom again',
  'session.started': 'Session started',
  'session.resumed': 'Session resumed',
  'session.exited': 'Session ended',
  'session.handoff': 'Moved to another account',
  'session.trust.auto': 'Folder trusted',
  'session.initial-prompt': 'First prompt sent',
  'session.initial-prompt.skipped': 'First prompt was not sent',
  'session.submit.retry': 'Prompt confirmed again',
  'rotation.complete': 'Switched accounts and continued',
  'rotation.failed': 'Could not switch accounts',
  'rotation.unavailable': 'No other account has headroom',
  'audit.spawn': 'Started a session',
  'audit.kill': 'Stopped a session',
  'audit.prompt': 'Sent a prompt',
  'audit.keys': 'Sent keys',
  'audit.interrupt': 'Interrupted',
  'audit.answer': 'Answered a permission request',
  'audit.trust': 'Trusted the folder',
  'audit.grant': 'Changed supervisor access',
  'audit.handoff': 'Handed off to another account',
  'audit.auto-rotate': 'Changed auto-rotate',
  'audit.suggest': 'Suggested a prompt',
  'audit.suggestion.accept': 'Accepted a suggestion',
  'audit.suggestion.dismiss': 'Dismissed a suggestion',
  'audit.supervisor.start': 'Started the supervisor',
  'audit.account.create': 'Added an account',
  'audit.account.login': 'Opened an account login',
  'audit.account.probe': 'Checked account usage',
  'audit.account.remove': 'Removed an account',
  'hook.SessionStart': 'Claude Code is ready',
  'hook.UserPromptSubmit': 'Prompt received',
  'hook.PreToolUse': 'Tool starting',
  'hook.PostToolUse': 'Tool finished',
  'hook.PermissionRequest': 'Claude asked for permission',
  'hook.Stop': 'Claude finished its turn',
  'hook.StopFailure': 'Turn stopped with an error',
  'hook.Notification': 'Notification',
  'hook.SessionEnd': 'Claude Code closed',
};
const EVENT_TONE: Record<string, 'ok' | 'warn' | 'err'> = {
  'account.depleted': 'warn', 'rotation.complete': 'ok', 'rotation.failed': 'err', 'rotation.unavailable': 'warn',
  'node.disconnected': 'warn', 'node.connected': 'ok', 'account.recovered': 'ok', 'hook.StopFailure': 'err', 'hook.PermissionRequest': 'warn',
};

export function eventText(e: FleetEvent): string {
  if (e.kind === 'session.state') return `State: ${String(e.data.from ?? '?')} → ${String(e.data.to ?? '?')}`;
  return EVENT_TEXT[e.kind] ?? e.kind;
}
export function eventTone(e: FleetEvent): 'ok' | 'warn' | 'err' | 'plain' {
  return EVENT_TONE[e.kind] ?? 'plain';
}
/** The one detail worth showing next to an event, if any. */
export function eventDetail(e: FleetEvent): string {
  const d = e.data;
  const pick = d.text ?? d.prompt ?? d.lastMessage ?? d.message ?? d.reason ?? d.tool ?? d.name ?? d.grant ?? d.cwd;
  if (pick === undefined || pick === null || pick === '') return '';
  const s = typeof pick === 'string' ? (pick.startsWith('/') ? shortPath(pick) : pick) : JSON.stringify(pick);
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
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
            {e.actor && e.actor !== 'system' ? <span className={`chip actor-${e.actor}`}>{e.actor === 'human' ? 'you' : e.actor}</span> : null}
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
