// The measure in one line above the map: this week so far and last week, read in a glance (docs/vision.md «The
// measure»). Opened, it shows the weeks before and says what each number counts and does not see. It asks for nothing,
// never notifies, and is simply absent when the hub does not answer.
import { useEffect, useState } from 'react';
import { getMeasure, type MeasureInfo } from '../data/index.ts';
import { Icon } from '../kit/index.ts';
import { dayText, lastWeeks, lookedText, type WeekRow } from './looked.ts';

const REFRESH_MS = 60_000;
const WEEKS_SHOWN = 8;

function useMeasure(): MeasureInfo | null {
  const [m, setM] = useState<MeasureInfo | null>(null);
  useEffect(() => {
    let gone = false;
    const load = () => { if (document.visibilityState === 'visible') getMeasure().then((v) => { if (!gone) setM(v); }, () => undefined); };
    load();
    const t = setInterval(load, REFRESH_MS);
    document.addEventListener('visibilitychange', load);
    return () => { gone = true; clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, []);
  return m;
}

const partial = (r: WeekRow): string | null => (r.data && r.data.since !== r.week ? `counted since ${dayText(r.data.since)}` : null);

export function MeasureLine() {
  const m = useMeasure();
  if (!m) return null;
  const rows = lastWeeks(m, WEEKS_SHOWN);
  const [now, last] = rows;
  const since = partial(now);
  return (
    <details className="card measure" data-testid="measure">
      <summary>
        <Icon name="clock" size={15} />
        <span className="measure-now" data-testid="measure-this-week">
          <span className="muted">This week{since ? `, ${since}` : ''}</span>
          {now.data ? (
            <>
              <span><b data-testid="measure-looked">{lookedText(now.data.seconds)}</b> on Fleet's pages</span>
              <span><b data-testid="measure-cards">{now.data.cards}</b> {now.data.cards === 1 ? 'card' : 'cards'} asked</span>
              <span><b data-testid="measure-acts">{now.data.acts}</b> {now.data.acts === 1 ? 'act' : 'acts'} done without asking</span>
            </>
          ) : <span>no data yet</span>}
        </span>
        <span className="measure-last muted small" data-testid="measure-last-week">
          Last week: {last.data ? `${lookedText(last.data.seconds)} · ${last.data.cards} ${last.data.cards === 1 ? 'card' : 'cards'} · ${last.data.acts} ${last.data.acts === 1 ? 'act' : 'acts'}` : 'no data'}
        </span>
      </summary>
      <div className="measure-more">
        <table className="measure-weeks">
          <thead><tr><th>Week of</th><th>On Fleet's pages</th><th>Cards asked</th><th>Done without asking</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.week} data-testid={`measure-week-${r.week}`}>
                <td className="nowrap">{dayText(r.week)}{partial(r) && <small className="muted"> {partial(r)}</small>}</td>
                {r.data ? <><td>{lookedText(r.data.seconds)}</td><td>{r.data.cards}</td><td>{r.data.acts}</td></> : <td colSpan={3} className="muted">no data</td>}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small" data-testid="measure-blind">
          Less time here is better, but only Fleet's own pages are counted: not the rest of your phone, nor other screens.
          Being sent to a terminal, a mailbox or a bank's page is not a saving.
        </p>
        <p className="muted small">
          Time counts while a Fleet page is in view and you used it in the last 2 minutes; two screens at once count once.
          A card counts when it waited 30 seconds for you, or you answered it sooner. Acts are what Lysica or Fleet did on
          your sessions, tasks and releases on their own.
        </p>
      </div>
    </details>
  );
}
