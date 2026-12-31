// Which account a session moves to when its own runs out (RFC §4.6, P-5): a ready account on the same node, not
// depleted, with the most headroom (lowest week %, then lowest 5-hour %), the name breaking ties. Unknown usage, and a
// figure whose window is over since, counts as half used. One read as used up last, whose window may still run, comes after
// every other: it is ready only by a guessed hour (`usageSpent`), and a session sent there may stop at once. Pure.
import { usageNow, usageSpent, type AccountInfo } from '@fleet/protocol';

export function pickAccount(accounts: Iterable<AccountInfo>, nodeId: string, exclude: string[] = [], now = Date.now()): AccountInfo | null {
  const score = (a: AccountInfo) => { const u = usageNow(a, now); return [Number(usageSpent(a, now)), u.week ?? 50, u.fiveHours ?? 50]; };
  const c = [...accounts]
    .filter((a) => a.nodeId === nodeId && a.status === 'ready' && !exclude.includes(a.id) && (!a.depletedUntil || Date.parse(a.depletedUntil) <= now))
    .sort((a, b) => { const [ae, aw, as] = score(a), [be, bw, bs] = score(b); return ae - be || aw - bw || as - bs || a.name.localeCompare(b.name); });
  return c[0] ?? null;
}
