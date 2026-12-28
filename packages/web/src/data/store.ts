// UI-only state: which dialog is open, toasts, small persisted preferences, and what is written in each prompt box.
import { useEffect, useState, useSyncExternalStore } from 'react';

export type Dialog =
  | null
  /** `profile`: the browser it starts with, to log in there. `join`: the session whose browser it starts in (W-2). */
  | { kind: 'new-session'; nodeId?: string; profile?: string; join?: string }
  | { kind: 'add-account'; nodeId?: string }
  | { kind: 'shortcuts' }
  /** Add a secret (no name) or replace one. The value lives only in the dialog, never here. */
  | { kind: 'vault-secret'; name?: string; note?: string; agents?: boolean }
  /** Reveal one secret's value on a deliberate click; the value lives only in the dialog. */
  | { kind: 'vault-reveal'; name: string }
  /** The commander's personas: choose one, make one (`edit: 'new'`) or change a saved one (`edit: its id`). */
  | { kind: 'personas'; edit?: string }
  /** What the commander is looking at: her browser, over her page (browser/Pane.tsx draws it). */
  | { kind: 'her-browser' }
  | { kind: 'confirm'; title: string; body: string; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<unknown> | void };

export type ToastTone = 'ok' | 'warn' | 'err' | 'info';
export interface Toast { id: number; tone: ToastTone; title: string; body?: string; /** Takes back what it tells of. */ undo?: () => Promise<unknown>; /** It takes the place of one with the same key. */ key?: string; /** It waits for who looks away, as what went wrong does. */ waits?: true; /** Goes to it. */ open?: () => void }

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
  // What went wrong, or leads to what the owner waited for, has its time while the page is looked at, all of it anew each time they come back: what was said
  // behind their back is read then. Any other tells of a moment, or takes back what just happened (the hub does so for a minute): that is over by then.
  const waits = t.tone === 'err' || t.tone === 'warn' || t.waits || t.open !== undefined, till = Date.now() + ms;
  let timer: ReturnType<typeof setTimeout>;
  const over = () => document.removeEventListener('visibilitychange', run);
  const run = () => {
    if (!state.toasts.some((x) => x.id === id)) return over();
    clearTimeout(timer);
    if (!waits || document.visibilityState !== 'hidden') timer = setTimeout(() => { over(); ui.dismiss(id); }, waits ? ms : till - Date.now());
  };
  document.addEventListener('visibilitychange', run);
  run();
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
  /** What the owner had before them went by itself: why, also for who looks again only later. `unsay`: it is back, and that is no longer so. */
  went(title: string, body: string, key: string) { add({ tone: 'info', title, body, key, waits: true }, Math.max(8000, (title.length + body.length) * READ_MS)); },
  unsay(key: string) { set({ toasts: state.toasts.filter((t) => t.key !== key) }); },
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

/** Words in a box that came back. `why` they did, said under it for as long as they stand there (kit WhyBack); null: nobody can tell whether they arrived (sent.ts). */
export interface Returned { text: string; why: string | null }
const NONE: readonly Returned[] = [];

/**
 * What is being written in one prompt box, kept in this browser so a reload into a new release does not lose it, and one for
 * whoever draws the box. Stored as it changes, not in an effect: a box cleared as its
 * text is sent stays cleared even if the owner leaves the page at once.
 */
class Draft {
  private readonly drawn = new Set<() => void>();
  /** Null while nobody draws it: what is stored counts then (another tab may have written there since). */
  private text: string | null = null;
  private returned: readonly Returned[] = [];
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
  /** Words that were sent return, before what is in the box by then and behind those sent before them that are back too. */
  putBack = (sent: string, why: string | null): void => {
    const t = this.get(), lead = this.returned.map((r) => r.text).join('\n'), it = { text: sent, why };
    const behind = this.returned.length > 0 && (t === lead || t.startsWith(`${lead}\n`)), rest = behind ? t.slice(lead.length + 1) : t;
    this.returned = behind ? [...this.returned, it] : [it, ...this.returned];
    this.set([...(behind ? [lead] : []), sent, ...(rest ? [rest] : [])].join('\n'));
  };
  /** The words in it that came back, in the order they were sent: each for as long as the box begins with them. Not kept: a page opened anew has the words alone. */
  back = (): readonly Returned[] => (this.returned.length && this.get().startsWith(this.returned[0].text) ? this.returned : NONE);
}
const drafts = new Map<string, Draft>();

export function draftOf(box: string): Draft {
  let draft = drafts.get(box);
  if (!draft) drafts.set(box, draft = new Draft(`fleet.draft.${box}`));
  return draft;
}

/** The draft of one box: its text, how to change it, how to put back what was not taken, and the words that are back in it, with why. */
export function useDraft(box: string): [string, Draft['set'], Draft['putBack'], readonly Returned[]] {
  const draft = draftOf(box);
  return [useSyncExternalStore(draft.subscribe, draft.get), draft.set, draft.putBack, useSyncExternalStore(draft.subscribe, draft.back)];
}
