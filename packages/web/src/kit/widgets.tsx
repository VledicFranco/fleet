// Small presentational pieces the views share: the session state badge, the usage meter, the event list, the button that
// answers something, the modal shell, the confirm dialog, toasts and keyboard hints.
import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent as KeyPress, type MouseEvent as Press, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { errorText, named, ui, useUi } from '../data/index.ts';
import { Icon, type IconName } from './icons.tsx';
import { compactData, whenText } from './format.ts';
import { navigate } from './route.ts';
import { eventDetail, eventText, eventTone } from './events.ts';
import { takesLetters } from './keys.ts';
import { useArriving, useStill, YES_MS } from './moved.ts';
import { copyLine } from './worktree.ts';
import { attention } from './attention.ts';
import { sessionTone, sessionWords, ToneBadge } from './tone.tsx';
import { usageLevel } from './usage.ts';

// ---------------------------------------------------------------- session state
export function StateBadge({ s, suggestions = 0, online, asks = null }: { s: SessionInfo; suggestions?: number; online: boolean; asks?: string | null }) {
  const tone = sessionTone(s, suggestions, online, asks);
  return <ToneBadge tone={tone} data-testid="state-badge" data-state={s.state}>{sessionWords(s, tone, attention(s, suggestions, online, asks))}</ToneBadge>;
}

// ---------------------------------------------------------------- usage meter
/** A figure of usage as a bar. `old`: read too long ago to say how near the limit it is now (usage.ts), so it stands without its level's colour. */
export function Meter({ label, pct, old, testId }: { label: string; pct: number | null | undefined; old?: boolean; testId?: string }) {
  const has = typeof pct === 'number';
  const v = has ? Math.max(0, Math.min(100, pct)) : 0;
  return (
    <span className={`meter meter-${usageLevel(pct, old)}`} data-testid={testId} title={has ? `${label}: ${Math.round(v)}% used` : `${label}: not measured yet`}>
      <span className="meter-label">{label}</span>
      <span className="meter-bar"><span className="meter-fill" style={{ width: `${v}%` }} /></span>
      <span className="meter-text">{has ? `${Math.round(v)}%` : '—'}</span>
    </span>
  );
}

/** One figure of usage to be read at a glance, on a ground of its level's colour: calm, a warning, near its limit; an `old` one on none's. */
export function UsageFigure({ label, pct, old }: { label: string; pct: number | null; old: boolean }) {
  return <span className={`use use-${usageLevel(pct, old)}`} data-level={usageLevel(pct, old)}><span>{label}</span> <b>{pct === null ? '—' : `${Math.round(pct)}%`}</b></span>;
}

/** A command to run by hand: whole, on lines of its own, with a button that copies it. */
export function CopyCommand({ command }: { command: string }) {
  const code = useRef<HTMLElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      ui.toast('ok', 'Command copied');
    } catch {
      // No clipboard on a plain-http page: select it, so the owner copies it.
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
      ui.toast('info', 'Selected: copy it from there');
    }
  };
  return (
    <span className="copy-command">
      <code ref={code} data-testid="copy-command">{command}</code>
      <button type="button" className="btn btn-small" onClick={() => void copy()} data-testid="copy-command-button">Copy the command</button>
    </span>
  );
}

/** `isHers`: whether a session is the commander's own. Asked by its id: a worker may have her name. */
export function EventList({ events, sessionName, isHers, testId }: { events: FleetEvent[]; sessionName?: (id: string) => string | undefined; isHers?: (id: string) => boolean; testId?: string }) {
  /** Whose event it is, in a list of several sessions'; a removed one with a copy of its own by that copy's name. */
  const whose = (e: FleetEvent) => (e.sessionId && sessionName ? sessionName(e.sessionId) || copyLine(e)?.session : undefined);
  /** What she did in her own session names her once. */
  const inHerOwn = (e: FleetEvent) => e.actor === 'supervisor' && !!e.sessionId && !!isHers?.(e.sessionId);
  const detail = (e: FleetEvent) => {
    const copy = copyLine(e);
    if (copy?.command) return <><span className="ev-detail">{copy.says}</span><CopyCommand command={copy.command} /></>;
    return eventDetail(e) && <span className="ev-detail">{eventDetail(e)}</span>;
  };
  return (
    <ul className="events" data-testid={testId}>
      {events.map((e) => (
        <li key={e.id} className={`ev ev-${eventTone(e)}`} title={`${e.kind} ${compactData(e.data)}`}>
          <i className="ev-dot" />
          <span className="ev-body">
            <b>{named(eventText(e))}</b>
            {whose(e) && !inHerOwn(e) ? <span className="chip">{whose(e)}</span> : null}
            {e.actor && e.actor !== 'system' ? <span className={`chip actor-${e.actor}`}>{e.actor === 'human' ? 'you' : e.actor === 'supervisor' ? named('Lysica') : e.actor}</span> : null}
            {detail(e)}
          </span>
          <time className="ev-time" title={new Date(e.at).toLocaleString()}>{whenText(e.at)}</time>
        </li>
      ))}
      {events.length === 0 && <li className="muted small">Nothing yet.</li>}
    </ul>
  );
}

// ---------------------------------------------------------------- a link to a page of Fleet
/**
 * A link to another page of Fleet (`to`: its path). A press goes through navigate, so a step back on its way lands first and
 * does not undo it (route.ts); with a modifier it opens in a new tab, as any link. `onGo`: what a press that stays in this
 * tab does first (the form the link is in closes).
 */
export function PageLink({ to, onGo, onClick, ...rest }: Omit<ComponentPropsWithoutRef<'a'>, 'href'> & { to: string; onGo?: () => void; 'data-testid'?: string }) {
  return <a {...rest} href={`#${to}`} onClick={(e) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onGo?.();
    navigate(to);
  }} />;
}

// ---------------------------------------------------------------- what asks
/**
 * The button of everything that asks: an answer, a folder let in, a prompt sent on. It takes no tap that was on its way as it
 * came, changed or moved (moved.ts), and shows it. `answers`: what it answers, in words: other words are another question.
 */
export function AnswerButton({ answers, onClick, ...rest }: Omit<ComponentPropsWithoutRef<'button'>, 'onClick'> & { answers: string; onClick: () => void; 'data-testid'?: string | undefined }) {
  const { ref, held, takes } = useStill(answers);
  return <button {...rest} ref={ref} aria-disabled={held || rest['aria-disabled'] || undefined} onClick={() => { if (takes()) onClick(); }} />;
}

/**
 * A box of things to press that is written in or scrolled, and that the page moves by itself (the prompt box, the terminal's keys): nothing in it takes a tap that was on its way as it came or was
 * laid elsewhere. A key is not held up, and what the owner scrolled was not moved. Nor is its field, which starts nothing, and a tap that counts for nothing leaves the keys where they are: what is written on would be
 * shortcuts of the page.
 */
export function StillBox({ className, ...rest }: Omit<ComponentPropsWithoutRef<'div'>, 'onClickCapture' | 'onMouseDownCapture'> & { className: string }) {
  const { ref, held, takes } = useStill<HTMLDivElement>(null);
  const late = (e: Press) => e.detail > 0 && !takesLetters(e.target) && !takes();
  return <div {...rest} ref={ref} className={`${className}${held ? ' arriving' : ''}`} onMouseDownCapture={(e) => { if (late(e)) e.preventDefault(); }} onClickCapture={(e) => { if (late(e)) { e.preventDefault(); e.stopPropagation(); } }} />;
}

/** The yes to trusting a folder, given once: off from its press until what asks goes, for `YES_MS` where it does not, and on again as soon as it is known that it did not count (`failed` says why, once it knows). */
export function TrustButton({ yes, failed, disabled, ...rest }: Omit<Parameters<typeof AnswerButton>[0], 'onClick'> & { yes: () => Promise<unknown>; failed: (e: unknown) => unknown }) {
  const [said, setSaid] = useState(false);
  const say = async () => {
    setSaid(true);
    try { await yes(); await new Promise((r) => setTimeout(r, YES_MS)); } catch (e) { await failed(e); } finally { setSaid(false); }
  };
  return <AnswerButton {...rest} disabled={disabled || said} onClick={() => void say()} />;
}

// ---------------------------------------------------------------- dialog + toasts
/** What the last one could not give the focus back to, for another page took its place: that one gives it back. */
let owed: HTMLElement | null = null;
/** What opens over the page takes the focus, unless something in it already did, and gives it back as it closes. */
export function useHeldFocus(box: RefObject<HTMLElement>): void {
  // Read as it is first drawn: a field in it that takes the focus on its own does so before any effect runs.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const now = document.activeElement as HTMLElement | null;
    const inside = !!box.current?.contains(now);
    if (!inside) box.current?.focus({ preventScroll: true });
    const before = !inside && now !== document.body ? now : opener?.isConnected ? opener : owed ?? opener;
    owed = null;
    return () => {
      // Who went on to something else meanwhile keeps it.
      if (document.activeElement && document.activeElement !== document.body) return;
      // The button that opened it may be gone with what it did: then the panel it stood in.
      const back = before?.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>('[role="dialog"]');
      back?.focus({ preventScroll: true });
      if (back !== document.activeElement) owed = back;
    };
  }, []);
}

/**
 * Over the words a form was left with the last time, which are back in it: that they are, and the way to be without them. Once
 * the owner writes there (`shown`) it is no longer so: it goes, and its place stays, so that nothing moves under who writes.
 */
export function WordsBack({ shown, says = 'What you wrote last time is still here.', onOver, testId }: { shown: boolean; says?: string; onOver: () => void; testId: string }) {
  // Hidden, it is as high as it was.
  const said = useRef(says);
  if (shown) said.current = says;
  return (
    <div className="words-back" style={shown ? undefined : { visibility: 'hidden' }} data-testid={shown ? testId : undefined}>
      <span>{said.current}</span>
      <button type="button" className="btn btn-small" onClick={onOver} data-testid={shown ? `${testId}-over` : undefined}>Start over</button>
    </div>
  );
}

/** Whether this tab is the one looked at. */
export function usePageShown(): boolean {
  const [shown, set] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const look = () => set(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  return shown;
}

/** Whether what asks is still on the page: what ends after the owner left a form closes nothing they opened since and goes nowhere. */
export function useHere(): { readonly current: boolean } {
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return here;
}

/** A dialog over everything, outside the page it was opened from: what is behind it is out of reach meanwhile (app/App.tsx). */
export function Modal({ title, icon, onClose, children, wide, testId }: { title: string; icon?: IconName; onClose: () => void; children: ReactNode; wide?: boolean; testId?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useHeldFocus(box);
  const arriving = useArriving(title);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    // The second half of a double click on what opened it lands beside it as well as in it.
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !arriving) onClose(); }}>
      <div ref={box} className={`modal${wide ? ' modal-wide' : ''}${arriving}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} data-testid={testId}>
        <header className="modal-head">
          <h2>{icon && <Icon name={icon} size={18} />}{title}</h2>
          <button className="icon-btn close" onClick={onClose} aria-label="Close" data-testid="modal-close"><Icon name="x" /></button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A key held down is one press: still down from the button that opened a dialog it answers nothing in it, nor does it take the other act of a button that changed under it. */
export const freshKey = (e: KeyPress<HTMLButtonElement>) => { if (e.repeat) e.preventDefault(); };

/** The keyboard starts on the yes, and where that cannot be undone on «Cancel». */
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
        <button className="btn" onClick={() => ui.close()} onKeyDown={freshKey} data-testid="confirm-no" autoFocus={!!dialog.danger}>Cancel</button>
        <button className={`btn ${dialog.danger ? 'btn-danger-solid' : 'btn-primary'}`} disabled={busy} onClick={() => void yes()} onKeyDown={freshKey} data-testid="confirm-yes" autoFocus={!dialog.danger}>{busy ? 'Working…' : dialog.confirmLabel}</button>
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
          {/* It comes by itself, over what is being done: a tap that was on its way neither goes there nor takes it off. */}
          {t.open && <span onClick={(e) => e.stopPropagation()}><AnswerButton answers={t.title} className="btn btn-small" onClick={() => { ui.dismiss(t.id); t.open!(); }} data-testid="toast-open">Open</AnswerButton></span>}
          {t.undo && <button className="btn btn-small" onClick={(e) => { e.stopPropagation(); ui.dismiss(t.id); t.undo!().catch((why) => ui.toast('err', 'That could not be undone', errorText(why))); }} data-testid="toast-undo">Undo</button>}
        </div>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}
