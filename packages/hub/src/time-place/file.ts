// The file that holds the owner's time zone, schedules, place and weather thresholds: `<data>/time-place.json`. It is read
// again whenever it is needed, so an edit needs no restart. A mistake in it stops the clock and the weather, which bring
// nothing until it is right, and nothing else: the workstreams that come back (reminders/) go by the zone the owner's page last
// said meanwhile. What is said of a mistake goes to the log and to Lysica as Fleet's own words, so it quotes nothing of the
// file: the place is in there. Its shape is @fleet/protocol's `TimePlace`.
import fs from 'node:fs';
import path from 'node:path';
import { TimePlace } from '@fleet/protocol';
import { readChecked } from '../json.ts';

export const TIME_PLACE_FILE = 'time-place.json';

/** `plans` null with no `problem`: there is no file. `written`: when the file was last changed. */
export interface ReadTimePlace { plans: TimePlace | null; written: number; problem?: string }

export class TimePlaceFile {
  private said: string | undefined;

  constructor(private readonly file: string) {}

  read(): ReadTimePlace {
    const read = this.look();
    if (read.problem && read.problem !== this.said) console.error(`[fleet-hub] no schedule and no weather until the file is right: ${read.problem}`);
    this.said = read.problem;
    return read;
  }

  private look(): ReadTimePlace {
    const name = path.basename(this.file);
    try {
      const written = fs.statSync(this.file).mtimeMs;
      const read = readChecked(fs.readFileSync(this.file, 'utf8'), TimePlace);
      if ('value' in read) return { plans: read.value, written };
      const [first, ...more] = read.problems;
      return { plans: null, written, problem: `${name}:${first.line}: ${first.plain}${more.length ? ` (and ${more.length} more)` : ''}` };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return { plans: null, written: 0, ...(code === 'ENOENT' ? {} : { problem: `${name} cannot be read (${code ?? 'unknown error'})` }) };
    }
  }
}
