// Whether an account has only enough left for what cannot wait: what Fleet asks of a turn of hers that nobody waits for is held back then
// (ADR-038 (7): the note about workers that stand still). Its two numbers stand here and nowhere else.
import { usageNow, type AccountInfo } from '@fleet/protocol';

/** From here on, in % of its 5-hour and its weekly limit. */
const LOW = { session: 80, week: 90 } as const;

/** Whether an account has only enough left for what cannot wait. What is not known, or was read of a window that is over, holds nothing back: held back she takes no turn, and nobody reads it anew. */
export function runsLow(a: AccountInfo | undefined, now: number): boolean {
  const u = a && usageNow(a, now);
  return (u?.fiveHours ?? 0) >= LOW.session || (u?.week ?? 0) >= LOW.week;
}
