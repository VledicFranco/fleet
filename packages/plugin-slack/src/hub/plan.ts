// What one round reads (pure). Slack allows about fifty calls a minute of each kind, and a busy workspace has more
// conversations than that, so a round asks only for some. First the ones never read, so that «nobody waits» soon means all
// of them; then the direct ones, every time while they fit; then the channels. Where they do not fit they take turns, and
// those where somebody waits or something was said lately have theirs more often.

/**
 * How far one conversation was read: the newest message seen, and when we last looked. `hole`: a stretch before that, too
 * long for the round that came upon it and still to be read. `week`: when it was last read from a week ago. `refused`: the last time, Slack would not show it.
 */
export interface Place { last?: string; read: string; hole?: { from: string; to: string }; week?: string; refused?: boolean }

export interface Candidate { id: string; kind: 'direct' | 'group' | 'channel' }

export interface Known {
  places: ReadonlyMap<string, Place>;
  /** Where somebody waits. */
  waiting: ReadonlySet<string>;
  now: Date;
}

/** Of a round's calls: at most this part for the never read, while there are others; at least this part for channels. */
const FOR_NEW = 0.75, FOR_CHANNELS = 0.3;
const DAY = 86_400;

/** How long it has waited for its turn, counted faster where there is more to miss. */
function due(c: Candidate, o: Known): number {
  const place = o.places.get(c.id)!;
  const silent = o.now.getTime() / 1000 - Number(place.last ?? 0);
  const weight = o.waiting.has(c.id) || silent < DAY ? 4 : silent < 7 * DAY ? 2 : 1;
  return (o.now.getTime() - Date.parse(place.read)) * weight;
}

const inTurns = <T extends Candidate>(list: readonly T[], n: number, o: Known): T[] =>
  [...list].sort((a, b) => due(b, o) - due(a, o) || a.id.localeCompare(b.id)).slice(0, Math.max(0, n));

/**
 * The conversations of this round, at most `calls`, in the order to read them: the longest unread first, so that a round
 * Slack cuts short is made up for by the next one.
 */
export function conversationsToRead<T extends Candidate>(all: readonly T[], calls: number, o: Known): T[] {
  const isChannel = (c: T) => c.kind === 'channel';
  const never = all.filter((c) => !o.places.has(c.id)).sort((a, b) => Number(isChannel(a)) - Number(isChannel(b)) || a.id.localeCompare(b.id));
  const known = all.filter((c) => o.places.has(c.id));
  const first = never.slice(0, Math.max(Math.floor(calls * FOR_NEW), calls - known.length));
  const left = calls - first.length;
  const channels = known.filter(isChannel), direct = known.filter((c) => !isChannel(c));
  const forChannels = Math.min(channels.length, Math.max(Math.floor(left * FOR_CHANNELS), left - direct.length));
  const again = [...inTurns(direct, left - forChannels, o), ...inTurns(channels, forChannels, o)];
  return [...first, ...again.sort((a, b) => o.places.get(a.id)!.read.localeCompare(o.places.get(b.id)!.read) || a.id.localeCompare(b.id))];
}

/** A thread the owner is in or was named in, or of which Slack does not say whether they are. */
export interface ThreadCandidate {
  key: string; read: string; waits: boolean;
  /** The owner started it or wrote in it. */
  mine: boolean;
  /** Whether it has a reply we do not have; null: nothing told of it this round. */
  news: boolean | null;
}

/**
 * The threads of this round, one of each kind in turn, so that none keeps the others out: with a reply to read, where
 * somebody waits, and those nothing is known of. Of each kind the longest unread first, the owner's own as if twice as long.
 */
export function threadsToRead<T extends ThreadCandidate>(all: readonly T[], calls: number, now: Date): T[] {
  const due = (t: T) => (now.getTime() - (Date.parse(t.read) || 0)) * (t.mine ? 2 : 1);
  const kinds = [all.filter((t) => t.news), all.filter((t) => !t.news && t.waits), all.filter((t) => t.news === null && !t.waits)]
    .map((some) => some.sort((a, b) => due(b) - due(a) || a.key.localeCompare(b.key)));
  return Array.from({ length: Math.max(...kinds.map((k) => k.length)) }, (_, i) => kinds.flatMap((k) => k.slice(i, i + 1))).flat().slice(0, calls);
}
