// The pictures that wait beside the words in a session's prompt box (ADR-044). Each goes to the session's computer as it is added, one after
// another, and the message then names those it has: a large one takes its time while the owner still writes, and what is sent again never carries
// them twice. What is there already is kept in this browser with a small picture of it, as the words are, so that a page opened anew has them;
// of one that was still on its way it has that small picture alone, and says so: the message must not go without it unseen. So it holds the message
// until that very image is added again, or the owner takes it out; nothing else that is added, or taken out, or refused, stands for it.
import { useSyncExternalStore } from 'react';
import { NO_PICTURE, NOT_BACK_YET, PICTURE_MAX, PICTURE_TOO_LARGE, PICTURES_MAX, pictureType, TOO_MANY_PICTURES } from '@fleet/protocol/browser';
import { api, errorText, unanswered } from './api.ts';
import { isThere, sleep, TICK_MS } from './reach.ts';
import { sumBegins, sumOf } from './sum.ts';

/** One that is on the session's computer: its id there, and a small picture of it for the page ('' where none could be drawn). */
export interface Attached { id: string; thumb: string }
/**
 * One beside the words. `again`: it can be tried again as it is; `why`: what went wrong with it; `lost`: it was not there yet as this page was opened anew, which has no more of it than its
 * small picture and which one it was (`sum`, of its length alone until it was read); `back`: it was lost, and is added again.
 */
export interface Waiting { key: number; thumb: string; sum?: string; id?: string; why?: string; again?: () => void; lost?: true; back?: true }
/** Whether it is neither there nor on its way: the message waits for what the owner does about it. */
export const isStuck = (p: Waiting): boolean => p.why !== undefined || p.lost === true;
/** `note`: what went wrong with none of these: one more than a message can carry, or why the ones that are back were not taken. */
export interface Tray { pictures: readonly Waiting[]; note: string | null }

/** The least a box shows of one, on a screen of two points a pixel. */
const THUMB_PX = 144;
/** A picture that nothing was heard of for so long is tried again; so often in all while the hub was there, before the owner is asked to. */
const GIVEN_UP_MS = 120_000, TRIES = 3, PAUSE_MS = 1500;
const NONE: Tray = { pictures: [], note: null }, UNREAD = 'this image could not be read';
const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** What is kept of one: with an `id` it is there, with `why` it can never go, and with neither it could still get there. */
type Kept = Pick<Waiting, 'thumb' | 'sum' | 'id' | 'why'>;
const isKept = (v: Partial<Kept> | null): v is Kept => typeof v?.thumb === 'string' && [v.sum, v.id, v.why].every((x) => x === undefined || typeof x === 'string');
/** What cannot be read is none. */
const keptIn = (stored: string | null): Kept[] => { try { const v = JSON.parse(stored ?? '[]') as unknown; return Array.isArray(v) ? v.filter(isKept) : []; } catch { return []; } };

function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
/** A small one of it, cut to a square. Throws when the browser cannot read it: then Claude Code could not either. */
async function thumbOf(file: Blob): Promise<string> {
  if (typeof Image === 'undefined') return '';
  const url = URL.createObjectURL(file), img = new Image(), canvas = document.createElement('canvas');
  try {
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    canvas.width = canvas.height = THUMB_PX;
    const to = canvas.getContext('2d');
    if (!to || !side) return '';
    to.fillStyle = '#fff';
    to.fillRect(0, 0, THUMB_PX, THUMB_PX);
    to.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, THUMB_PX, THUMB_PX);
    return canvas.toDataURL('image/jpeg', 0.7);
  } finally { URL.revokeObjectURL(url); }
}

class PictureTray {
  private now: Tray = NONE;
  private readonly drawn = new Set<() => void>();
  /** Which are looked at, and which are sent: each one after another. */
  private looks: Promise<void> = Promise.resolve();
  private last: Promise<void> = Promise.resolve();
  private keys = 0;
  private readonly key: string;

  constructor(private readonly session: string) {
    this.key = `fleet.pictures.${session}`;
    let stored: string | null = null;
    try { stored = localStorage.getItem(this.key); } catch { /* private mode */ }
    this.now = { ...NONE, pictures: keptIn(stored).map(({ thumb, sum, id, why }) => ({ key: ++this.keys, thumb, sum, ...(id !== undefined ? { id } : why !== undefined ? { why } : { lost: true }) })) };
    window.addEventListener('storage', this.elsewhere);
  }

  get = (): Tray => this.now;
  subscribe = (fn: () => void): (() => void) => { this.drawn.add(fn); return () => { this.drawn.delete(fn); }; };

  /** `refused`: why this session takes none, said in the place of adding them. Those that were lost take no room: each may be among these. */
  add = (files: readonly Blob[], refused: string | null = null): void => {
    const room = PICTURES_MAX - this.now.pictures.filter((p) => !p.lost).length, took = refused ? [] : files.slice(0, room);
    const items = took.map((f): Waiting => ({ key: ++this.keys, thumb: '', sum: sumBegins(f.size) }));
    this.set({ pictures: [...this.now.pictures, ...items], note: refused ? sentence(refused) : files.length > room ? sentence(TOO_MANY_PICTURES) : null });
    took.forEach((f, i) => this.begin(items[i].key, f));
  };

  remove = (key: number): void => { this.set({ pictures: this.now.pictures.filter((p) => p.key !== key), note: null }); };

  /** Those that are there, for the message they go with: they wait here no more. */
  take = (): Attached[] => {
    const all = this.now.pictures.flatMap((p) => (p.id ? [{ id: p.id, thumb: p.thumb }] : []));
    this.set(NONE);
    return all;
  };

  /** Those of a message that was not taken are back, before any added since. */
  putBack = (pictures: readonly Attached[], note: string | null): void => {
    const others = this.now.pictures.filter((p) => !pictures.some((b) => b.id === p.id));
    this.set({ pictures: [...pictures.map((p) => ({ key: ++this.keys, ...p })), ...others], note });
  };

  /** Another tab of this browser has the same box, and may still send what is lost here: once it is there, it is here too. That tab has written it down. */
  private elsewhere = (e: StorageEvent): void => {
    if (e.key !== this.key) return;
    const there = keptIn(e.newValue).filter((k) => k.id !== undefined), was = this.now.pictures;
    const pictures = was.map((p): Waiting => { const k = p.lost && p.sum && there.find((x) => x.sum?.startsWith(p.sum!)); return k ? { key: p.key, ...k } : p; });
    if (pictures.some((p, i) => p !== was[i])) this.show({ ...this.now, pictures });
  };

  private begin(key: number, file: Blob): void { this.looks = this.looks.then(() => this.look(key, file)); this.line(key, file, this.looks); }

  /** Which image it is, whether Claude Code can read it, and a small picture of it: as it is added, not at its turn, for a page opened anew before that has nothing else of it. */
  private async look(key: number, file: Blob): Promise<void> {
    if (!this.now.pictures.some((p) => p.key === key)) return;
    if (file.size > PICTURE_MAX) return this.fail(key, PICTURE_TOO_LARGE);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!pictureType(bytes)) return this.fail(key, NO_PICTURE);
      this.know(key, sumOf(bytes));
      this.change(key, { thumb: await thumbOf(file) });
    } catch { this.fail(key, UNREAD, () => this.begin(key, file)); }
  }

  /** It is one that was lost, and takes its place; or one that is here already, for the same one twice in a message is one: that one is tried again, where it can be. */
  private know(key: number, sum: string): void {
    const { pictures } = this.now, me = pictures.find((p) => p.key === key);
    if (!me) return;
    const twin = pictures.find((p) => p !== me && !p.lost && p.sum === sum);
    const lost = pictures.find((p) => p.lost && p.sum === sum) ?? (twin ? undefined : pictures.find((p) => p.lost && p.sum && sum.startsWith(p.sum)));
    const now = twin ? [] : [{ ...me, sum, ...(lost ? { thumb: lost.thumb, back: true as const } : {}) }];
    this.set({ ...this.now, pictures: pictures.flatMap((p) => (p === (lost ?? me) ? now : p === me ? [] : [p])) });
    twin?.again?.();
  }

  /** One at a time, in the order they were added. */
  private line(key: number, file: Blob, looked?: Promise<void>): void { this.last = this.last.then(() => looked).then(() => this.send(key, file)); }

  private async send(key: number, file: Blob): Promise<void> {
    const is = () => this.now.pictures.some((p) => p.key === key && p.why === undefined);
    if (!is()) return;
    const again = () => this.line(key, file);
    let data = '';
    try { data = base64(new Uint8Array(await file.arrayBuffer())); } catch { return this.fail(key, UNREAD, again); }
    for (let tries = 1, waits = false; is();) {
      if (!isThere()) { await sleep(TICK_MS); continue; } // it goes on by itself once the hub is back
      const cut = new AbortController(), t = setTimeout(() => cut.abort(), GIVEN_UP_MS), gone = this.subscribe(() => { if (!is()) cut.abort(); });
      try {
        const { id } = await api<{ id: string }>('POST', `/api/sessions/${encodeURIComponent(this.session)}/pictures`, { data }, cut.signal);
        // The same as one that is back from a message, of which this page has its id alone.
        return this.now.pictures.some((p) => p.id === id) ? this.set({ ...this.now, pictures: this.now.pictures.filter((p) => p.key !== key) }) : this.change(key, { id });
      } catch (e) {
        if (!unanswered(e)) return this.fail(key, errorText(e), again);
        waits = errorText(e) === NOT_BACK_YET;
      } finally { clearTimeout(t); gone(); }
      await sleep(PAUSE_MS * tries);
      // The hub went meanwhile, or is back before the session's computer is: that says nothing of this picture. One that takes too long does: behind a large one on a slow line the hub only seems gone.
      if (waits || (!isThere() && !cut.signal.aborted)) tries = 1; else if (++tries > TRIES) return this.fail(key, 'it did not reach the session\'s computer', again);
    }
  }

  private change(key: number, to: Partial<Waiting>): void { this.set({ ...this.now, pictures: this.now.pictures.map((p) => (p.key === key ? { ...p, ...to } : p)) }); }
  /** `again`: what may help yet. Without it that image never goes; a page that is left while it reads one cannot read it either, and must not say so of it. */
  private fail(key: number, why: string, again?: () => void): void {
    this.change(key, { why: sentence(why), again: again && (() => { this.change(key, { why: undefined, again: undefined }); again(); }) });
  }
  private set(to: Tray): void {
    const kept = to.pictures.map(({ thumb, sum, id, why, again }): Kept => ({ thumb, sum, id, why: again ? undefined : why }));
    try { if (kept.length) localStorage.setItem(this.key, JSON.stringify(kept)); else localStorage.removeItem(this.key); } catch { /* private mode */ }
    this.show(to);
  }
  private show(to: Tray): void { this.now = to; for (const fn of [...this.drawn]) fn(); }
}

const trays = new Map<string, PictureTray>();
export function trayOf(session: string): PictureTray {
  let tray = trays.get(session);
  if (!tray) trays.set(session, tray = new PictureTray(session));
  return tray;
}
export const useTray = (session: string): Tray => { const t = trayOf(session); return useSyncExternalStore(t.subscribe, t.get); };
