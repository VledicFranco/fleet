// What the hub's keeper tells the hubs of a release, so that its end is always heard (O-18). A step told while no hub has
// the port waits for the next one that gets it, in order. How the last releases ended is told again to every hub that
// gets the port: the hub it was told to may have died before it wrote it down. A hub records an end once, by its id.
import { randomUUID } from 'node:crypto';
import type { FromKeeper } from '@fleet/protocol';
import type { Child } from './child.ts';

type Step = Extract<FromKeeper, { t: 'release.event' }>;
type Committed = Extract<FromKeeper, { t: 'committed' }>;
type Hub = Pick<Child, 'send' | 'release'>;

/**
 * More than one: a hub that keeps dying records nothing, and then its own release is given up, an end after the one it
 * never wrote down. Only hubs that die at once leave ends unheard, so a few are enough.
 */
const ENDS = 8;

export class Teller {
  private readonly waiting: Step[] = [];
  /** The newest ends, oldest first. */
  private readonly ends: Array<{ at: string; ended: Step | Committed }> = [];

  /** A step of a release, to the hub that has the port (`null`: none has, the next one hears it). */
  step(to: Hub | null, kind: string, data: Record<string, unknown>): void {
    const end = kind === 'failed' || kind === 'rolled-back';
    const m: Step = { t: 'release.event', kind, data: end ? { ...data, id: randomUUID() } : data };
    if (end) this.ended(m);
    if (!to?.send(m)) this.waiting.push(m);
  }

  /**
   * The release is final. Only a hub that runs it is told, as it moves the computers to it: with none there now, the
   * one started next hears it as an end told again.
   */
  committed(to: Hub | null, c: Omit<Committed, 't' | 'id'>): void {
    const m: Committed = { t: 'committed', ...c, id: randomUUID() };
    this.ended(m);
    if (to?.release === c.release) to.send(m);
  }

  /**
   * This hub has the port now: how the releases before ended, then what waited, which came after them. A commit only of
   * the release that `stands` (the state file's current one): in a canary that is still the one before, and a hub told
   * there of an older commit of its own release would move the computers to it before there is a verdict.
   */
  gotPort(hub: Hub, stands: string | null): void {
    for (const e of this.ends) {
      if (this.waiting.some((m) => m === e.ended) || (e.ended.t === 'committed' && e.ended.release !== stands)) continue;
      hub.send({ t: 'release.again', ...e });
    }
    while (this.waiting.length && hub.send(this.waiting[0])) this.waiting.shift();
  }

  private ended(m: Step | Committed): void {
    // A newer commit is the only one to tell again, also of the same release: each would start a rollout.
    const old = m.t === 'committed' ? this.ends.findIndex((e) => e.ended.t === 'committed') : -1;
    if (old >= 0) this.ends.splice(old, 1);
    this.ends.push({ at: new Date().toISOString(), ended: m });
    if (this.ends.length > ENDS) this.ends.shift();
  }
}
