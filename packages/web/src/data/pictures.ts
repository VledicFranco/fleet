// The pictures that wait beside the words in a session's prompt box (ADR-044). Each goes to the session's computer as it is added, one after
// another, and the message then names those it has: a large one takes its time while the owner still writes, and what is sent again never carries
// them twice. What is there already is kept in this browser with a small picture of it, as the words are, so that a page opened anew has them;
// of one that was still on its way it has that small picture alone, and says so: the message must not go without it unseen.
import { useSyncExternalStore } from 'react';
import { NO_PICTURE, PICTURE_MAX, PICTURE_TOO_LARGE, PICTURES_MAX, pictureType, TOO_MANY_PICTURES } from '@fleet/protocol/browser';
import { api, errorText, unanswered } from './api.ts';
import { isThere, sleep, TICK_MS } from './reach.ts';

/** One that is on the session's computer: its id there, and a small picture of it for the page ('' where none could be drawn). */
export interface Attached { id: string; thumb: string }
/** One beside the words. `again`: it can be tried again as it is; `why`: what went wrong with it; `lost`: it was not there yet as this page was opened anew, which has no more of it than its small picture. */
export interface Waiting { key: number; thumb: string; id?: string; why?: string; again?: () => void; lost?: true }
/** Whether it is neither there nor on its way: the message waits for what the owner does about it. */
export const isStuck = (p: Waiting): boolean => p.why !== undefined || p.lost === true;
/** `note`: what went wrong with none of these: one more than a message can carry, or why the ones that are back were not taken. */
export interface Tray { pictures: readonly Waiting[]; note: string | null }

/** The least a box shows of one, on a screen of two points a pixel. */
const THUMB_PX = 144;
/** A picture that nothing was heard of for so long is tried again; so often in all while the hub was there, before the owner is asked to. */
const GIVEN_UP_MS = 120_000, TRIES = 3, PAUSE_MS = 1500;
const NONE: Tray = { pictures: [], note: null };
const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** What is kept of one, without an `id` of one that can still get there. */
type Kept = Omit<Attached, 'id'> & { id?: string };
const isKept = (v: Partial<Kept> | null): v is Kept => typeof v?.thumb === 'string' && (v.id === undefined || typeof v.id === 'string');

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
  private last: Promise<void> = Promise.resolve();
  private keys = 0;
  private readonly key: string;

  constructor(private readonly session: string) {
    this.key = `fleet.pictures.${session}`;
    try {
      const v = JSON.parse(localStorage.getItem(this.key) ?? '[]') as unknown;
      if (Array.isArray(v)) this.now = { ...NONE, pictures: v.filter(isKept).map(({ id, thumb }) => ({ key: ++this.keys, thumb, ...(id === undefined ? { lost: true } : { id }) })) };
    } catch { /* what cannot be read is none */ }
  }

  get = (): Tray => this.now;
  subscribe = (fn: () => void): (() => void) => { this.drawn.add(fn); return () => { this.drawn.delete(fn); }; };

  /** `refused`: why this session takes none, said in the place of adding them. Each takes the place of one that was lost, while there is any. */
  add = (files: readonly Blob[], refused: string | null = null): void => {
    const room = PICTURES_MAX - this.now.pictures.filter((p) => !p.lost).length, took = refused ? [] : files.slice(0, room);
    const items = took.map((): Waiting => ({ key: ++this.keys, thumb: '' })), next = [...items];
    const pictures = this.now.pictures.map((p) => (p.lost && next.shift()) || p);
    this.set({ pictures: [...pictures, ...next], note: refused ? sentence(refused) : files.length > room ? sentence(TOO_MANY_PICTURES) : null });
    took.forEach((f, i) => this.line(items[i].key, f));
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

  /** One at a time, in the order they were added. */
  private line(key: number, file: Blob): void { this.last = this.last.then(() => this.send(key, file)); }

  private async send(key: number, file: Blob): Promise<void> {
    const is = () => this.now.pictures.some((p) => p.key === key), fail = (why: string, again?: () => void) => this.change(key, { why: sentence(why), again });
    if (!is()) return;
    if (file.size > PICTURE_MAX) return fail(PICTURE_TOO_LARGE);
    const again = () => { this.change(key, { why: undefined, again: undefined }); this.line(key, file); };
    let data = '';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!pictureType(bytes)) return fail(NO_PICTURE);
      this.change(key, { thumb: await thumbOf(file) });
      data = base64(bytes);
    } catch { return fail('this image could not be read'); }
    for (let tries = 1; is();) {
      if (!isThere()) { await sleep(TICK_MS); continue; } // it goes on by itself once the hub is back
      const cut = new AbortController(), t = setTimeout(() => cut.abort(), GIVEN_UP_MS), gone = this.subscribe(() => { if (!is()) cut.abort(); });
      try {
        const { id } = await api<{ id: string }>('POST', `/api/sessions/${encodeURIComponent(this.session)}/pictures`, { data }, cut.signal);
        // The same one twice in a message is one.
        return this.now.pictures.some((p) => p.id === id) ? this.remove(key) : this.change(key, { id });
      } catch (e) {
        if (!unanswered(e)) return fail(errorText(e), again);
      } finally { clearTimeout(t); gone(); }
      await sleep(PAUSE_MS * tries);
      // The hub went meanwhile: that says nothing of this picture. One that takes too long does: behind a large one on a slow line the hub only seems gone.
      if (!isThere() && !cut.signal.aborted) tries = 1; else if (++tries > TRIES) return fail('it did not reach the session\'s computer', again);
    }
  }

  private change(key: number, to: Partial<Waiting>): void { this.set({ ...this.now, pictures: this.now.pictures.map((p) => (p.key === key ? { ...p, ...to } : p)) }); }
  private set(to: Tray): void {
    this.now = to;
    // (Not one that can never go, which the owner was told: one that is no image, or too large.)
    const kept = to.pictures.filter((p) => p.why === undefined || p.again).map(({ id, thumb }): Kept => ({ id, thumb }));
    try { if (kept.length) localStorage.setItem(this.key, JSON.stringify(kept)); else localStorage.removeItem(this.key); } catch { /* private mode */ }
    for (const fn of [...this.drawn]) fn();
  }
}

const trays = new Map<string, PictureTray>();
export function trayOf(session: string): PictureTray {
  let tray = trays.get(session);
  if (!tray) trays.set(session, tray = new PictureTray(session));
  return tray;
}
export const useTray = (session: string): Tray => { const t = trayOf(session); return useSyncExternalStore(t.subscribe, t.get); };
