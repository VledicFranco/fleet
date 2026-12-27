// How the owner wants workers managed (ADR-038, B): facts of the kind `preference` under the reserved subject `workers` (@fleet/memory keeps
// their author, source, quote and history). Only one the owner's credential kept counts. One of Lysica's is a proposal, on the owner's words
// as Fleet recorded them, and counts once they tap it, by which the same words are kept as theirs. Nothing that decides what she may do reads
// one: a preference chooses among what she may do already.
import { subjectOf, type Fact, type MemoryStore } from '@fleet/memory';
import { WORKER_PREFERENCES, WORKERS_SUBJECT, type PreferenceOffer, type WorkerPreference } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { DecisionRuns } from './decisions.ts';

const KIND = 'preference' as const;
const { standing: STANDING, chars: CHARS, proposed: PROPOSED } = WORKER_PREFERENCES;

/** What a proposal of hers would take the place of: the owner's own, which she cannot replace. By the proposal's id. */
interface Instead { of: number }
const readInstead = (v: unknown): Instead => { if (!Number.isSafeInteger((v as Instead)?.of)) throw new Error('not a preference'); return v as Instead; };

/** What the owner read of an offer as they tapped it: its words, and those of the one it would take the place of. */
export interface AsRead { text?: unknown; instead?: unknown }
/** One that counts from now on, and the id of the one that went for it. */
export interface Counted { fact: Fact; gone: number | null }

export const isWorkers = (subject: string): boolean => subjectOf(subject) === WORKERS_SUBJECT;
/** One of hers is shown and can be confirmed only on the owner's own words: one kept in any other way, by an older release say, is none. */
const isPreference = (f: Fact): boolean => f.kind === KIND && isWorkers(f.subject) && onTheirWords(f);
const onTheirWords = (f: Fact): boolean => f.author === 'owner' || (f.source === 'owner' && !!f.quote);

export class WorkerPreferences {
  constructor(private readonly hub: Hub, private readonly store: MemoryStore, private readonly runs: DecisionRuns) {}

  private get instead() { return this.hub.db.state('idle.instead', readInstead); }

  private of(author: Fact['author']): Fact[] {
    return this.store.facts({ kind: KIND, subject: WORKERS_SUBJECT, author, limit: 500 }).filter(onTheirWords);
  }

  /** Those that count, the newest first. */
  standing(): WorkerPreference[] {
    return this.of('owner').slice(0, STANDING).map((f) => ({ id: f.id, text: f.text, since: f.validFrom, ...(f.quote ? { quote: f.quote } : {}) }));
  }

  /** What waits for the owner's tap: hers, and what Fleet made of their decisions. */
  offers(): PreferenceOffer[] { return this.waiting().slice(0, 2 * PROPOSED); }

  private waiting(): PreferenceOffer[] {
    const hers = this.of('lysica').map((f): PreferenceOffer => {
      const old = this.replaced(f.id);
      return { id: String(f.id), text: f.text, from: 'words', ...(f.quote ? { quote: f.quote } : {}), ...(old ? { instead: old.text } : {}) };
    });
    return [...hers, ...this.runs.offers(this.standing().map((p) => p.text))];
  }

  /** The offer they tapped, if it still reads as they read it: hers may be linked to another of theirs meanwhile, and what they decided may have turned. */
  private asRead(id: string, read: AsRead): PreferenceOffer {
    const o = this.waiting().find((x) => x.id === id);
    if (!o) throw new HttpError(404, 'there is no such preference any more');
    if (o.text !== read.text || (o.instead ?? null) !== (read.instead ?? null)) throw new HttpError(409, 'it reads otherwise now: read it again');
    return o;
  }

  private replaced(proposal: number): Fact | null {
    const of = this.instead.get(String(proposal))?.of;
    let old = of === undefined ? null : this.store.fact(of);
    while (old?.closed === 'replaced' && old.replacedBy !== null) old = this.store.fact(old.replacedBy); // the owner said it anew since
    return old && !old.closed && old.author === 'owner' ? old : null;
  }

  /**
   * Before a fact under this subject is kept, by whoever: refuses what is no preference, too long, or one too many, and of hers what quotes no words of
   * the owner's. Gives what she wants replaced where that is the owner's: she only proposes, so the store is not asked to. `noted` writes it down, and says which one that is where it was another before, or none: what the owner would lose by their tap has changed.
   */
  check(f: { kind: string; text: string; author: Fact['author']; owners: boolean; quote: string | null; replaces: number | null }): { replaces: number | null; noted: (kept: number) => number | null } {
    if (f.kind !== KIND) throw new HttpError(400, `under «${WORKERS_SUBJECT}» only preferences are kept: how the owner wants workers managed`);
    if (f.text.length > CHARS) throw new HttpError(400, `a preference is at most ${CHARS} characters`);
    const old = f.replaces === null ? null : this.store.fact(f.replaces), mine = this.of(f.author);
    if (f.replaces !== null && old && !isWorkers(old.subject)) throw new HttpError(400, 'a preference on workers replaces only another one');
    if (f.author === 'lysica') {
      if (!f.owners || !f.quote) throw new HttpError(400, 'a preference on workers is the owner\'s: name the owner as its source and quote the words of theirs it rests on');
      const theirs = old?.author === 'owner' && !old.closed;
      if (mine.length >= PROPOSED && (theirs || !old)) throw new HttpError(429, `${PROPOSED} of your proposals wait for the owner already`);
      return { replaces: theirs ? null : f.replaces, noted: (kept) => {
        // One of hers in the place of another of hers still stands for what that one would replace.
        const of = theirs ? old.id : old && this.instead.get(String(old.id))?.of;
        for (const id of this.instead.all().keys()) if (this.store.fact(Number(id))?.closed !== null) this.instead.delete(id); // forgotten or replaced meanwhile
        if (!of || this.instead.get(String(kept))?.of === of) return null;
        this.instead.set(String(kept), { of });
        return of;
      } };
    }
    if (mine.length >= STANDING && old?.author !== 'owner') throw new HttpError(429, `${STANDING} preferences stand: take one back first`);
    return { replaces: f.replaces, noted: () => null };
  }

  /** The owner's tap on an offer, by what they read of it: it counts from now on, in the place of the one it says. Where it reads otherwise by now it is refused (409), so nobody's yes takes away what they were not shown. */
  confirm(id: string, read: AsRead): Counted {
    const o = this.asRead(id, read);
    if (o.from === 'words') return this.confirmHers(Number(id), this.replaced(Number(id))?.id ?? null);
    const kept = this.write(o.text, this.standing().find((p) => p.text === o.instead)?.id ?? null);
    this.runs.taken(id);
    return kept;
  }

  /** «Not now», to what they read. */
  decline(id: string, read: AsRead): void {
    if (this.asRead(id, read).from === 'decisions') this.runs.declined(id); else this.drop(Number(id), 'lysica');
  }

  /** Whether this is one of hers that waits for the owner's tap. */
  isOffer(f: Fact): boolean { return !f.closed && f.author === 'lysica' && isPreference(f); }

  /** `old`: the one of theirs that goes for it, which they read or named. The same words, kept as theirs, on the same quote. The store gives back a fact that stands as it is unless its source is named again. */
  private confirmHers(proposal: number, old: number | null): Counted {
    const f = this.mine(proposal, 'lysica');
    this.check({ kind: KIND, text: f.text, author: 'owner', owners: true, quote: f.quote, replaces: old });
    const kept = this.store.remember({ kind: KIND, subject: WORKERS_SUBJECT, text: f.text, author: 'owner', source: { kind: 'owner' }, quote: f.quote, replaces: f.id }).fact;
    this.instead.delete(String(proposal));
    return { fact: kept, gone: this.gone(old) };
  }

  /** Written by the owner themselves: a new one, or in the place of another. */
  write(text: string, replaces: number | null = null): Counted {
    if (replaces !== null) this.mine(replaces, 'owner');
    this.check({ kind: KIND, text, author: 'owner', owners: true, quote: null, replaces });
    const fact = { kind: KIND, subject: WORKERS_SUBJECT, text, author: 'owner' } as const;
    let { fact: kept, existing, replaced } = this.store.remember({ ...fact, source: 'page', replaces });
    // The same words from before this list, as a note or on no words of the owner's: that one does not count, so it is made one that does.
    if (existing && !isPreference(kept)) kept = this.store.remember({ ...fact, source: { kind: 'owner' }, replaces: kept.id }).fact;
    // Lysica had proposed these very words: the store gives her fact back, and theirs is the tap on it.
    if (kept.author !== 'owner') return this.confirmHers(kept.id, replaces);
    // These words were there already, so the store replaced nothing: the one they stand in the place of goes all the same.
    return { fact: kept, gone: existing && replaces !== kept.id ? this.gone(replaces) : replaced?.id ?? null };
  }

  /** Takes it away, unless it is gone already. Its id, for the log. */
  private gone(id: number | null): number | null {
    if (id === null || this.store.fact(id)?.closed) return null;
    this.store.forget(id, 'owner');
    return id;
  }

  /** One that counts, taken back. */
  takeBack(id: number): void { this.drop(id, 'owner'); }

  private drop(id: number, whose: Fact['author']): void {
    this.mine(id, whose);
    this.store.forget(id, 'owner');
    this.instead.delete(String(id));
  }

  private mine(id: number, whose: Fact['author']): Fact {
    const f = this.store.fact(id);
    if (!f || f.closed || f.author !== whose || !isPreference(f)) throw new HttpError(404, 'there is no such preference any more');
    return f;
  }
}
