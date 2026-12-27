// Usage observations -> protocol Usage records (RFC §4.6). Sources: statusline JSON, /usage probe.
import type { Usage } from '@fleet/protocol';
import type { ParsedUsage } from './classify.ts';

const iso = (epochSec: unknown): string | null => (typeof epochSec === 'number' && epochSec > 0 ? new Date(epochSec * 1000).toISOString() : null);

/** From the statusline JSON's `rate_limits` (absent until the first API response; may lack five_hour). */
export function usageFromStatusline(j: Record<string, unknown>, now = new Date()): Usage | null {
  const rl = j.rate_limits as { five_hour?: { used_percentage?: number; resets_at?: number }; seven_day?: { used_percentage?: number; resets_at?: number } } | undefined;
  if (!rl || (!rl.five_hour && !rl.seven_day)) return null;
  const u: Usage = { observedAt: now.toISOString(), source: 'statusline' };
  if (rl.seven_day?.used_percentage != null) { u.weekPct = rl.seven_day.used_percentage; u.weekResetsAt = iso(rl.seven_day.resets_at); }
  if (rl.five_hour?.used_percentage != null) { u.sessionPct = rl.five_hour.used_percentage; u.sessionResetsAt = iso(rl.five_hour.resets_at); }
  return u;
}

export function usageFromProbe(p: ParsedUsage, now = new Date()): Usage {
  return {
    observedAt: now.toISOString(),
    source: 'probe',
    weekPct: p.weekPct,
    weekResetsText: p.weekResetsText,
    sessionPct: p.sessionPct,
    sessionResetsText: p.sessionResetsText,
  };
}

/**
 * Merge a new observation over an old one, keeping fields the new source didn't report. Not those of a window that was over by
 * then: its figure is no longer true, and its reset time would make the new figure of a probe, which reads none, look over. Nor five hours that a probe, which
 * reads the whole panel, no longer finds there, unless their end is known and still to come: each reading would make the old figure look new, for good.
 */
export function mergeUsage(old: Usage | null | undefined, next: Usage): Usage {
  if (!old) return next;
  const out: Usage = { ...old, observedAt: next.observedAt, source: next.source }, over = (resets?: string | null) => Date.parse(resets ?? '') <= Date.parse(next.observedAt);
  if (over(old.weekResetsAt)) { delete out.weekPct; delete out.weekResetsAt; delete out.weekResetsText; }
  const gone = next.source === 'probe' && next.sessionPct == null && !(Date.parse(old.sessionResetsAt ?? '') > Date.parse(next.observedAt));
  if (gone || over(old.sessionResetsAt)) { delete out.sessionPct; delete out.sessionResetsAt; delete out.sessionResetsText; }
  for (const [k, v] of Object.entries(next)) if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
  return out;
}

export function isExhausted(u: Usage | null | undefined): boolean {
  return !!u && ((u.weekPct ?? 0) >= 100 || (u.sessionPct ?? 0) >= 100);
}

/** Best-effort depletion end: statusline epoch if known, else a conservative default. */
export function depletedUntil(u: Usage | null | undefined, now = new Date(), fallbackMs = 60 * 60 * 1000): string {
  const cands = [u?.sessionPct != null && u.sessionPct >= 100 ? u.sessionResetsAt : null, u?.weekPct != null && u.weekPct >= 100 ? u.weekResetsAt : null]
    .filter((x): x is string => typeof x === 'string');
  if (cands.length) return cands.sort().at(-1)!;
  return new Date(now.getTime() + fallbackMs).toISOString();
}
