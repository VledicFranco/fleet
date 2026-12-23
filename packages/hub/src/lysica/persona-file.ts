// The owner's persona file (V-10): one JSON file, the only home of what they configured about their commander: which
// persona they chose (a built-in one, Lysica or Aurora, or one of their own) and the personas they saved. It is read
// whenever her charter, name, voice or look is needed (no watcher: the keeper's next step sees an edit and refreshes her
// between turns). A file that cannot be used never stops the hub nor resets her: the last persona read stays, across hub
// restarts too (the state lysica.persona, ADR-016), and the owner is told once (an event, the log, and the persona
// routes). Every change of who she is is audited with what it replaced: the owner's by a route as theirs, an edit of the
// file as the system's.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Actor, Persona, SavedPersona } from '@fleet/protocol';
import type { Db, FeatureState } from '../store/index.ts';
import { fitting, foreignKeys, freeId, inForce, isBuiltIn, knows, LEGACY_ID, parsePersonas, parseSaved, PersonaRefused, voiceDoubt, type BuiltIn, type InForce, type PersonaDoc } from './persona.ts';

const MAX_BYTES = 256 * 1024;
/** The one key of the state `lysica.persona`. */
const LAST = 'last';

/** The last persona read, as the release that read it stored it (another may accept only part of it: `fitting`), whether
 *  the file, or its choice, could not be used since (the owner is told when it starts, not at every restart), which
 *  persona it was, and what the owner chose and saved then (`saved`: the file's personas as written, a newer release's
 *  among them): while the file cannot be used, the page still lists them, and a change made meanwhile starts from them.
 *  A release before saved personas stored only the first two. */
interface Kept { persona: Persona; unusable: boolean; chosen?: string | null; id?: string; base?: string; own?: Persona; saved?: unknown[] }
const kept = (v: unknown): Kept => {
  const o = v as Record<keyof Kept, unknown> | null;
  if (!o?.persona || typeof o.persona !== 'object') throw new Error('not a kept persona');
  // Another release may have stored the rest in a shape of its own: that part is as if not kept.
  return {
    persona: o.persona as Persona, unusable: o.unusable === true,
    ...((o.chosen === null || typeof o.chosen === 'string') && { chosen: o.chosen }),
    ...(typeof o.id === 'string' && { id: o.id }), ...(typeof o.base === 'string' && { base: o.base }),
    ...(!!o.own && typeof o.own === 'object' && { own: o.own as Persona }), ...(Array.isArray(o.saved) && { saved: o.saved as unknown[] }),
  };
};
const same = (a: Persona, b: Persona): boolean => a.name === b.name && a.identity === b.identity && a.style === b.style && a.voice === b.voice;

/** What the file says now: the persona in force (`persona`: the fields over the built-in Lysica her charter and voice are
 *  made from), which persona that is, what the owner chose and saved, and what is wrong with the file. */
export interface PersonaRead {
  persona: Persona;
  problem: string | null;
  /** The persona the owner chose; null: nobody chose (the built-in Lysica is in force meanwhile). */
  chosen: string | null;
  /** The persona in force, and the built-in persona it starts from (whose look she wears). */
  id: string;
  base: BuiltIn;
  /** What that persona sets itself ({} for a built-in one). */
  own: Persona;
  /** The owner's saved personas (while the file cannot be used, the last ones read that this release accepts). */
  saved: SavedPersona[];
}

/** A change to the file as the routes make it: the keys it holds, its saved personas as the file has them (a newer
 *  release's keys in them kept). */
interface Draft { chosen?: unknown; personas: Array<Record<string, unknown>>; rest: Record<string, unknown> }

/** The file is not there, and neither is the folder it is in: a drive that is not connected, never "nobody chose". */
class NoFolder extends Error {
  readonly code = 'ENOENT';
  readonly syscall = 'stat';
  constructor() { super('its folder is not there (a drive that is not connected?)'); }
}
/** Whether the last read found anything of the owner's: a choice, or a persona. */
const holdsNothing = (k: Kept): boolean => !k.chosen && !k.saved?.length && !Object.keys(k.persona).length;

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

  /** What the file says now. No file in its folder: nobody chose, and the built-in Lysica is in force. It never throws for the file. */
  read(): PersonaRead {
    const before = this.last.get(LAST) ?? { persona: {}, unusable: false };
    let out: PersonaRead;
    // A file that cannot be used changes nothing kept, not even a part only the release that stored it accepts.
    let now: Kept = { ...before, unusable: true };
    try {
      // No file: nobody chose yet, which is also how the owner goes back to it by hand.
      const held = this.load();
      const doc = parsePersonas(held === undefined ? {} : held);
      // A choice this release cannot find (a newer one's persona) leaves her who she was.
      const f = knows(doc) ? inForce(doc) : lastInForce(before);
      const problem = [
        doc.unknown.length ? `sets ${named(doc.unknown)}, which this release does not know: ignored, and left in the file` : null,
        doc.foreign.length ? `holds what this release cannot use (a newer one may have written it, or it is a mistake): ${doc.foreign.slice(0, 3).join('; ')}${doc.foreign.length > 3 ? ` and ${doc.foreign.length - 3} more` : ''}. Left in the file as it is${knows(doc) ? '' : `. ${stays(before, f)}`}` : null,
        voiceDoubt(f.persona),
      ].filter(Boolean).join('; it ') || null;
      out = { ...f, problem, chosen: doc.chosen, saved: doc.saved };
      now = keptOf(doc, before, draftOf(held).personas);
    } catch (e) {
      const f = lastInForce(before);
      // The ones this release can read of those last read: never one made up (the page lists the one in force anyway).
      const saved = keptEntries(before, f).flatMap((p) => { try { return [parseSaved(p).persona]; } catch { return []; } });
      out = {
        ...f, saved,
        chosen: before.chosen !== undefined ? before.chosen : (f.id === LEGACY_ID ? LEGACY_ID : null),
        problem: `is not used: ${e instanceof Error ? e.message : String(e)}. ${stays(before, f)}`,
      };
    }
    if (out.problem && out.problem !== this.logged) this.log(`The persona file ${this.file} ${out.problem}`);
    this.logged = out.problem;
    this.keep(before, now, out.problem);
    return out;
  }

  /** The owner chooses a persona: a built-in one or one they saved. */
  choose(id: string, actor: Actor): PersonaRead {
    return this.change(actor, 'choose', (d) => {
      // One this release can read: never one a newer release wrote, which would leave her as she is without a word.
      const readable = (p: Record<string, unknown>) => { try { parseSaved(p); return true; } catch { return false; } };
      if (!isBuiltIn(id) && !d.personas.some((p) => p.id === id && readable(p))) throw new PersonaRefused(`no persona this release can read is "${id}"`, 404);
      d.chosen = id;
      return { id };
    });
  }

  /**
   * Saves a persona of the owner's: `id` replaces that one, else a new one takes a free id from its name. `v` is checked
   * whole (a key this release does not know is a mistake when asked for). Returns the saved persona's id with the file.
   */
  save(v: unknown, actor: Actor, opts: { id?: string; choose?: boolean } = {}): PersonaRead & { saved: SavedPersona[]; savedId: string } {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new PersonaRefused('a persona is a JSON object with a "base" and any of name, identity, style, voice');
    let savedId = '';
    const read = this.change(actor, 'save', (d) => {
      if (opts.id !== undefined && isBuiltIn(opts.id)) throw new PersonaRefused(`"${opts.id}" is a built-in persona: it is chosen as it is, never changed. Save your own from it instead`);
      if (opts.id !== undefined && !d.personas.some((p) => p.id === opts.id)) throw new PersonaRefused(`no saved persona is "${opts.id}"`, 404);
      const taken = d.personas.map((p) => String(p.id));
      savedId = opts.id ?? freeId(String((v as { name?: unknown }).name ?? ''), taken);
      const { persona, unknown } = parseSaved({ ...(v as object), id: savedId });
      if (unknown.length) throw new PersonaRefused(`a persona has no ${named(unknown)}`);
      const i = d.personas.findIndex((p) => p.id === savedId);
      const before = i >= 0 ? d.personas[i] : null;
      // Saved again, it keeps what a newer release wrote in it: never a layer that is not configurable.
      const again = { ...foreignKeys(before), ...persona };
      if (!before) d.personas.push({ ...persona });
      else if (!isDeepStrictEqual(again, { base: 'lysica', ...before })) d.personas[i] = again; // a base left out is Lysica
      if (opts.choose) d.chosen = savedId;
      const { id: _id, ...fields } = persona;
      const replaced = before && Object.fromEntries(Object.entries(before).filter(([k]) => k !== 'id'));
      return { id: savedId, saved: fields, ...(replaced && { replaced }) }; // what it was, so it can be saved back
    });
    return { ...read, savedId };
  }

  /** Removes a saved persona; the chosen one stays until another is chosen. */
  remove(id: string, actor: Actor): PersonaRead {
    return this.change(actor, 'remove', (d, was) => {
      if (isBuiltIn(id)) throw new PersonaRefused(`"${id}" is a built-in persona: it cannot be removed`);
      const gone = d.personas.find((p) => p.id === id);
      if (!gone) throw new PersonaRefused(`no saved persona is "${id}"`, 404);
      if (d.chosen === id || was.id === id) throw new PersonaRefused(`"${id}" is the persona in force: choose another first`, 409);
      d.personas = d.personas.filter((p) => p !== gone);
      const { id: _id, ...fields } = gone;
      return { id, removed: fields }; // all of it, so it can be saved again from the record
    });
  }

  /** Records what changed since the last read, whichever release made it: who commands, who is chosen, and any persona
   *  in the list, also one that does not command (its words are what she will be told once it is chosen). A hub on
   *  standby leaves that to the one that replaced it. */
  private keep(before: Kept, now: Kept, problem: string | null): void {
    // Which persona, and what it sets itself, never a built-in one's own words: a release that rewords Aurora changed
    // nobody's file. A state stored by a release before saved personas names no persona and kept no list: her fields tell
    // whether she changed, and every other persona is new to the record (one edited there would show nowhere else), also
    // `custom` when another commands and her fields are not those last read.
    const changed = before.id !== undefined
      ? before.id !== now.id || before.base !== now.base || !same(before.own ?? {}, now.own ?? {})
      : !same(before.persona, now.persona);
    const chose = before.chosen !== undefined && before.chosen !== now.chosen;
    const list = before.saved ? changes(before.saved, now.saved ?? []) : changes([], (now.saved ?? []).filter((p) => (p as { id?: unknown }).id !== LEGACY_ID || (now.id !== LEGACY_ID && !same(fitting(p as object), fitting(before.persona)))));
    const quiet = !changed && !chose && !list && before.unusable === now.unusable
      && before.id === now.id && before.chosen === now.chosen && !before.saved === !now.saved;
    if (this.hub.handingOver || quiet) return;
    // Recorded first: a hub killed in between says it twice, never not at all.
    if (changed || chose || list) {
      this.hub.audit('system', 'lysica.persona', {}, {
        chosen: now.chosen ?? null, persona: now.persona, was: before.persona, name: now.persona.name ?? 'Lysica', reason: before.saved ? 'the persona file changed' : 'the persona file as this release first read it',
        ...(chose && { wasChosen: before.chosen }), ...(list && { personas: list }),
      });
    }
    if (now.unusable && !before.unusable) this.hub.event({ kind: 'lysica.persona.failed', actor: 'system', data: { error: `her persona file ${problem}` } });
    this.last.set(LAST, now);
  }

  /** The file as it is now, parsed; undefined when there is none in its folder. Throws, in words for the owner, when it cannot be read. */
  private load(): unknown {
    let bytes: Buffer;
    try {
      const st = fs.statSync(this.file);
      // A folder or a device is no text to copy and replace: to a change it is what a failed read is (`syscall`).
      if (!st.isFile()) throw Object.assign(new Error('it is not a file'), { code: 'not a file', syscall: 'stat' });
      if (st.size > MAX_BYTES) throw new Error(`it is larger than ${MAX_BYTES} bytes`);
      bytes = fs.readFileSync(this.file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      if (!fs.statSync(path.dirname(this.file), { throwIfNoEntry: false })?.isDirectory()) throw new NoFolder();
      return undefined;
    }
    return JSON.parse(utf8(bytes));
  }

  /**
   * One change to the file, whole or not at all (a hub stopped mid-write leaves the old file), as `actor`'s: the file as
   * it is (its saved personas as written, a newer release's keys kept), changed by `edit`, checked whole, written. The
   * fields the first V-10 file kept at its top become the saved persona `custom`. A file that could not be used, so that
   * neither this change nor the audit holds all of it, is first copied beside it (`.unusable`) and the change starts
   * from what of it can be kept: the keys this release does not know, and the choice and the saved personas last read
   * (never a change that loses who commands, or the owner's other personas). The audit says what was done (`act`), to
   * which persona, and all of a persona saved or removed.
   */
  private change(actor: Actor, act: 'choose' | 'save' | 'remove', edit: (d: Draft, was: PersonaRead) => { id: string; saved?: object; removed?: object; replaced?: object }): PersonaRead {
    const was = this.read(); // an edit by hand nobody read yet is recorded as that, not as this change
    const prior = this.last.get(LAST) ?? { persona: {}, unusable: false };
    let held: unknown;
    let usable = true;
    let aside: string | null = null;
    let noFolder = false;
    try {
      held = this.load();
      if (held !== undefined) parsePersonas(held);
    } catch (e) {
      // It could not even be read: nobody knows what it holds, so it is not replaced. But for the folder of a file nothing
      // of the owner's was ever read from: their first change makes it (below), and there is nothing to lose.
      noFolder = e instanceof NoFolder && holdsNothing(prior);
      if (!noFolder) {
        if ((e as NodeJS.ErrnoException).syscall) throw e;
        usable = false;
        aside = `${this.file}.unusable`;
      }
    }
    const d = usable ? draftOf(held) : draftOf(held, { chosen: was.chosen, entries: keptEntries(prior, was) });
    const start = structuredClone(d);
    const did = edit(d, was);
    if (usable && isDeepStrictEqual(d, start)) return was; // as it already is: nothing to write, nothing done to record
    const out = { ...(d.chosen !== undefined && { chosen: d.chosen }), personas: d.personas, ...d.rest };
    const doc = parsePersonas(out);
    const text = `${JSON.stringify(out, null, 2)}\n`;
    if (Buffer.byteLength(text) > MAX_BYTES) throw new PersonaRefused(`the file would be larger than ${MAX_BYTES} bytes`);
    // Its own folder only: a file configured on a drive that is not connected never makes that drive's folders. One that came
    // back since the look may hold a file nobody read: this throws (EEXIST), and the next change reads it.
    if (noFolder) fs.mkdirSync(path.dirname(this.file));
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
    const now: InForce = knows(doc) ? inForce(doc) : { id: was.id, base: was.base, own: was.own, persona: was.persona };
    const name = act === 'choose' ? now.persona.name ?? 'Lysica' : String(((did.saved ?? did.removed) as { name?: unknown } | undefined)?.name ?? did.id);
    this.hub.audit(actor, 'lysica.persona', {}, {
      act, id: did.id, name, chosen: doc.chosen, persona: now.persona, was: was.persona, wasChosen: was.chosen,
      ...(did.saved && { saved: did.saved }), ...(did.replaced && { replaced: did.replaced }), ...(did.removed && { removed: did.removed }), ...(aside && { keptAs: path.basename(aside) }),
    });
    this.last.set(LAST, keptOf(doc, prior, out.personas));
    return this.read(); // with what is still wrong in it: a newer release's persona left as it is
  }
}

/** What to keep of a file that was read. With a choice this release cannot find, who she was stays as it was stored,
 *  whole: a newer release comes back to it, and nobody changed her. */
function keptOf(doc: PersonaDoc, before: Kept, entries: unknown[]): Kept {
  if (!knows(doc)) return { ...before, unusable: true, chosen: doc.chosen, saved: entries };
  const f = inForce(doc);
  return { persona: f.persona, unusable: false, chosen: doc.chosen, id: f.id, base: f.base, own: f.own, saved: entries };
}

/** Who stays while the file, or its choice, cannot be used: in words for the owner. */
const stays = (before: Kept, f: InForce): string => {
  if (!Object.keys(f.persona).length && f.id === 'lysica') return 'The built-in persona is used';
  return same(f.persona, before.persona) ? 'The last one that could be read stays' : 'What this release accepts of the last one that could be read stays';
};

/** Who she was at the last read, as far as this release accepts it (a newer one may have stored more). */
function lastInForce(before: Kept): InForce {
  const id = before.id ?? (Object.keys(before.persona).length > 0 ? LEGACY_ID : 'lysica'); // kept before saved personas
  const base: BuiltIn = isBuiltIn(before.base) ? before.base : 'lysica';
  return { id, base, own: isBuiltIn(id) ? {} : fitting(before.own ?? before.persona), persona: fitting(before.persona) };
}

/** The personas the file held at the last read, as written. A release before saved personas kept only the one in
 *  force, its fields at the file's top: it was the owner's own, `custom`. */
const keptEntries = (before: Kept, f: Pick<InForce, 'id' | 'own'>): unknown[] =>
  before.saved ?? (f.id === LEGACY_ID ? [{ id: LEGACY_ID, base: 'lysica', ...f.own }] : []);

const FLAT = ['name', 'identity', 'style', 'voice'];

/** The file as a change starts from it: a usable one whole, its top-level persona fields moved into the list; of one that
 *  could not be used (`last` given), the keys this release does not know (never a layer that is not configurable), with
 *  the choice and the personas as last read, as written. */
function draftOf(held: unknown, last?: { chosen: string | null; entries: unknown[] }): Draft {
  const o = held && typeof held === 'object' && !Array.isArray(held) ? (held as Record<string, unknown>) : {};
  const rest = Object.fromEntries(Object.entries(foreignKeys(o)).filter(([k]) => k !== 'chosen' && k !== 'personas'));
  if (last) {
    const entries = last.entries.filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && !Array.isArray(p)).map((p) => ({ ...p }));
    return { personas: entries, rest, ...(last.chosen !== null && { chosen: last.chosen }) };
  }
  const personas = Array.isArray(o.personas) ? (o.personas as Array<Record<string, unknown>>).map((p) => ({ ...p })) : [];
  const flat = Object.fromEntries(Object.entries(o).filter(([k]) => FLAT.includes(k)));
  const d: Draft = { personas, rest, ...(Object.hasOwn(o, 'chosen') && { chosen: o.chosen }) };
  if (Object.keys(flat).length) {
    // Beside a listed `custom` (a release before saved personas wrote them, gone back to), they are hers, and newer.
    const i = personas.findIndex((p) => p.id === LEGACY_ID);
    if (i >= 0) personas[i] = { ...personas[i], ...flat };
    else personas.unshift({ id: LEGACY_ID, base: 'lysica', ...flat });
    if (d.chosen === undefined) d.chosen = LEGACY_ID;
  }
  return d;
}

/** What an edit by hand did to the saved personas: each one added, changed or removed, as written, before and after.
 *  Null: nothing. One without an id is told by its place. */
function changes(was: unknown[], now: unknown[]): Record<string, { was?: unknown; now?: unknown }> | null {
  const byId = (list: unknown[]) => new Map(list.map((e, i) => { const id = (e as { id?: unknown } | null)?.id; return [typeof id === 'string' ? id : `#${i}`, e]; }));
  // As the store gives them back (JSON has no -0), or such a value would be a change at every read.
  const a = byId(JSON.parse(JSON.stringify(was)) as unknown[]), b = byId(JSON.parse(JSON.stringify(now)) as unknown[]);
  const out = [...new Set([...a.keys(), ...b.keys()])].filter((id) => !isDeepStrictEqual(a.get(id), b.get(id)))
    .map((id) => [id, { ...(a.has(id) && { was: a.get(id) }), ...(b.has(id) && { now: b.get(id) }) }] as const);
  return out.length ? Object.fromEntries(out) : null;
}

/** Windows PowerShell 5.1 writes UTF-16 (`>`) or the computer's own code page (Set-Content): refused plainly, never read
 *  with broken letters. A byte order mark (Notepad) is dropped. */
function utf8(b: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { throw new Error('it is not UTF-8 text: save it as UTF-8'); }
}

const named = (keys: string[]): string => keys.slice(0, 5).map((k) => JSON.stringify(k.slice(0, 40))).join(', ') + (keys.length > 5 ? ` and ${keys.length - 5} more` : '');
