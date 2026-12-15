// Harness library · `world/`: the only way a world view changes. A harness hands in operations; this turns the ones that
// hold into events and records the ones that do not. It is where the kernel's labels are written: a fact's integrity is
// the lowest among the evidence and facts it cites (a statement citing nothing is the model's own), and its roots are
// theirs. Two rules keep a low-trust channel from overwriting a better one: a fact replaces another only with evidence
// at least as trusted, and only its author or such evidence retracts it. A replacement that fails that test is not
// dropped: the new fact is added beside the old one, so the disagreement shows as a conflict someone can settle.
import { clip, type EvidenceId, type FactId, type HarnessId, type Ids } from '../base/index.ts';
import { atLeast, type Integrity, isCertainty, meet, meetAll } from '../belief/index.ts';
import type { AnyEvent, WorldEvent } from './events.ts';
import type { Fact } from './facts.ts';
import { readLog } from './log.ts';
import { type FactDraft, isReservedSubject, type Op, type Refusal } from './ops.ts';

/** What the kernel stamps on everything a harness's operations create. */
export interface Stamp {
  by: HarnessId;
  at: number;
  ids: Ids;
  /**
   * The most any fact of this batch may claim, whatever it cites: what the kernel sets for a harness whose content a
   * model chose, to the lowest integrity that model was shown. Citing a record does not launder what an untrusted
   * document said.
   */
  ceiling?: Integrity;
  /**
   * What a fact that cites nothing is labelled: `model` unless the kernel knows the run read something lower, in which
   * case that. A harness that reads a document and forgets to cite it does not thereby raise the document's words.
   */
  unsupported?: Integrity;
  /** Set by the kernel for its own statements alone: they may be about the subjects reserved for it. */
  kernel?: true;
}

/** A label a draft may give itself (`as`), so a later operation of the same batch can derive from it as `@label`. */
export type LabelledOp = Op & { as?: string };

export interface Applied {
  /** The events to append to the log, in order. */
  events: WorldEvent[];
  /** The facts created, by the label their draft carried. */
  labelled: Record<string, FactId>;
}

const wellFormed = (d: FactDraft): boolean =>
  typeof d.claim?.subject === 'string' && d.claim.subject !== '' && typeof d.claim.predicate === 'string' && d.claim.predicate !== '' && isCertainty(d.certainty);

export function applyOps(log: readonly AnyEvent[], ops: readonly LabelledOp[], stamp: Stamp): Applied {
  const reading = readLog(log, stamp.at);
  const events: WorldEvent[] = [];
  const labelled: Record<string, FactId> = {};
  const refuse = (op: string, why: Refusal, fact?: FactId): void => {
    events.push({ type: 'refused', op, why, ...(fact ? { fact } : {}), by: stamp.by, at: stamp.at });
  };
  const bare: Integrity = stamp.unsupported ?? 'model';
  const resolve = (ref: FactId): FactId => (ref.startsWith('@') ? (labelled[ref.slice(1)] ?? ref) : ref);
  const integrityOf = (evidence: readonly EvidenceId[]): Integrity | null => {
    const labels: Integrity[] = [];
    for (const id of evidence) {
      const e = reading.evidence.get(id);
      if (!e) return null;
      labels.push(e.integrity);
    }
    return meet(labels.length === 0 ? bare : meetAll(labels), stamp.ceiling ?? 'record');
  };

  /** A draft as a stamped fact, or the reason it cannot be one. */
  const build = (draft: FactDraft): Fact | Refusal => {
    if (!wellFormed(draft)) return 'malformed';
    // «this change was performed» is the kernel's to say: a harness that says it is not believed, it is refused
    if (!stamp.kernel && isReservedSubject(draft.claim.subject)) return 'reserved';
    const evidence = [...new Set(draft.evidence ?? [])];
    // a label of this batch whose fact was refused names no fact: what derives from it stands on the rest
    const derivedFrom = [...new Set((draft.derivedFrom ?? []).map(resolve))].filter((id) => !id.startsWith('@'));
    const sources: Integrity[] = [];
    const roots = new Set<string>();
    for (const id of evidence) {
      const e = reading.evidence.get(id);
      if (!e) return 'unknown_evidence';
      sources.push(e.integrity);
      roots.add(e.root);
    }
    for (const id of derivedFrom) {
      const f = reading.facts.get(id);
      if (!f) return 'unknown_fact';
      if (reading.status.get(id) !== 'live') return 'not_live';
      sources.push(f.integrity);
      for (const r of f.roots) roots.add(r);
    }
    if (roots.size === 0) roots.add(`unsupported:${stamp.by}`);
    return {
      id: stamp.ids.next('f'),
      claim: draft.claim,
      certainty: draft.certainty,
      integrity: meet(sources.length === 0 ? bare : meetAll(sources), stamp.ceiling ?? 'record'),
      by: stamp.by,
      evidence,
      roots: [...roots].sort(),
      derivedFrom,
      // an end that is not a finite time (none, or `Infinity` written as JSON's `null`) is no end
      valid: { from: draft.valid?.from ?? stamp.at, ...(typeof draft.valid?.to === 'number' && Number.isFinite(draft.valid.to) ? { to: draft.valid.to } : {}) },
      at: stamp.at,
    };
  };
  const write = (fact: Fact, label: string | undefined, supersedes?: FactId): void => {
    events.push({ type: 'fact', fact, ...(supersedes ? { supersedes } : {}) });
    reading.facts.set(fact.id, fact);
    reading.status.set(fact.id, 'live');
    if (supersedes) reading.status.set(supersedes, 'superseded');
    if (label) labelled[label] = fact.id;
  };

  /** A fact only the kernel writes is only the kernel's to replace, retract or re-label. */
  const kernels = (op: string, target: FactId): boolean => {
    const old = reading.facts.get(target);
    if (stamp.kernel || !old || !isReservedSubject(old.claim.subject)) return false;
    refuse(op, 'reserved', target);
    return true;
  };

  for (const op of ops) {
    if (op.op !== 'add' && op.op !== 'artifact' && op.op !== 'directive' && kernels(op.op, resolve(op.fact))) continue;
    switch (op.op) {
      case 'add': {
        const fact = build(op);
        if (typeof fact === 'string') refuse('add', fact);
        else write(fact, op.as);
        break;
      }
      case 'supersede': {
        const target = resolve(op.fact);
        const old = reading.facts.get(target);
        if (!old) {
          refuse('supersede', 'unknown_fact', target);
          break;
        }
        if (reading.status.get(target) !== 'live') {
          refuse('supersede', 'not_live', target);
          break;
        }
        const fact = build(op);
        if (typeof fact === 'string') {
          refuse('supersede', fact, target);
          break;
        }
        if (atLeast(fact.integrity, old.integrity)) write(fact, op.as, target);
        else {
          // not trusted enough to replace it: the statement stays, beside the one it disputes
          refuse('supersede', 'lower_integrity', target);
          write(fact, op.as);
        }
        break;
      }
      case 'invalidate': {
        const target = resolve(op.fact);
        const old = reading.facts.get(target);
        if (!old) {
          refuse('invalidate', 'unknown_fact', target);
          break;
        }
        if (reading.status.get(target) !== 'live') {
          refuse('invalidate', 'not_live', target);
          break;
        }
        const basis = integrityOf(op.evidence ?? []);
        if (basis === null) {
          refuse('invalidate', 'unknown_evidence', target);
          break;
        }
        if (old.by !== stamp.by && !atLeast(basis, old.integrity)) {
          refuse('invalidate', 'lower_integrity', target);
          break;
        }
        events.push({ type: 'invalidated', fact: target, reason: clip(op.reason, 200), by: stamp.by, at: stamp.at });
        reading.status.set(target, 'invalidated');
        break;
      }
      case 'attach': {
        const target = resolve(op.fact);
        const old = reading.facts.get(target);
        if (!old) {
          refuse('attach', 'unknown_fact', target);
          break;
        }
        const basis = integrityOf(op.evidence);
        if (basis === null || op.evidence.length === 0) {
          refuse('attach', 'unknown_evidence', target);
          break;
        }
        // a fact takes the lowest label of what it rests on, so evidence less trusted than the fact would lower it:
        // only its author may do that to it, as with a retraction
        if (old.by !== stamp.by && !atLeast(basis, old.integrity)) {
          refuse('attach', 'lower_integrity', target);
          break;
        }
        const roots = op.evidence.map((id) => reading.evidence.get(id)?.root ?? '').filter((r) => r !== '');
        events.push({ type: 'attached', fact: target, evidence: [...op.evidence], roots, integrity: basis, by: stamp.by, at: stamp.at });
        break;
      }
      case 'artifact':
        events.push({
          type: 'artifact',
          artifact: {
            kind: clip(op.kind, 80),
            ref: clip(op.ref, 500),
            ...(op.title ? { title: clip(op.title, 200) } : {}),
            by: stamp.by,
            integrity: meet('model', stamp.ceiling ?? 'record'),
            at: stamp.at,
          },
        });
        break;
      case 'directive':
        // a harness's own sentence: the kernel writes a person's constraints itself, at their integrity
        events.push({ type: 'directive', directive: { kind: op.kind, text: clip(op.text, 500), by: stamp.by, integrity: meet('model', stamp.ceiling ?? 'record'), at: stamp.at } });
        break;
    }
  }
  return { events, labelled };
}
