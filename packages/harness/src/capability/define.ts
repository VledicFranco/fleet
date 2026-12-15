// Harness library · `capability/`: what a harness is allowed to touch, as a value. A capability is a named set of calls
// (read the CRM, ask a model, write a note) with two labels a policy reads without running it: the kind of effect its
// calls have, and the integrity of what they return. A harness names the capabilities it needs; it is handed those and
// no other, so «what it has access to» is its argument list, enforced by the broker, never a sentence in a prompt.
// The research behind it: a rule stated in the prompt was broken in 13 of 50 tasks; with only legal tools offered, 0.
import type { Integrity } from '../belief/index.ts';
import type { Usage } from './meter.ts';

/**
 * What a capability's calls do, least consequential first:
 * - `read`: reads the system of record or a document;
 * - `model`: asks a model;
 * - `write`: changes the system of record;
 * - `external`: reaches a person or a system outside (a message, a payment, a request to a third party).
 */
export const EFFECTS = ['read', 'model', 'write', 'external'] as const;
export type EffectClass = (typeof EFFECTS)[number];

/** Whether an effect changes something or reaches someone: such a call is never handed to a harness, only proposed. */
export const isConsequential = (effect: EffectClass): boolean => effect === 'write' || effect === 'external';

/** One call of a capability: one argument in, a value (or a promise of one) out. */
// biome-ignore lint/suspicious/noExplicitAny: the argument of each call is the capability's own type, read back by `Handle`
export type Call = (args: any) => unknown;

/** A capability's calls, written as an interface or a type: `A extends Api<A>`. */
export type Api<A = Record<string, Call>> = { readonly [K in keyof A]: Call };

export interface CapabilityDef<A extends Api<A> = Record<string, Call>> {
  /** A closed word: `crm.read`, `model`, `catalog`. It is the key a grant, a declaration and a backend table use. */
  readonly name: string;
  readonly effect: EffectClass;
  /** The integrity of what its calls return: what a fact citing them may claim at most. */
  readonly integrity: Integrity;
  /**
   * The root an observation goes back to, in the capability's own terms (`crm:deal/d-7`). Two calls that read the same
   * thing must answer the same root, so they count as one witness. Unset: the call and its arguments.
   */
  readonly rootOf?: (call: string, args: unknown, result: unknown) => string | undefined;
  /** Calls whose answers are less trusted than the capability's own label (the free text inside a record). */
  readonly lower?: Readonly<Record<string, Integrity>>;
  /**
   * One answer's own integrity, when it depends on what the answer says (a profile a public form sent and nobody
   * confirmed is not a record). It can only lower the label the call already has; unset or undefined: that label.
   */
  readonly lowerWhen?: (call: string, args: unknown, result: unknown) => Integrity | undefined;
  /** What one call spent beyond itself (a model's tokens and dollars), read from its answer. */
  readonly spent?: (call: string, args: unknown, result: unknown) => Partial<Usage>;
  /** Each call in a sentence, with the shape of its argument: what a model-driven harness is told it may call. */
  readonly calls?: Readonly<Record<string, { does: string; args?: string }>>;
  /**
   * For a capability that changes something: by call, the call of the same capability that prepares what a person is
   * shown when that change is held for their yes (a preview). A preview changes nothing of the system of record; the
   * kernel makes it at once for a change a run proposes while it goes on (`Ctx.propose`), with the change's own
   * arguments, and hands the run its answer. A call with no entry is held with nothing prepared. A preview is made for
   * any change the rule holds, one held because of what drove it among them: it must be safe to make with arguments
   * nobody vouched for.
   */
  readonly previews?: Readonly<Record<string, string>>;
  /**
   * The calls of the capability that put a change back. A change's `undo` names one of them and no other call: the
   * kernel makes it with nobody asked when a try is discarded, so it is not a way to have a call made that nobody may
   * propose. Unset: no change of this capability can name a way back. Its arguments are the proposer's (code writes
   * them: a model's reply carries no `undo`).
   */
  readonly compensations?: readonly string[];
  /** Never read: it carries the calls' types to `Handle`. */
  readonly api?: A;
}

/** A capability of any calls: what code that only reads its labels takes. */
// biome-ignore lint/suspicious/noExplicitAny: a capability whose calls' types the reader does not need
export type AnyCapability = CapabilityDef<any>;

/** A capability's definition, with its calls' types: `capability<CrmApi>()({ name: 'crm.read', effect: 'read', integrity: 'record' })`. */
export const capability =
  <A extends Api<A>>() =>
  (def: Omit<CapabilityDef<A>, 'api'>): CapabilityDef<A> =>
    def;

/** The capabilities a harness names, by the name it gives each. */
export type Defs = Record<string, AnyCapability>;

/** What whoever runs the kernel provides: each capability's calls, by the capability's name. */
export type Backends = Readonly<Record<string, object>>;
