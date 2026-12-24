// Why words are back in the box they were sent from: under that box, for as long as they stand in it (data store.ts, `Returned`).
import type { Returned } from '../data/index.ts';

/** Where there is more than one reason, each is said of its own words. `unknown`: what is said of those of which nobody can tell whether they arrived. */
export function WhyBack({ back, unknown, testId }: { back: readonly Returned[]; unknown: string; testId: string }) {
  const whys = [...new Set(back.map((b) => b.why))];
  if (!whys.length) return null;
  return (
    <div className="error" data-testid={testId}>
      {whys.map((why) => <div key={String(why)}>{whys.length > 1 && <b className="two-lines">{back.filter((b) => b.why === why).map((b) => `«${b.text}»`).join(' ')}</b>}{why ?? unknown}</div>)}
    </div>
  );
}
