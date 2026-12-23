// Plain-words formatting the views share: relative and clock times, short paths, names. Pure functions.
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { LEFT_OVER, ROOM_OPENS, roomKind, type RoomKind } from '@fleet/protocol/browser';

export function relTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = Math.round((Date.now() - t) / 1000);
  const abs = Math.abs(d);
  if (abs < 5) return 'just now';
  const unit = abs < 60 ? `${abs}s` : abs < 3600 ? `${Math.round(abs / 60)}m` : abs < 86400 ? `${Math.round(abs / 3600)}h` : `${Math.round(abs / 86400)}d`;
  return d >= 0 ? `${unit} ago` : `in ${unit}`;
}

export function clockTime(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleTimeString();
}

/** `/Users/me/Repositories/x` -> `~/Repositories/x` (best effort: any home folder's prefix, a Windows computer's too). */
export function shortPath(p: string): string {
  return p.replace(/^(?:\/(?:Users|home)\/[^/]+|[A-Za-z]:[\\/]Users[\\/][^\\/]+)/, '~');
}
export function baseName(p: string): string {
  const windows = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(p);
  return p.replace(windows ? /[\\/]+$/ : /\/+$/, '').split(windows ? /[\\/]/ : '/').pop() || p;
}

/** The folder a session's row and card show: its repository when it runs in a worktree of its own (N-7), whose folder
 *  name would only repeat the session's name. */
export function sessionFolder(s: Pick<SessionInfo, 'cwd' | 'worktree'>): string {
  return baseName(s.worktree?.repo ?? s.cwd);
}

const DAY_MS = 86_400_000;
const dayOf = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** A moment or a whole day (`2026-12-25`) as the owner would say it, in the time zone they are in: «14:30», «tomorrow», «Fri 18:00», «3 Jan». */
export function whenText(v: string, now = new Date(), locale?: string): string {
  const day = isDay(v);
  const d = new Date(day ? `${v}T00:00:00` : v); // a day has no zone: it is that day wherever the owner is
  if (Number.isNaN(d.getTime())) return v;
  const away = dayOf(d) - dayOf(now);
  const time = day ? '' : timeOfDay(v, locale);
  const which = away === 0 ? (day ? 'today' : '') : away === 1 ? 'tomorrow' : away === -1 ? 'yesterday'
    : Math.abs(away) < 7 ? d.toLocaleDateString(locale, { weekday: 'short' })
      : d.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  return [which, time].filter(Boolean).join(' ');
}

/** A moment, a stretch of one day, or one that ends on another, which is then named: «10:00–9:00» reads as nothing. */
export function spanText(at: string | undefined, until: string | undefined, now = new Date(), locale?: string): string {
  if (!at) return until ? `by ${whenText(until, now, locale)}` : '';
  const from = whenText(at, now, locale);
  if (!until || until === at) return from;
  if (!isDay(at) && !isDay(until) && new Date(at).toDateString() === new Date(until).toDateString()) return `${from}–${timeOfDay(until, locale)}`;
  return `${from} – ${whenText(until, now, locale)}`;
}

export const timeOfDay = (iso: string, locale?: string): string => new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

/** Memory (1 MB is 1024 x 1024 bytes, as a computer reports it): «312 MB», «1.2 GB». */
export const memText = (mb: number): string => (Math.round(mb) < 1000 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`);
/** CPU in % of one core. */
export const cpuText = (pct: number): string => `${Math.round(pct)}%`;
/** How much of a limit is taken, for where a name needs the room: «49% full». Rounded down: 100% only once it is. */
export const fullText = (mb: number, limitMb: number): string => `${Math.floor((mb / limitMb) * 100)}% full`;

const ROOM: Record<RoomKind, string> = {
  reached: 'its sessions take more than your limit', held: 'what just started, or a short check of Fleet\'s own, holds the rest of your limit for now',
  unreadable: 'your limit cannot be read', unmeasured: 'what its sessions take could not be read',
};
/** Why a computer starts no new worker, for the owner; of a limit written wrong, the node's words on what is wrong with it too. A refusal of no known kind passes through. */
export function roomText(refusal: string): string {
  const kind = roomKind(refusal);
  if (refusal.startsWith(`${ROOM_OPENS.reached}: ${LEFT_OVER}`)) return 'a check of Fleet\'s own there did not end, and with it its sessions take more than your limit. Restart that computer to end it';
  return kind === null ? refusal : kind === 'unreadable' ? `${ROOM[kind]}${refusal.slice(ROOM_OPENS[kind].length)}` : ROOM[kind];
}

export function accountLabel(a: AccountInfo | undefined, fallback: string): string {
  return a ? a.name : fallback;
}

const isId = ([k, v]: [string, unknown]): boolean => /(^id|Ids?)$/.test(k) || (typeof v === 'string' && /^[0-9a-f-]{12,}$/.test(v));

/** What an event holds, in one line: up to four of it, what can be read before the ids. */
export function compactData(data: Record<string, unknown>): string {
  const parts: string[] = [];
  const all = Object.entries(data);
  for (const [k, v] of [...all.filter((x) => !isId(x)), ...all.filter(isId)]) {
    if (v === null || v === undefined || v === '') continue;
    let s = typeof v === 'string' ? v : JSON.stringify(v);
    if (s.length > 80) s = `${s.slice(0, 77)}…`;
    parts.push(`${k}=${s}`);
    if (parts.length >= 4) break;
  }
  return parts.join(' · ');
}
