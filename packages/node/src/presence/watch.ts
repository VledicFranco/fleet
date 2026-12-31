// Goes by the readings that say what sessions take (resources/), so the system is asked once for both, and tells the hub how the
// computer stands: whole, once each hub took this node in, and then as it changes. Nothing is queued for a hub that is away: what
// it hears next is how things stand then, and it works out the difference itself (hub presence/).
import path from 'node:path';
import { programKey, type PresenceMessage } from '@fleet/protocol';
import { mb, type MachineUse, type ProcUse, type ReadingListener } from '../resources/index.ts';
import { now } from '../util.ts';
import { readPresence, type ReadPresence } from './file.ts';
import { next, NOTHING, type Stand } from './rules.ts';

const PRESENCE_FILE = 'presence.json';

/** What makes a message news: neither when it was read nor how much is free, which changes at every reading. */
const facts = ({ at: _at, freeMb: _free, ...said }: PresenceMessage): string => JSON.stringify(said);

export class PresenceWatch implements ReadingListener {
  private readonly file: string;
  /** The owner's file, as the reading under way found it. */
  private found: ReadPresence = { file: null };
  private stand: Stand = NOTHING;
  /** How it stands, as last worked out; null until the first reading. */
  private last: PresenceMessage | null = null;
  /** What the log said last of why nothing can be told, or undefined. */
  private logged: string | undefined;

  /** `send` reaches the hub only while it hears this node (link/outbox.ts drops the rest). */
  constructor(dataDir: string, private readonly send: (m: PresenceMessage) => void) { this.file = path.join(dataDir, PRESENCE_FILE); }

  begin(): boolean {
    this.found = readPresence(this.file);
    return Boolean(this.found.file?.programs.length);
  }

  read(table: ReadonlyMap<number, ProcUse> | null, machine: MachineUse): void {
    const { file, mistake, why } = this.found;
    const seen = { at: now(), freeMb: Math.max(0, mb(machine.totalBytes - machine.memBytes)) };
    const running = new Set([...(table?.values() ?? [])].flatMap((p) => (p.name ? [programKey(p.name)] : [])));
    // At least this node itself runs: a system that names nobody has not answered, and nothing ended for that.
    const nameless = Boolean(file?.programs.length) && !running.size;
    this.log(nameless ? 'this computer\'s system names no program that runs' : why);
    if (nameless) return;
    if (mistake) { this.tell({ t: 'presence', ...seen, watching: true, programs: [], mistake }); return; }
    this.stand = file ? next(this.stand, file, { ...seen, running, totalMb: mb(machine.totalBytes), ms: performance.now() }) : NOTHING;
    this.tell({ t: 'presence', ...seen, watching: file !== null, programs: [...this.stand.programs.values()].map(({ name, since }) => ({ name, since })), low: file ? this.stand.low : null });
  }

  /** Less memory is free than the owner wants, as was last told: then Fleet starts no claude only to read a figure (ADR-047). */
  get short(): boolean { return Boolean(this.last?.low); }

  /** The hub took this node in: it hears how the computer stands, once a reading was taken. */
  say(): void { if (this.last) this.send(this.last); }

  private tell(m: PresenceMessage): void {
    const news = !this.last || facts(m) !== facts(this.last);
    this.last = m;
    if (news) this.send(m);
  }

  private log(why: string | undefined): void {
    if (why && why !== this.logged) console.error(`[fleet-node] what the owner uses this computer for is not told: ${why}`);
    this.logged = why;
  }
}
