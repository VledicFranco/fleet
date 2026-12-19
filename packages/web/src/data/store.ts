// UI-only state: which dialog is open, toasts, and small persisted preferences.
import { useEffect, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';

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

/**
 * State kept in this browser alone (a layout, the sound, a draft), so a reload into a new release keeps it. Back at its
 * initial value, nothing is stored. A component whose key can change is remounted with it (React's `key`). What every
 * device should share goes through `useSaved` (saved.ts).
 */
export function useLocal<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [v, setV] = useState<T>(() => {
    try { const raw = localStorage.getItem(`fleet.${key}`); return raw === null ? initial : (JSON.parse(raw) as T); } catch { return initial; }
  });
  const first = useRef(initial);
  useEffect(() => {
    try { if (v === first.current) localStorage.removeItem(`fleet.${key}`); else localStorage.setItem(`fleet.${key}`, JSON.stringify(v)); } catch { /* private mode */ }
  }, [key, v]);
  return [v, setV];
}
