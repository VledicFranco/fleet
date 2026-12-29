// The pictures that wait beside the words in a session's prompt box (ADR-044). Each goes to the session's computer as it is added, one after
// another, and the message then names those it has: a large one takes its time while the owner still writes, and what is sent again never carries
// them twice. What is there already is kept in this browser with a small picture of it, as the words are, so that a page opened anew has them.
import { useSyncExternalStore } from 'react';
import { NO_PICTURE, PICTURE_MAX, PICTURE_TOO_LARGE, PICTURES_MAX, pictureType, TOO_MANY_PICTURES } from '@fleet/protocol/browser';
import { api, errorText, unanswered } from './api.ts';

/** One that is on the session's computer: its id there, and a small picture of it for the page ('' where none could be drawn). */
export interface Attached { id: string; thumb: string }
/** One beside the words. `again`: it can be tried again as it is; `why`: what went wrong with it. */
export interface Waiting { key: number; thumb: string; id?: string; why?: string; again?: () => void }
/** `note`: what went wrong with none of these: one more than a message can carry, or why the ones that are back were not taken. */
export interface Tray { pictures: readonly Waiting[]; note: string | null }

/** The least a box shows of one, on a screen of two points a pixel. */
const THUMB_PX = 144;
/** A picture that nothing was heard of for so long is tried again; so often in all, before the owner is asked to. */
const GIVEN_UP_MS = 120_000, TRIES = 3, PAUSE_MS = 1500;
const NONE: Tray = { pictures: [], note: null };
const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const isPicture = (v: Partial<Attached> | null): v is Attached => typeof v?.id === 'string' && typeof v.thumb === 'string';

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
      if (Array.isArray(v)) this.now = { ...NONE, pictures: v.filter(isPicture).map(({ id, thumb }) => ({ key: ++this.keys, id, thumb })) };
    } catch { /* what cannot be read is none */ }
  }

  get = (): Tray => this.now;
  subscribe = (fn: () => void): (() => void) => { this.drawn.add(fn); return () => { this.drawn.delete(fn); }; };

  /** `refused`: why this session takes none, said in the place of adding them. */
  add = (files: readonly Blob[], refused: string | null = null): void => {
    const room = PICTURES_MAX - this.now.pictures.length, took = refused ? [] : files.slice(0, room);
    const items = took.map(() => ({ key: ++this.keys, thumb: '' }));
    this.set({ pictures: [...this.now.pictures, ...items], note: refused ? sentence(refused) : files.length > room ? sentence(TOO_MANY_PICTURES) : null });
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
    let data = '';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!pictureType(bytes)) return fail(NO_PICTURE);
      this.change(key, { thumb: await thumbOf(file) });
      data = base64(bytes);
    } catch { return fail('this image could not be read'); }
    for (let tries = 1; is(); tries++) {
      const cut = new AbortController(), t = setTimeout(() => cut.abort(), GIVEN_UP_MS), gone = this.subscribe(() => { if (!is()) cut.abort(); });
      try {
        const { id } = await api<{ id: string }>('POST', `/api/sessions/${encodeURIComponent(this.session)}/pictures`, { data }, cut.signal);
        // The same one twice in a message is one.
        return this.now.pictures.some((p) => p.id === id) ? this.remove(key) : this.change(key, { id });
      } catch (e) {
        if (!unanswered(e) || tries >= TRIES) return fail(unanswered(e) ? 'it did not reach the session\'s computer' : errorText(e), () => { this.change(key, { why: undefined, again: undefined }); this.line(key, file); });
      } finally { clearTimeout(t); gone(); }
      await new Promise((r) => setTimeout(r, PAUSE_MS * tries));
    }
  }

  private change(key: number, to: Partial<Waiting>): void { this.set({ ...this.now, pictures: this.now.pictures.map((p) => (p.key === key ? { ...p, ...to } : p)) }); }
  private set(to: Tray): void {
    this.now = to;
    const there = to.pictures.flatMap((p) => (p.id ? [{ id: p.id, thumb: p.thumb }] : []));
    try { if (there.length) localStorage.setItem(this.key, JSON.stringify(there)); else localStorage.removeItem(this.key); } catch { /* private mode */ }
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
