// UI-only state: which dialog is open, toasts, and small persisted preferences.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ApiError } from './api.ts';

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

/** A request the network cut short may have arrived, and a page being reloaded cuts its own: wait this long to undo. */
const PUT_BACK_MS = 3000;

/**
 * What is being written in a prompt box, kept in this browser so a reload into a new release does not lose it. Written
 * as it changes, not in an effect: a box cleared as its text is sent stays cleared even if the owner leaves the page at
 * once. `putBack` is for a send that failed: the text returns, unless newer words are there. Refused by the hub, at
 * once; without an answer, after a moment that a page being reloaded never reaches (losing the text is safer than
 * sending it twice), and not at all if the owner wrote or sent something meanwhile.
 */
export function useDraft(box: string): [string, (next: string | ((now: string) => string)) => void, (sent: string, e: unknown) => void] {
  const key = `fleet.draft.${box}`;
  const stored = () => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
  const [text, setText] = useState(stored);
  const now = useRef(text);
  const mounted = useRef(false);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const set = (next: string | ((now: string) => string)) => {
    clearTimeout(pending.current);
    // The box on screen counts; once it is gone, what is stored (the owner may have written there since).
    const v = typeof next === 'function' ? next(mounted.current ? now.current : stored()) : next;
    now.current = v;
    try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch { /* private mode */ }
    setText(v);
  };
  const putBack = (sent: string, e: unknown) => {
    const back = () => set((t) => t || sent);
    if (e instanceof ApiError) back(); else pending.current = setTimeout(back, PUT_BACK_MS);
  };
  return [text, set, putBack];
}
