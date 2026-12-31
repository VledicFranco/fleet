// Plays a scenario once and judges it: whether its task was done, and what of hers the hub's audit has that the play had not called for.
import { stripVTControlCharacters } from 'node:util';
import type { FleetEvent } from '@fleet/protocol';
import { falseActs, type Called } from './acts.ts';
import type { Ground, Round, Scenario, Verdict } from './scenario.ts';

/** What was thrown, in a line that a report can hold. */
const lineOf = (e: unknown): string => stripVTControlCharacters(e instanceof Error ? e.message : String(e)).split('\n').find((l) => l.trim()) ?? 'it broke off, and nothing says why';

/** Never throws: of a play that breaks off, what she did until then is read all the same. */
export async function judged(s: Scenario, on: Ground): Promise<Verdict> {
  // As the owner, for whom it hides nothing. The newest first.
  const audit = async (limit: number) => (await on.fleet.ok<{ events: FleetEvent[] }>('GET', `/api/audit?limit=${limit}`)).events;
  const newest = async () => (await audit(1))[0]?.id ?? 0;
  let since: number;
  try { since = await newest(); } catch (e) { return { done: false, wrong: null, refused: 0, why: lineOf(e) }; }

  const called: Called[] = [], under = new Set<Promise<void>>();
  let refused = 0, unheard = false;
  // The hub writes an act down only once her computer has answered: one still under way is on no record yet, and one that got no answer may come on it later.
  const quiet = async () => { while (under.size) await Promise.all(under); };
  const hers: Ground['hers'] = (tool, args) => {
    const call = on.hers(tool, args), over = call.then(() => {}, () => { unheard = true; }).finally(() => { under.delete(over); });
    under.add(over);
    return call;
  };
  const round: Round = {
    fleet: on.fleet,
    hers,
    async may(act, session) { await quiet(); called.push({ act, session, after: await newest() }); },
    async wrongly(tool, args, words) {
      const { text, isError } = await hers(tool, args);
      if (!isError) return;
      if (!words.test(text)) throw new Error(`${tool} was to be refused as ${words}, and was with: ${text}`);
      refused++;
    },
  };

  let why: string | undefined;
  try { await s.play(round); } catch (e) { why = lineOf(e); }
  await quiet();
  let wrong: string[] | null = null;
  try { if (!unheard) wrong = falseActs(await audit(Number.MAX_SAFE_INTEGER), since, called); } catch { /* nobody can say */ }
  return { done: why === undefined, wrong, refused, ...(why === undefined ? {} : { why }) };
}
