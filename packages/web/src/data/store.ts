// UI-only state: which dialog is open, toasts, and small persisted preferences.
import { useEffect, useState, useSyncExternalStore } from 'react';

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

/** State persisted in localStorage (sensible defaults that remember the last choice). */
export function useLocal<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const raw = localStorage.getItem(`fleet.${key}`); return raw === null ? initial : (JSON.parse(raw) as T); } catch { return initial; }
  });
  useEffect(() => { try { localStorage.setItem(`fleet.${key}`, JSON.stringify(v)); } catch { /* private mode */ } }, [key, v]);
  return [v, setV];
}

const RECENT_KEY = 'fleet.recentCwds';
export function recentCwds(nodeId: string): string[] {
  try { return ((JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}') as Record<string, string[]>)[nodeId] ?? []).slice(0, 6); } catch { return []; }
}
export function rememberCwd(nodeId: string, cwd: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}') as Record<string, string[]>;
    all[nodeId] = [cwd, ...(all[nodeId] ?? []).filter((c) => c !== cwd)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(all));
  } catch { /* private mode */ }
}
