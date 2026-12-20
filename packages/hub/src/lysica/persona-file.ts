// The owner's persona file (V-10): one JSON file, the only home of what they configured about Lysica. It is read whenever
// her charter, name or voice is needed (no watcher: the keeper's next step sees an edit and refreshes her between turns).
// A file that cannot be used never stops the hub nor resets her: the last persona read stays, across hub restarts too (the
// state lysica.persona, ADR-016), and the owner is told once (an event, the log, and GET /api/lysica/persona). Every change
// of who she is is audited with what it replaced: the owner's by PUT as theirs, an edit of the file as the system's.
import fs from 'node:fs';
import path from 'node:path';
import type { Actor, Persona } from '@fleet/protocol';
import type { Db, FeatureState } from '../store/index.ts';
import { fitting, foreignKeys, parsePersona, PersonaRefused, voiceDoubt } from './persona.ts';

const MAX_BYTES = 64 * 1024;
/** The one key of the state `lysica.persona`. */
const LAST = 'last';

/** The last persona read, as the release that read it stored it (another may accept only part of it: `fitting`), and
 *  whether the file could not be used since (the owner is told when it starts, not at every restart). */
interface Kept { persona: Persona; unusable: boolean }
const kept = (v: unknown): Kept => {
  const o = v as { persona?: unknown; unusable?: unknown } | null;
  if (!o?.persona || typeof o.persona !== 'object') throw new Error('not a kept persona');
  return { persona: o.persona, unusable: o.unusable === true };
};
const same = (a: Persona, b: Persona): boolean => a.name === b.name && a.identity === b.identity && a.style === b.style && a.voice === b.voice;

/** What it needs of the hub: its state, whether it still may write it, and where an act is recorded. */
export interface PersonaHub {
  readonly db: Pick<Db, 'state'>;
  readonly handingOver: boolean;
  audit(actor: Actor, action: string, refs: { sessionId?: string | null }, data: Record<string, unknown>): void;
  event(e: { kind: string; actor: 'system'; data: Record<string, unknown> }): unknown;
}

export class PersonaFile {
  private readonly last: FeatureState<Kept>;
  private logged: string | null = null;

  constructor(private readonly file: string, private readonly hub: PersonaHub, private readonly log: (line: string) => void = (l) => console.error(`[fleet-hub] ${l}`)) {
    this.last = hub.db.state('lysica.persona', kept);
  }

  /** What the owner set ({}: nothing, so the built-in persona), and what is wrong with the file as it is now. No file makes it throw. */
  read(): { persona: Persona; problem: string | null } {
    const before = this.last.get(LAST) ?? { persona: {}, unusable: false };
    let persona: Persona;
    // A file that cannot be used changes nothing kept, not even a part only the release that stored it accepts.
    let now: Kept = { persona: before.persona, unusable: true };
    let problem: string | null;
    try {
      // No file: the built-in persona, which is also how the owner goes back to it by hand.
      const held = this.load();
      const read = parsePersona(held === undefined ? {} : held);
      persona = read.persona;
      now = { persona, unusable: false };
      problem = [read.unknown.length ? `sets ${named(read.unknown)}, which this release does not know: ignored, and left in the file` : null, voiceDoubt(persona)].filter(Boolean).join('; it ') || null;
    } catch (e) {
      persona = fitting(before.persona);
      const last = same(persona, before.persona) ? 'The last one that could be read stays' : 'What this release accepts of the last one that could be read stays';
      problem = `is not used: ${e instanceof Error ? e.message : String(e)}. ${Object.keys(persona).length ? last : 'The built-in persona is used'}`;
    }
    if (problem && problem !== this.logged) this.log(`Lysica's persona file ${this.file} ${problem}`);
    this.logged = problem;
    this.keep(before, now, problem);
    return { persona, problem };
  }

  /** Records what changed since the last read, whichever release made it. A hub on standby leaves that to the one that replaced it. */
  private keep(before: Kept, now: Kept, problem: string | null): void {
    const changed = !same(before.persona, now.persona);
    if (this.hub.handingOver || (!changed && before.unusable === now.unusable)) return;
    // Recorded first: a hub killed in between says it twice, never not at all.
    if (changed) this.hub.audit('system', 'lysica.persona', {}, { persona: now.persona, was: before.persona, reason: 'the persona file changed' });
    if (now.unusable) this.hub.event({ kind: 'lysica.persona.failed', actor: 'system', data: { error: `her persona file ${problem}` } });
    this.last.set(LAST, now);
  }

  /** The file as it is now, parsed; undefined when there is none. Throws, in words for the owner, when it cannot be read. */
  private load(): unknown {
    let bytes: Buffer;
    try {
      const st = fs.statSync(this.file);
      // A folder or a device is no text to copy and replace: to a change it is what a failed read is (`syscall`).
      if (!st.isFile()) throw Object.assign(new Error('it is not a file'), { code: 'not a file', syscall: 'stat' });
      if (st.size > MAX_BYTES) throw new Error(`it is larger than ${MAX_BYTES} bytes`);
      bytes = fs.readFileSync(this.file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw e;
    }
    return JSON.parse(utf8(bytes));
  }

  /**
   * Checks `v` and puts it in the file's place, whole or not at all (a hub stopped mid-write leaves the old file), as
   * `actor`'s change. What a newer release wrote there and this one does not know stays in the file; a file that could
   * not be used, so that neither this change nor the audit holds all of it, is first copied beside it (`.unusable`).
   */
  write(v: unknown, actor: Actor): void {
    const { persona, unknown } = parsePersona(v);
    // Read from the file such a key is left alone (a newer release may have written it); asked for, it is a mistake.
    if (unknown.length) throw new PersonaRefused(`a persona has no ${named(unknown)}`);
    const was = this.read().persona; // an edit by hand nobody read yet is recorded as that, not as this change
    let foreign: Record<string, unknown> = {};
    let aside: string | null = null;
    try {
      const held = this.load();
      foreign = foreignKeys(held);
      if (held !== undefined) parsePersona(held);
    } catch (e) {
      // It could not even be read: nobody knows what it holds, so it is not replaced.
      if ((e as NodeJS.ErrnoException).syscall) throw e;
      aside = `${this.file}.unusable`;
    }
    const text = `${JSON.stringify({ ...persona, ...foreign }, null, 2)}\n`;
    if (Buffer.byteLength(text) > MAX_BYTES) throw new PersonaRefused(`the file would be larger than ${MAX_BYTES} bytes with ${named(Object.keys(foreign))}, which it already holds`);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, text, { mode: 0o600, flush: true });
      // Copied, not moved: a hub killed here still finds the old file in its place.
      if (aside) fs.copyFileSync(this.file, aside);
      fs.renameSync(tmp, this.file);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
    this.hub.audit(actor, 'lysica.persona', {}, { persona: { ...persona, ...foreign }, was: { ...was, ...foreign }, ...(aside && { keptAs: path.basename(aside) }) });
    this.last.set(LAST, { persona, unusable: false });
  }
}

/** Windows PowerShell 5.1 writes UTF-16 (`>`) or the computer's own code page (Set-Content): refused plainly, never read
 *  with broken letters. A byte order mark (Notepad) is dropped. */
function utf8(b: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { throw new Error('it is not UTF-8 text: save it as UTF-8'); }
}

const named = (keys: string[]): string => keys.slice(0, 5).map((k) => JSON.stringify(k.slice(0, 40))).join(', ') + (keys.length > 5 ? ` and ${keys.length - 5} more` : '');
