// The owner's days: which one a moment is in where they are, and counting from one to another. What the hub keeps by day or
// by week (measure/, observe/) is kept under these, by them a workstream comes back to Lysica (reminders/), and a to-do's day is over (workstreams/).
/** The day a moment is in on the clock in `zone`, `2026-12-22`. */
export function dayIn(zone: string): (at: number) => string {
  const format = new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (at) => {
    const of = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
    return `${of.year}-${of.month}-${of.day}`;
  };
}

/** A day there is, written as one: `2026-02-30` is none. */
export const isDay = (said: string): boolean => /^\d{4}-\d\d-\d\d$/.test(said) && new Date(`${said}T00:00:00Z`).toJSON()?.startsWith(said) === true;

/** The day `n` days after `day`. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
