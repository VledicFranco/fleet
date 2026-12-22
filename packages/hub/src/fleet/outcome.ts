// How an act went that is audited before it runs (an answer, keys, a handoff): the record says that it was tried, and whoever
// counts what was done (measure/) asks here to be told whether it went through. The record itself stays as it was written.
import type { FleetEvent } from '@fleet/protocol';

const waiting = new WeakMap<FleetEvent, (done: boolean) => void>();

/** Tells `then` once how the act of this record went. To be asked for as the record is heard, before the act runs. */
export const onOutcome = (record: FleetEvent, then: (done: boolean) => void): void => { waiting.set(record, then); };

/** Runs what `record` was written for: refused or failed, it was not done. */
export async function outcome<T>(record: FleetEvent, run: () => Promise<T>): Promise<T> {
  let done = false;
  try { const r = await run(); done = true; return r; } finally { waiting.get(record)?.(done); }
}
