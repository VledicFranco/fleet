// UI-only state: which dialog is open, toasts, small persisted preferences, and what is written in each prompt box.
import { useEffect, useState, useSyncExternalStore } from 'react';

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

/**
 * What is being written in one prompt box, kept in this browser so a reload into a new release does not lose it, and one for
 * whoever draws the box: the dock and her panel have the same. Stored as it changes, not in an effect: a box cleared as its
 * text is sent stays cleared even if the owner leaves the page at once.
 */
class Draft {
  private readonly drawn = new Set<() => void>();
  /** Null while nobody draws it: what is stored counts then (another tab may have written there since). */
  private text: string | null = null;
  /** The words in it that came back because nothing says that they arrived (sent.ts), as they were sent: each for as long as the box begins with them. Not kept: a page opened anew has the words alone. */
  private returned: ReadonlyArray<{ text: string; at: number }> = [];
  constructor(private readonly key: string) {}

  private stored(): string { try { return localStorage.getItem(this.key) ?? ''; } catch { return ''; } }
  get = (): string => this.text ?? this.stored();
  subscribe = (fn: () => void): (() => void) => {
    this.text = this.get();
    this.drawn.add(fn);
    return () => { this.drawn.delete(fn); if (!this.drawn.size) this.text = null; };
  };
  set = (next: string | ((now: string) => string)): void => {
    const v = typeof next === 'function' ? next(this.get()) : next;
    if (this.drawn.size) this.text = v;
    let from = 0;
    this.returned = this.returned.filter((r) => { const stands = v.startsWith(r.text, from); if (stands) from += r.text.length + 1; return stands; });
    try { if (v) localStorage.setItem(this.key, v); else localStorage.removeItem(this.key); } catch { /* private mode */ }
    for (const fn of this.drawn) fn();
  };
  /** Words that were not taken return, before what is in the box by then. */
  putBack = (sent: string): void => { this.set((t) => (t ? `${sent}\n${t}` : sent)); };
  /** Words of which nothing says that they arrived return, behind those sent before them (`at`) that did too. */
  giveBack = (text: string, at: number): void => {
    const t = this.get(), before = this.returned.filter((r) => r.at < at), lead = before.map((r) => r.text).join('\n');
    const behind = before.length > 0 && (t === lead || t.startsWith(`${lead}\n`)), rest = behind ? t.slice(lead.length + 1) : t;
    this.returned = [...before, { text, at }, ...this.returned.filter((r) => r.at >= at)];
    this.set([...(behind ? [lead] : []), text, ...(rest ? [rest] : [])].join('\n'));
  };
  /** They were read after all: they go again, unless they were changed, and what was written around them stays. */
  takeOut = (text: string, at: number): void => {
    const i = this.returned.findIndex((r) => r.at === at && r.text === text);
    if (i < 0) return;
    const from = this.returned.slice(0, i).reduce((n, r) => n + r.text.length + 1, 0), end = from + text.length;
    this.returned = this.returned.filter((_, k) => k !== i);
    this.set((t) => (!t.startsWith(text, from) || (end < t.length && t[end] !== '\n') ? t : [t.slice(0, Math.max(0, from - 1)), t.slice(end + 1)].filter(Boolean).join('\n')));
  };
  /** Whether it begins with words of which nothing says that they arrived. */
  unsure = (): boolean => this.returned.length > 0 && this.get().startsWith(this.returned[0].text);
}
const drafts = new Map<string, Draft>();

export function draftOf(box: string): Draft {
  let draft = drafts.get(box);
  if (!draft) drafts.set(box, draft = new Draft(`fleet.draft.${box}`));
  return draft;
}

/** The draft of one box: its text, how to change it, how to put back what was not taken, and whether it begins with words of which nothing says that they arrived. */
export function useDraft(box: string): [string, Draft['set'], Draft['putBack'], boolean] {
  const draft = draftOf(box);
  return [useSyncExternalStore(draft.subscribe, draft.get), draft.set, draft.putBack, useSyncExternalStore(draft.subscribe, draft.unsure)];
}
