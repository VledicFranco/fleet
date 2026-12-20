// A pinned card: what Lysica may send, how it is kept, and how it is drawn. Pure. Her words are cut to fit rather than
// refused, and what waits for the owner is always an item, so it shows in the tray too.
import { linkAllowed, plain, ref, z } from '@fleet/plugin-kit';
import { CardItem, IconRef, PluginId, type CardBlock, type CardDraft } from '@fleet/protocol';
import { manifest } from '../index.ts';

const DAY_MS = 86_400_000;
/** A card she cannot mark `needs-you` by itself: one of its items has to say what is wanted. */
const State = z.enum(['quiet', 'working', 'done', 'broken']);
const When = z.string().describe('An instant with its offset (2026-12-24T09:30:00+01:00) or a whole day (2026-12-24)');

const Item = z.object({
  title: z.string().min(1),
  detail: z.string().optional(),
  at: When.optional(),
  needsOwner: z.boolean().optional().describe('The owner has to do something about this line: it then shows among what waits for them'),
  link: z.string().optional().describe('An https address, opened by the owner'),
});
export const PinInput = z.object({
  id: PluginId.describe('A short name of your own, such as trip-budget: pin with the same one to replace the card'),
  title: z.string().min(1),
  state: State.optional(),
  icon: z.string().optional().describe('One of: pin, calendar, chat, check, clock, file, globe, home, list, money, star, trend, user, warning'),
  text: z.string().optional().describe('A paragraph or two'),
  stats: z.array(z.object({ label: z.string().min(1), value: z.union([z.string(), z.number()]) })).max(6).optional(),
  progress: z.object({ label: z.string(), percent: z.number().min(0).max(100) }).optional(),
  items: z.array(Item).max(50).optional(),
  days: z.number().int().min(1).max(365).optional().describe('Takes itself off after this many days'),
});

export const Pinned = z.object({
  id: PluginId, title: z.string(), state: State, icon: z.string().optional(), text: z.string().optional(),
  stats: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
  progress: z.object({ label: z.string(), percent: z.number() }).optional(),
  items: z.array(z.object({ id: z.string(), title: z.string(), detail: z.string().optional(), at: z.string().optional(), needsOwner: z.boolean().optional(), link: z.string().optional() })).optional(),
  /** When this id was first pinned, and when it was last written. */
  since: z.string(), at: z.string(), until: z.string().optional(),
});
export type Pinned = z.infer<typeof Pinned>;

/** Whether a line's link can be pressed on the card; another is left out. */
export const linkFits = (link: string): boolean => linkAllowed(link, manifest.links) && CardItem.shape.href.safeParse(link).success;

export function pinnedFrom(i: z.infer<typeof PinInput>, now: Date, before: Pinned | null): Pinned {
  const at = now.toISOString();
  const seen = new Map<string, number>();
  const id = (title: string) => { const n = seen.get(title) ?? 0; seen.set(title, n + 1); return ref(n ? `${title} ${n}` : title); };
  return {
    id: i.id, title: plain(i.title, 120) || i.id, state: i.state ?? 'quiet', since: before?.since ?? at, at,
    ...(i.icon && IconRef.safeParse(i.icon).success ? { icon: i.icon } : {}),
    ...(i.text ? { text: plain(i.text, 4000, true) } : {}),
    ...(i.stats?.length ? { stats: i.stats.map((s) => ({ label: plain(s.label, 40), value: plain(s.value, 40) })) } : {}),
    ...(i.progress ? { progress: { label: plain(i.progress.label, 40), percent: i.progress.percent } } : {}),
    ...(i.items?.length ? { items: i.items.map((x) => ({
      id: id(x.title), title: plain(x.title, 300), ...(x.detail ? { detail: plain(x.detail, 4000, true) } : {}),
      ...(x.at && CardItem.shape.at.safeParse(x.at).success ? { at: x.at } : {}), ...(x.needsOwner ? { needsOwner: true } : {}), ...(x.link && linkFits(x.link) ? { link: x.link } : {}),
    })) } : {}),
    ...(i.days ? { until: new Date(now.getTime() + i.days * DAY_MS).toISOString() } : {}),
  };
}

export function cardOf(p: Pinned): CardDraft {
  const items = (p.items ?? []).map((x): CardItem => ({ id: x.id, title: x.title, detail: x.detail, at: x.at, href: x.link, ...(x.needsOwner ? { tone: 'needs-you' } : {}) }));
  const blocks: CardBlock[] = [
    ...(p.stats ? [{ type: 'stats' as const, stats: p.stats }] : []),
    ...(p.progress ? [{ type: 'meter' as const, label: p.progress.label, pct: p.progress.percent }] : []),
    ...(p.text ? [{ type: 'text' as const, text: p.text, by: 'ai' as const, at: p.at }] : []),
    ...(items.length ? [{ type: 'list' as const, items: items.map((i) => clean(i)) }] : []),
  ];
  return clean({
    id: p.id, title: p.title, icon: p.icon ?? 'pin', tone: items.some((i) => i.tone === 'needs-you') ? 'needs-you' : p.state, blocks, at: p.at,
    size: items.length > 4 || (p.text?.length ?? 0) > 400 ? 'm' : 's', actions: [{ id: 'unpin', label: 'Take off', icon: 'close' }],
  } satisfies CardDraft);
}

/** Without the fields that are undefined: a card is plain JSON. */
function clean<T extends object>(o: T): T { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T; }
