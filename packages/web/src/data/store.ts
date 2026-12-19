// UI-only state: which dialog is open, toasts, and small persisted preferences.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export type Dialog =
  | null
  | { kind: 'new-session'; nodeId?: string }
  | { kind: 'add-account'; nodeId?: string }
  | { kind: 'shortcuts' }
  /** Add a secret (no name) or replace one. The value lives only in the dialog, never here. */
  | { kind: 'vault-secret'; name?: string; note?: string; agents?: boolean }
  /** Reveal one secret's value on a deliberate click; the value lives only in the dialog. */
  | { kind: 'vault-reveal'; name: string }
  | { kind: 'confirm'; title: string; body: string; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<unknown> | void };

export type ToastTone = 'ok' | 'warn' | 'err' | 'info';
export interface Toast { id: number; tone: ToastTone; title: string; body?: string }

interface UiState { dialog: Dialog; toasts: Toast[] }

let state: UiState = { dialog: null, toasts: [] };
const listeners = new Set<() => void>();
const set = (patch: Partial<UiState>) => { state = { ...state, ...patch }; for (const l of listeners) l(); };
let nextToast = 1;

export const ui = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  get: () => state,
  open(dialog: Dialog) { set({ dialog }); },
  close() { set({ dialog: null }); },
  toast(tone: ToastTone, title: string, body?: string, ms = 5200) {
    const id = nextToast++;
    set({ toasts: [...state.toasts.slice(-3), { id, tone, title, body }] });
    setTimeout(() => ui.dismiss(id), ms);
  },
  dismiss(id: number) { set({ toasts: state.toasts.filter((t) => t.id !== id) }); },
};

export function useUi(): UiState {
  return useSyncExternalStore(ui.subscribe, ui.get);
}

/** State this browser alone remembers (a layout, the sound). What every device should share: `useSaved` (saved.ts). */
export function useLocal<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const raw = localStorage.getItem(`fleet.${key}`); return raw === null ? initial : (JSON.parse(raw) as T); } catch { return initial; }
  });
  useEffect(() => { try { localStorage.setItem(`fleet.${key}`, JSON.stringify(v)); } catch { /* private mode */ } }, [key, v]);
  return [v, setV];
}

/** The page is being reloaded or closed: requests it cuts short fail, though what they carried may have arrived. */
let leaving = false;
if (typeof window !== 'undefined') {
  for (const e of ['beforeunload', 'pagehide']) window.addEventListener(e, () => { leaving = true; });
  window.addEventListener('pageshow', () => { leaving = false; });
}

/**
 * What is being written in a prompt box, kept in this browser so a reload into a new release does not lose it. Written
 * as it changes, not in an effect: a box cleared as its text is sent stays cleared even if the owner leaves the page at
 * once. `putBack` is for a send that failed: the text returns unless newer words are there or the page is leaving.
 */
export function useDraft(box: string): [string, (next: string | ((now: string) => string)) => void, (sent: string) => void] {
  const key = `fleet.draft.${box}`;
  const now = useRef<string | null>(null);
  const stored = () => { try { return localStorage.getItem(key) ?? ''; } catch { return now.current ?? ''; } };
  const [text, setText] = useState(stored);
  now.current ??= text;
  const set = (next: string | ((now: string) => string)) => {
    const v = typeof next === 'function' ? next(stored()) : next;
    now.current = v;
    try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch { /* private mode */ }
    setText(v);
  };
  return [text, set, (sent) => { if (!leaving) set((t) => t || sent); }];
}
