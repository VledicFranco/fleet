// The day every journey is walked on: one Wednesday at nine, for the hub, the computers, the stand-ins and the page alike, so
// that what a screen says («Answer by 5:00 PM», «tomorrow», who is asleep) has the same words whenever the set runs. The clock
// goes on from there; only the stand-ins' stands still.
export const DAY = new Date('2026-12-16T09:00:00Z');

/** One day, from the moment it is made. */
export class Day {
  private readonly by = DAY.getTime() - Date.now();
  /** Moves `Date` by `ms`, and nothing else, in the process or the page that runs it. Plain source: whatever compiles this file leaves it as it is. */
  static moved(ms: number): string {
    return `{ const real = Date, now = () => real.now() + (${ms}); globalThis.Date = new Proxy(real, {
      construct: (of, args, as) => Reflect.construct(of, args.length ? args : [now()], as), apply: () => new real(now()).toString(),
      get: (of, key) => (key === 'now' ? now : Reflect.get(of, key)) }); }`;
  }
  /** For a page: a script it runs first. */
  readonly script = Day.moved(this.by);
  /** For a process: Node runs it before anything of the process reads the clock, and so does every Node it starts. */
  readonly env = { TZ: 'UTC', NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(this.script)}` };
  /** What time it is on that day, `minutes` from now. */
  at(minutes = 0): string { return new Date(Date.now() + this.by + minutes * 60_000).toISOString(); }
}
