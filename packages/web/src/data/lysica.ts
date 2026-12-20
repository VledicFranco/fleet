// The browser's port to Lysica (ADR-005, ADR-008): her status and the hub keeper's, waking her now, the owner's drive switch, talking to her (her
// session's prompt and events routes), her studio's pictures, speech for her replies, transcription of the owner's
// voice, and her art manifest (static files the hub serves under /lysica/). Views never fetch; they call these.
import type { FleetEvent, RpcResults, SessionInfo } from '@fleet/protocol';
import { ApiError, get, post } from './api.ts';

/** What the hub's keeper is doing about her (ADR-008): awake, waking her now, or waiting for something (reason). */
export interface KeeperStatus { enabled: boolean; state: 'awake' | 'waking' | 'waiting' | 'asleep'; reason: string | null; lastError: string | null; nextTryAt: string | null }
export interface LysicaStatus { name: string; session: SessionInfo | null; driveAll: boolean; gemini: boolean; voice: string; keeper: KeeperStatus;
  /** The owner put her to sleep and has not woken her. */
  asleep: boolean;
  /** Her sessions no longer used (never revived): not her, even while one is still being stopped. */
  retired: string[];
  /** Every online computer has reported its sessions ("start her afresh" waits for it). */
  allReported: boolean;
  /** Her newest answer in words, however long ago: a busy fleet pushes it out of the events the page holds. A hub of an older release says nothing of it. */
  lastReply?: Reply | null }
export interface Reply { id: number; at: string; text: string }
export interface Picture { id: string; url: string; mime: string; kind: string; prompt: string | null; parent: string | null; createdAt: string; markdown: string }

/** Her art (built by scripts/lysica/build.py into packages/web/assets/lysica/manifest.json). */
export interface MoodFrames { base: string; blink?: string; talk?: string }
export interface StickerInfo { id: string; file: string; caption: string; tags?: string[]; witch?: boolean }
export interface LysicaManifest {
  avatar: { size: number; moods: Record<string, MoodFrames>; animated?: Record<string, string> };
  stickers: StickerInfo[];
  animated?: StickerInfo[];
  hero?: string;
  profile?: string;
  tray?: string;
}

const enc = encodeURIComponent;
export const ART_BASE = '/lysica/';

/** A Blob as base64 (no data: prefix). */
function base64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error ?? new Error('could not read the file'));
    r.readAsDataURL(b);
  });
}

let manifestOnce: Promise<LysicaManifest | null> | null = null;

export const lysicaApi = {
  status: () => get<LysicaStatus>('/api/lysica'),
  /** Ask the keeper to wake her now (also after the owner put her to sleep), skipping its back-off; 409 says why not. */
  wake: () => post<SessionInfo>('/api/lysica', {}),
  /** The owner's "start her afresh": a new conversation; the current one is retired, not deleted. */
  startFresh: () => post<SessionInfo>('/api/lysica', { fresh: true }),
  /** The owner's off switch: she stops and stays down until woken. */
  sleep: () => post<KeeperStatus>('/api/lysica/sleep', {}),
  setDrive: (drive: boolean) => post<{ driveAll: boolean }>('/api/lysica/drive', { drive }),
  say: (sessionId: string, text: string) => post<RpcResults['session.submit']>(`/api/sessions/${enc(sessionId)}/prompt`, { text }),
  trust: (sessionId: string) => post(`/api/sessions/${enc(sessionId)}/trust`),
  interrupt: (sessionId: string) => post(`/api/sessions/${enc(sessionId)}/interrupt`),
  events: (sessionId: string, limit = 400, signal?: AbortSignal) => get<{ events: FleetEvent[] }>(`/api/sessions/${enc(sessionId)}/events?limit=${limit}`, signal).then((r) => r.events),
  pictures: (limit = 48) => get<{ items: Picture[] }>(`/api/lysica/media?limit=${limit}`).then((r) => r.items),
  paint: (prompt: string, aspectRatio?: string) => post<Picture>('/api/lysica/images', { prompt, aspectRatio }),
  async upload(file: Blob, name?: string): Promise<Picture> {
    return post<Picture>('/api/lysica/media', { mimeType: file.type, data: await base64(file), name });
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
  /** Her art manifest, fetched once; null when the art was not built into this hub's web UI. */
  manifest(): Promise<LysicaManifest | null> {
    manifestOnce ??= fetch(`${ART_BASE}manifest.json`, { credentials: 'same-origin' })
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<LysicaManifest>) : null))
      .catch(() => null);
    return manifestOnce;
  },
};
