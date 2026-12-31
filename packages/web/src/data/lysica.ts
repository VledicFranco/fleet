// The browser's port to Lysica (ADR-005, ADR-008): her status and the hub keeper's, waking her now, the owner's drive switch, whether she is told of workers that stand still and how the owner wants them managed, her conversation (her
// session's events; what is said to her goes by sent.ts), her studio's pictures, speech for her replies, transcription of the owner's
// voice, and the art manifest of each look (static files the hub serves under /<look>/: /lysica/, /aurora/). Who she is
// (her name, her look, the persona chosen) is persona.ts. Views never fetch; they call these.
import type { EndedWork, FleetEvent, PreferenceOffer, SessionInfo, WorkersPage } from '@fleet/protocol';
import { give } from './answer.ts';
import { api, ApiError, get, post } from './api.ts';

/** What the hub's keeper is doing about her (ADR-008): awake, waking her now, or waiting for something (reason). */
export interface KeeperStatus { enabled: boolean; state: 'awake' | 'waking' | 'waiting' | 'asleep'; reason: string | null; lastError: string | null; nextTryAt: string | null }
export interface LysicaStatus { name: string; session: SessionInfo | null;
  /** The look she wears (the folder of her pictures), and the persona the owner chose (null: nobody yet). */
  look: string; chosen: string | null; driveAll: boolean; gemini: boolean; voice: string; keeper: KeeperStatus;
  /** The owner put her to sleep and has not woken her. */
  asleep: boolean;
  /** Her sessions no longer used (never revived): not her, even while one is still being stopped. */
  retired: string[];
  /** Every online computer has reported its sessions ("start her afresh" waits for it). */
  allReported: boolean;
  /** Her newest answer in words, however long ago: a busy fleet pushes it out of the events the page holds. A hub of an older release says nothing of it. */
  lastReply?: Reply | null;
  /** What she said of work of hers that ended, to each note on it, while the owner has seen it on no device (A-25): the oldest first, in whichever session she said it. A hub of an older release says nothing of it. */
  endedWork?: EndedWork[] }
export interface Reply { id: number; at: string; text: string }
export interface Picture { id: string; url: string; mime: string; kind: string; prompt: string | null; parent: string | null; createdAt: string; markdown: string }

/** A look's art (built by scripts/looks/build.py into packages/web/assets/<look>/manifest.json). */
export interface MoodFrames { base: string; blink?: string; talk?: string }
export interface StickerInfo { id: string; file: string; caption: string; tags?: string[]; witch?: boolean }
export interface LysicaManifest {
  /** Where its files are served (/<look>/): set by the page when it reads the manifest, not in the file. */
  base: string;
  avatar: { size: number; moods: Record<string, MoodFrames>; animated?: Record<string, string> };
  stickers: StickerInfo[];
  animated?: StickerInfo[];
  hero?: string;
  profile?: string;
  tray?: string;
}

const enc = encodeURIComponent;

/** The most a picture may take to go up: half a minute, and what it takes at half a megabit a second (500 bits a ms), a third larger as text. */
const uploadMs = (bytes: number): number => 30_000 + (bytes * 4 / 3) * 8 / 500;

/** A Blob as base64 (no data: prefix). */
function base64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error ?? new Error('could not read the file'));
    r.readAsDataURL(b);
  });
}

const manifests = new Map<string, Promise<LysicaManifest | null>>();

export const lysicaApi = {
  status: () => get<LysicaStatus>('/api/lysica'),
  /** Ask the keeper to wake her now (also after the owner put her to sleep), skipping its back-off; 409 says why not. */
  wake: () => post<SessionInfo>('/api/lysica', {}),
  /** The owner's "start her afresh": a new conversation; the current one is retired, not deleted. */
  startFresh: () => post<SessionInfo>('/api/lysica', { fresh: true }),
  /** The owner's off switch: she stops and stays down until woken. */
  sleep: () => post<KeeperStatus>('/api/lysica/sleep', {}),
  /** The owner is writing or speaking to her on this page now (lysica/writing.ts). Sent again by itself: its 401 asks for no new cookie. */
  writing: () => api('POST', '/api/lysica/writing', {}, undefined, true),
  setDrive: (drive: boolean) => post<{ driveAll: boolean }>('/api/lysica/drive', { drive }),
  workers: () => get<WorkersPage>('/api/idle/page'),
  tellHer: (on: boolean) => api<WorkersPage>('PUT', '/api/idle/switch', { on }),
  /** One in the owner's own words, or in the place of another: it counts at once. */
  prefer: (text: string, replaces?: number) => post<WorkersPage>('/api/idle/preferences', { text, ...(replaces === undefined ? {} : { replaces }) }),
  takeBack: (id: number) => post<WorkersPage>(`/api/idle/preferences/${id}/take-back`, {}),
  /** The owner's tap on one that waits: it counts from now on, or «Not now». With what they read of it: the hub refuses it where it reads otherwise by now. */
  settleOffer: ({ id, text, instead }: Pick<PreferenceOffer, 'id' | 'text' | 'instead'>, count: boolean) => post<WorkersPage>(`/api/idle/offers/${enc(id)}`, { count, text, ...(instead === undefined ? {} : { instead }) }),
  trust: (sessionId: string) => give(`/api/sessions/${enc(sessionId)}/trust`),
  interrupt: (sessionId: string) => post(`/api/sessions/${enc(sessionId)}/interrupt`),
  events: (sessionId: string, limit = 400, signal?: AbortSignal) => get<{ events: FleetEvent[] }>(`/api/sessions/${enc(sessionId)}/events?limit=${limit}`, signal).then((r) => r.events),
  pictures: (limit = 48) => get<{ items: Picture[] }>(`/api/lysica/media?limit=${limit}`).then((r) => r.items),
  paint: (prompt: string, aspectRatio?: string) => post<Picture>('/api/lysica/images', { prompt, aspectRatio }),
  /** Given up in time, for what is sent to her waits for it: a request that nobody answers would hold that back for good. */
  async upload(file: Blob, name?: string): Promise<Picture> {
    const body = { mimeType: file.type, data: await base64(file), name }, cut = new AbortController(), t = setTimeout(() => cut.abort(), uploadMs(file.size));
    try { return await api<Picture>('POST', '/api/lysica/media', body, cut.signal); } catch (e) { throw cut.signal.aborted ? new Error('It did not get there in time: the connection is slow, or gone.') : e; } finally { clearTimeout(t); }
  },
  async transcribe(audio: Blob): Promise<string> {
    return (await post<{ text: string }>('/api/lysica/transcribe', { mimeType: audio.type, audio: await base64(audio) })).text;
  },
  /** Her voice for one piece of text, as WAV bytes. */
  async speech(text: string): Promise<ArrayBuffer> {
    const res = await fetch('/api/lysica/speech', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(res.status, body.error ?? `${res.status} ${res.statusText}`, body);
    }
    return res.arrayBuffer();
  },
  /** A look's art manifest, fetched once; null when that art was not built into this hub's web UI. */
  manifest(look = 'lysica'): Promise<LysicaManifest | null> {
    const base = `/${enc(look)}/`;
    let m = manifests.get(base);
    if (!m) {
      m = fetch(`${base}manifest.json`, { credentials: 'same-origin' })
        .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<Omit<LysicaManifest, 'base'>>) : null))
        .then((j) => (j ? { ...j, base } : null))
        .catch(() => null);
      manifests.set(base, m);
    }
    return m;
  },
};
