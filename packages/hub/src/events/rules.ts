// What an outside event may hold once it is inside, and who may decide it (ADR-020 §2, §4, §6), pure. The words are
// someone else's: nothing invisible and nothing shaped like a secret is kept, the summary is one line, and the payload is
// kept whole or not at all.
import crypto from 'node:crypto';
import { redact } from '@fleet/memory';
import { EVENT_LIMITS, visible, type Actor, type NewOutsideEvent, type OutsideEvent } from '@fleet/protocol';
import type { KeptEvent } from '../store/index.ts';

/** A payload nested deeper than this is cut there: no reader needs it, and it could exhaust the stack. */
export const MAX_DEPTH = 32;
const REDACTED = '[redacted]';

const clean = (s: string): string => redact(visible(s)).text;
/** Control characters, line ends and runs of spaces as one space, and only then cleaned: a space can complete the shape of a secret. */
const oneLine = (s: string): string => clean(visible(s).replace(/[\s\p{Cc}]+/gu, ' ').trim());

/** Cut to size, and saying so, without leaving half of a character. */
function cut(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…`;
}

/** A field whose name says its value is a secret (`password`, `access_token`, `apiKey`), by the memory's own rule for «password: …». */
function namesSecret(key: string): boolean {
  const apart = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');
  return [key, apart].some((k) => redact(`${k}: 000000`).redacted > 0);
}

/** A JSON value with every text in it cleaned, its field names included. */
export function cleanJson(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return clean(v);
  if (v === null || typeof v !== 'object') return v;
  if (depth >= MAX_DEPTH) return '[too deep]';
  if (Array.isArray(v)) return v.map((x) => cleanJson(x, depth + 1));
  // fromEntries makes each name the object's own, `__proto__` too.
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), (typeof x === 'string' || typeof x === 'number') && namesSecret(k) ? REDACTED : cleanJson(x, depth + 1)]));
}

/** A kind as it is kept: one shaped like a secret is `event`, also one a source has put in small letters. */
const kindKept = (kind: string): string => ([kind, kind.toUpperCase()].every((k) => clean(k) === k) ? kind : 'event');

/** The source's own domain as it is kept. */
export const domainKept = (domain: string | undefined): string | undefined => (domain ? cut(oneLine(domain), EVENT_LIMITS.domain) : undefined);

/** The key as it is kept: one that cleaning would change is kept as its digest, so two events never become one. */
export const keyKept = (key: string): string => (oneLine(key) === key ? key : `sha256:${crypto.createHash('sha256').update(key).digest('hex')}`);

/** What the hub keeps of an event from `source`, whose domain is the source's own. `now` is when it arrived. */
export function keptOf(source: string, domain: string | undefined, e: NewOutsideEvent, now: string): KeptEvent {
  const happened = e.at === undefined ? NaN : Date.parse(e.at);
  const payload = e.payload === undefined ? null : JSON.stringify(cleanJson(e.payload));
  const payloadBytes = payload === null ? 0 : Buffer.byteLength(payload);
  const kind = kindKept(e.kind);
  return {
    source, key: keyKept(e.key), kind, ...(domain ? { domain: domainKept(domain) } : {}),
    at: Number.isNaN(happened) ? now : new Date(happened).toISOString(), receivedAt: now,
    summary: cut(oneLine(e.summary), EVENT_LIMITS.summary) || kind,
    payload: payloadBytes > EVENT_LIMITS.payload ? null : payload, payloadBytes,
  };
}

/** Whether one more may wait: `bySource` counts what each source brought and still waits. */
export function isFull(bySource: ReadonlyMap<string, { brought: number }>, source: string): boolean {
  const all = [...bySource.values()].reduce((n, x) => n + x.brought, 0);
  return all >= EVENT_LIMITS.waiting || (bySource.get(source)?.brought ?? 0) >= EVENT_LIMITS.waitingPerSource;
}

/** What the owner decided only the owner changes, as a human typing wins. */
export const mayDecide = (actor: Actor, e: Pick<OutsideEvent, 'decided'>): boolean => actor === 'human' || e.decided?.by !== 'human';
