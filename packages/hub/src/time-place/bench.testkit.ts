// What the tests of the clock and the weather share: a hub's data folder with the owner's file in it, the event desk on it,
// a clock the test moves, and a restart that leaves nothing behind but the folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NewFleetEvent } from '@fleet/protocol';
import { EventDesk, type EventSource } from '../events/index.ts';
import type { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { TIME_PLACE_FILE, TimePlaceFile } from './index.ts';

export const at = (iso: string): number => Date.parse(iso);

export function bench<S extends EventSource>(start: string, make: (file: TimePlaceFile, db: Db, now: () => number) => S) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-time-place-'));
  const file = path.join(dir, TIME_PLACE_FILE);
  const clock = { now: at(start) };
  const log: NewFleetEvent[] = [];
  const boot = () => {
    const db = new Db(dir);
    const hub = { db, handingOver: false, event: (e: NewFleetEvent) => { log.push(e); }, audit: () => {} };
    const source = make(new TimePlaceFile(file), db, () => clock.now);
    return { db, source, desk: new EventDesk(hub as unknown as Hub, [source], { now: () => new Date(clock.now) }) };
  };
  let up: ReturnType<typeof boot> | null = boot();
  const hub = () => up!;
  return {
    dir, clock, log, hub,
    /** Writes the owner's file, at the time the test's clock says. */
    write(v: unknown) {
      fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v));
      fs.utimesSync(file, clock.now / 1000, clock.now / 1000);
    },
    remove: () => fs.rmSync(file),
    down() { up?.desk.standby(); up?.db.close(); up = null; },
    up() { this.down(); up = boot(); up.desk.serve(); },
    /** Every event kept so far, whole, the oldest first. */
    events: () => hub().desk.list().events.map((e) => hub().desk.get(e.id)),
    end() { this.down(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
