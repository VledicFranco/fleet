// What came of each question of hers, one line for one question of her conversation (chat.ts). Only the hub knows it: it made a card of it, or did
// the act it names under a standing rule of the owner's (H-10), and says so on her own session (`audit.card.create`, `rule.used`). On the worker
// it says that such an act begins, before anything is sent, and that it did not go through (`UNDER_RULE`): the page has those of the newest events of the
// whole fleet only, and needs them where the hub went away over the act or could not write down what came of it. Pure.
import type { FleetEvent } from '@fleet/protocol';

export type ActIcon = 'fleet' | 'spawn' | 'order' | 'wait' | 'read' | 'stop' | 'swap' | 'paint' | 'look' | 'search' | 'tool';
/** Something she did, as a line of the conversation. */
export interface Act { kind: 'act'; id: number; at: string; tool: string; label: string; icon: ActIcon; detail: string }
type Says = Pick<Act, 'label' | 'icon' | 'detail'>;

/** The tool she asks with. */
export const ASKS = 'fleet_card_ask';
/** What the hub logs, on the worker it is about, of an act that a rule of the owner's let her do: not among her session's own events. */
export const UNDER_RULE: ReadonlySet<string> = new Set(['audit.rule.act', 'rule.failed']);
/** No tool of hers is under way any more: her turn ended, or, where nothing said so (she was stopped), the next one began. */
const TURN_OVER: ReadonlySet<string> = new Set(['hook.Stop', 'hook.StopFailure', 'hook.UserPromptSubmit']);

/** A question that began here. `act`: it named one. `on`: the worker of the act that began for it. `told`: what the hub said came of it. `ended`: how its tool did, or that her turn was over first. */
interface Asked { line: Act; act: boolean; on?: string | null; told?: 'asked' | 'done' | 'not'; ended?: 'well' | 'failed' | 'turn' }

/** A hook keeps the names alone of what a question was given, never its words (ADR-010 §4): whether it names an act, not which. */
const namesAct = (given: string): boolean => /\bact\b/.test(given);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const isCard = (e: FleetEvent): boolean => e.kind === 'audit.card.create' && e.actor === 'supervisor';

/**
 * The questions among these lines (`out`), which it changes as the events are read, the oldest first. `begins`: she asks; false where the hub said before that hook what
 * came of it, and its line is there. `heard`: true for an event that is of a question alone.
 */
export function questions(out: { kind: string }[], nameOf: (worker?: string | null) => string | undefined): { begins(line: Act): boolean; heard(e: FleetEvent, tool: string): boolean } {
  const all: Asked[] = [];
  /** Those that were over when last none was open. While one is open, nobody can tell which of those open together it was that ended. */
  let over: Asked[] = [];
  const settle = (): void => { if (all.every((x) => x.ended)) over = [...all]; };
  /** The last act begun under a rule on each worker: its question, or undefined where none that names one was open here, and those that were over by then, of which it did not come. */
  const acts = new Map<string | null | undefined, { q?: Asked; over: Asked[] }>();
  /** What came of her questions before the hook that she asked, which her computer holds back while its link is down: that hook is the next that she asked,
   * whatever else of hers it held back before it. No time tells them apart: the record has the hub's clock, and a hook that of her computer. What that leaves open: docs/spec.md, «Standing rules». */
  let early: FleetEvent[] = [];

  const under = (worker: string | null | undefined, went: 'done' | 'not' | 'unsure', name = nameOf(worker) ?? 'a worker'): Says =>
    ({ label: went === 'done' ? `Ended ${name} under a rule of yours` : went === 'not' ? `Could not end ${name} under a rule of yours` : `May not have ended ${name}, under a rule of yours`, icon: 'stop', detail: '' });
  /** Says it in the place of her going to ask, where the hub's word stands in the conversation. */
  const put = (e: FleetEvent, q: Asked | undefined, says: Says): void => {
    const at = q ? out.indexOf(q.line) : -1, line: Act = { kind: 'act', id: e.id, at: e.at, tool: ASKS, ...says };
    if (at >= 0) out.splice(at, 1);
    out.push(line);
    if (q) q.line = line;
  };
  const wentOf = (e: FleetEvent) => (!e.data.failed ? 'done' : e.data.unsure ? 'unsure' : 'not');

  /** The hub's word on her own session, always hers: of an act that began here, or of the last question it can have come of, for each has its own and the others wait for theirs, or were refused. */
  const told = (e: FleetEvent): void => {
    const card = isCard(e), worker = str(e.data.worker), of = card ? undefined : acts.get(worker), begun = of?.q;
    const says: Says = card ? { label: 'Asked you on a card', icon: 'order', detail: str(e.data.what) } : under(worker, wentOf(e), str(e.data.name) || undefined);
    // One whose tool failed can still have an act under way, which goes on without it: where the page does not have when that began, it may be this one.
    const q = begun ?? all.findLast((x) => !x.told && x.on === undefined && (card ? !x.ended : x.act && x.ended !== 'well' && !of?.over.includes(x)));
    if (begun) Object.assign(begun.line, says); else put(e, q, says);
    if (of) acts.delete(worker);
    if (q) q.told = card ? 'asked' : e.data.failed ? 'not' : 'done'; else early.push(e);
  };

  /** Her tool ended. One that ends without having begun here is older than what the page has: the hub's word of it waits for no other. */
  const ended = (failed: boolean): void => {
    const open = all.filter((x) => !x.ended), first = (...is: ((x: Asked) => boolean)[]) => is.map((f) => open.find(f)).find(Boolean) ?? open[0];
    const begun = (x: Asked) => !x.told && x.on !== undefined, silent = (x: Asked) => !x.told && x.on === undefined;
    const q = failed ? first((x) => x.told === 'not', silent, begun) : first((x) => x.told === 'asked' || x.told === 'done' || begun(x), silent);
    if (!q) { early.shift(); return; }
    q.ended = failed ? 'failed' : 'well';
    if (begun(q)) Object.assign(q.line, under(q.on, failed ? 'unsure' : 'done'));
    else if (silent(q)) q.line.label = failed ? 'Could not ask you on a card' : q.act ? 'Asked you, or did it under a rule of yours' : 'Asked you on a card';
    settle();
  };

  return {
    begins(line) {
      const act = namesAct(line.detail), its = early.find((e) => isCard(e) || act);
      early = early.filter((e) => e !== its);
      all.push({ line, act, ...(its ? { told: isCard(its) ? 'asked' : its.data.failed ? 'not' : 'done' } : {}) });
      return !its;
    },
    heard(e, tool) {
      if (isCard(e) || e.kind === 'rule.used') { told(e); return true; }
      if (e.kind === 'audit.rule.act') {
        const q = all.findLast((x) => x.act && !x.told && x.on === undefined && !x.ended);
        acts.set(e.sessionId, { q, over });
        if (q) { q.on = e.sessionId; put(e, q, { label: q.line.label, icon: q.line.icon, detail: q.line.detail }); }
      } else if (e.kind === 'rule.failed') {
        const q = acts.get(e.sessionId)?.q;
        if (q) { q.told = 'not'; Object.assign(q.line, under(e.sessionId, e.data.unsure ? 'unsure' : 'not')); }
      } else if (tool === ASKS && (e.kind === 'hook.PostToolUse' || e.kind === 'hook.PostToolUseFailure')) ended(e.kind === 'hook.PostToolUseFailure');
      else {
        if (!TURN_OVER.has(e.kind)) return false;
        for (const q of all) {
          if (q.ended) continue;
          q.ended = 'turn';
          if (!q.told && q.on !== undefined) Object.assign(q.line, under(q.on, 'unsure'));
        }
        settle();
        return false;
      }
      return true;
    },
  };
}
