// How a node's refusal of new work for want of memory opens (O-12), and which of its four kinds that says. A refusal travels as one
// sentence (an RPC's error, `NodeUse.refuses`, a waiting task's reason): the node writes it from these, and whoever has to act on
// the kind reads it here, never from the words after. Zod-free: the browser bundle uses it.

/**
 * `reached`: past the limit, and somebody has to stop something. `held`: what just started, or a short check of Fleet's own that
 * can still end by itself, holds the rest for now (a minute, or up to some 210 s for a check). The limit cannot be read, or what
 * the sessions take cannot.
 */
export type RoomKind = 'reached' | 'held' | 'unreadable' | 'unmeasured';

/** What comes before the colon. The hub knows a refusal by «node memory cap» alone (errors.ts), so each begins with that. */
export const ROOM_OPENS: Readonly<Record<RoomKind, string>> = {
  reached: 'node memory cap reached', held: 'node memory cap held', unreadable: 'node memory cap unreadable', unmeasured: 'node memory cap not measurable',
};

/** Null for any other text, a kind of a newer node among them. */
export const roomKind = (refusal: string): RoomKind | null => (Object.keys(ROOM_OPENS) as RoomKind[]).find((k) => refusal.startsWith(`${ROOM_OPENS[k]}: `)) ?? null;

/** What comes right after the colon of a `reached` that is so only with a check of Fleet's own that did not end: no list shows it, so the page says it. */
export const LEFT_OVER = 'with a check of Fleet\'s own that did not end, ';
