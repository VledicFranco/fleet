// UI-only state: which dialog is open, toasts, small persisted preferences, and what is written in each prompt box.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ApiError } from './api.ts';

export type Dialog =
  | null
  /** `profile`: the browser it starts with, to log in there. */
  | { kind: 'new-session'; nodeId?: string; profile?: string }
  | { kind: 'add-account'; nodeId?: string }
  | { kind: 'shortcuts' }
  /** Add a secret (no name) or replace one. The value lives only in the dialog, never here. */
  | { kind: 'vault-secret'; name?: string; note?: string; agents?: boolean }
  /** Reveal one secret's value on a deliberate click; the value lives only in the dialog. */
  | { kind: 'vault-reveal'; name: string }
  /** The commander's personas: choose one, make one (`edit: 'new'`) or change a saved one (`edit: its id`). */
  | { kind: 'personas'; edit?: string }
  | { kind: 'confirm'; title: string; body: string; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<unknown> | void };

export type ToastTone = 'ok' | 'warn' | 'err' | 'info';
export interface Toast { id: number; tone: ToastTone; title: string; body?: string; /** Takes back what it tells of. */ undo?: () => Promise<unknown>; /** It takes the place of one with the same key. */ key?: string; /** Goes to it. */ open?: () => void }

interface UiState { dialog: Dialog; toasts: Toast[] }

let state: UiState = { dialog: null, toasts: [] };
const listeners = new Set<() => void>();
const set = (patch: Partial<UiState>) => { state = { ...state, ...patch }; for (const l of listeners) l(); };
let nextToast = 1;
/** A letter's reading time: 200 words a minute, slow enough for a path. */
const READ_MS = 60;
function add(t: Omit<Toast, 'id'>, ms: number): void {
  const id = nextToast++;
  // Said again, it stands there once: a pile of the same would lie over what it is about.
  const others = state.toasts.filter((x) => (x.undo || x.title !== t.title || x.body !== t.body) && (t.key === undefined || x.key !== t.key));
  set({ toasts: [...others.slice(-3), { id, ...t }] });
  setTimeout(() => ui.dismiss(id), ms);
}

export const ui = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  get: () => state,
  open(dialog: Dialog) { set({ dialog }); },
  close() { set({ dialog: null }); },
  /** It stays as long as it takes to read; what went wrong stays longer, for there is something to do. */
  toast(tone: ToastTone, title: string, body?: string, key?: string) {
    add({ tone, title, body, key }, Math.min(30_000, Math.max(tone === 'err' ? 12_000 : 5200, (title.length + (body?.length ?? 0)) * READ_MS)));
  },
  /** Something was done that can be taken back, while the toast stands. */
  undoable(title: string, undo: () => Promise<unknown>) { add({ tone: 'ok', title, undo }, 8000); },
  /** Something is there now that the owner asked for and did not wait for: they go to it if they want to. */
  made(title: string, open: () => void) { add({ tone: 'ok', title, open }, 12_000); },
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
 * What is being written in one prompt box, kept in this browser so a reload into a new release does not lose it, and one for
 * whoever draws the box: the dock and her panel have the same. Stored as it changes, not in an effect: a box cleared as its
 * text is sent stays cleared even if the owner leaves the page at once.
 */
class Draft {
  private readonly drawn = new Set<() => void>();
  /** Null while nobody draws it: what is stored counts then (another tab may have written there since). */
  private text: string | null = null;
  private pending: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly key: string) {}

  private stored(): string { try { return localStorage.getItem(this.key) ?? ''; } catch { return ''; } }
  get = (): string => this.text ?? this.stored();
  subscribe = (fn: () => void): (() => void) => {
    this.text = this.get();
    this.drawn.add(fn);
    return () => { this.drawn.delete(fn); if (!this.drawn.size) this.text = null; };
  };
  set = (next: string | ((now: string) => string)): void => {
    clearTimeout(this.pending);
    const v = typeof next === 'function' ? next(this.get()) : next;
    if (this.drawn.size) this.text = v;
    try { if (v) localStorage.setItem(this.key, v); else localStorage.removeItem(this.key); } catch { /* private mode */ }
    for (const fn of this.drawn) fn();
  };
  /**
   * For a send that failed: the text returns, before what is in the box by then. Refused by the hub, at once; without an
   * answer, after a moment that a page being reloaded never reaches (losing the text is safer than sending it twice), and
   * not at all if the owner wrote or sent something meanwhile.
   */
  putBack = (sent: string, e: unknown): void => {
    const back = () => this.set((t) => (t ? `${sent}\n${t}` : sent));
    if (e instanceof ApiError) back(); else this.pending = setTimeout(back, PUT_BACK_MS);
  };
}
const drafts = new Map<string, Draft>();

export function draftOf(box: string): Draft {
  let draft = drafts.get(box);
  if (!draft) drafts.set(box, draft = new Draft(`fleet.draft.${box}`));
  return draft;
}

/** The draft of one box: its text, how to change it, and how to put back what was not taken. */
export function useDraft(box: string): [string, Draft['set'], Draft['putBack']] {
  const draft = draftOf(box);
  return [useSyncExternalStore(draft.subscribe, draft.get), draft.set, draft.putBack];
}
