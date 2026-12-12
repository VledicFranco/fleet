// Which account a session moves to when its own runs out (RFC §4.6, P-5): a ready account on the same node, not
// depleted, with the most headroom (lowest week %, then lowest 5-hour %), the name breaking ties. Unknown usage
// counts as half used. Pure.
import type { AccountInfo } from '@fleet/protocol';

export function pickAccount(accounts: Iterable<AccountInfo>, nodeId: string, exclude: string[] = [], now = Date.now()): AccountInfo | null {
  const score = (a: AccountInfo) => [a.usage?.weekPct ?? 50, a.usage?.sessionPct ?? 50];
  const c = [...accounts]
    .filter((a) => a.nodeId === nodeId && a.status === 'ready' && !exclude.includes(a.id) && (!a.depletedUntil || Date.parse(a.depletedUntil) <= now))
    .sort((a, b) => { const [aw, as] = score(a), [bw, bs] = score(b); return aw - bw || as - bs || a.name.localeCompare(b.name); });
  return c[0] ?? null;
}
