// The owner's persona file (V-10): one JSON file, the only home of what they configured about Lysica. It is read whenever
// her charter, name or voice is needed (no watcher: the keeper's next step sees an edit and refreshes her between turns).
// A file that cannot be used never stops the hub nor resets her: the last persona that could be read stays, or the
// built-in one after a restart; what is wrong is logged once and kept for GET /api/lysica/persona.
import fs from 'node:fs';
import path from 'node:path';
import type { Persona } from '@fleet/protocol';
import { parsePersona, PersonaRefused } from './persona.ts';

const MAX_BYTES = 64 * 1024;

export class PersonaFile {
  private good: Persona = {};
  private problem: string | null = null;

  constructor(private readonly file: string, private readonly log: (line: string) => void = (l) => console.error(`[fleet-hub] ${l}`)) {}

  /** What the owner set ({}: nothing, so the built-in persona), and what is wrong with the file as it is now. Never throws. */
  read(): { persona: Persona; problem: string | null } {
    const problem = this.take();
    if (problem && problem !== this.problem) this.log(`Lysica's persona file ${this.file} ${problem}`);
    this.problem = problem;
    return { persona: this.good, problem };
  }

  /** Reads the file into `good`; what is wrong with it, or null. */
  private take(): string | null {
    try {
      const st = fs.statSync(this.file);
      if (!st.isFile() || st.size > MAX_BYTES) throw new Error(st.isFile() ? `it is larger than ${MAX_BYTES} bytes` : 'it is not a file');
      // Notepad and PowerShell may start a file with a byte order mark, which JSON.parse refuses.
      const { persona, unknown } = parsePersona(JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '')));
      this.good = persona;
      return unknown.length ? `sets ${named(unknown)}, which this release does not know: ignored` : null;
    } catch (e) {
      // No file: the built-in persona, which is also how the owner goes back to it by hand.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') { this.good = {}; return null; }
      return `is not used: ${e instanceof Error ? e.message : String(e)}. ${Object.keys(this.good).length ? 'The last one that could be read stays' : 'The built-in persona is used'}`;
    }
  }

  /** Checks `v` and puts it in the file's place, whole or not at all (a hub stopped mid-write leaves the old file). */
  write(v: unknown): void {
    const { persona, unknown } = parsePersona(v);
    // Read from the file such a key is ignored (a newer release may have written it); asked for, it is a mistake.
    if (unknown.length) throw new PersonaRefused(`a persona has no ${named(unknown)}`);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(persona, null, 2)}\n`, { mode: 0o600, flush: true });
      fs.renameSync(tmp, this.file);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }
}

const named = (keys: string[]): string => keys.slice(0, 5).map((k) => JSON.stringify(k.slice(0, 40))).join(', ') + (keys.length > 5 ? ` and ${keys.length - 5} more` : '');
