// What a plugin's `cards` returned, checked part by part (ADR-017 §6): the part that does not fit is left out and said,
// never the card, or one long title or one odd link from a stranger would hide everyone else who waits. The hub runs it
// on every draw; the suite runs the same one and accepts nothing left out.
import { CardAction, CardBlock, CardDraft, CardItem } from '@fleet/protocol';
import type { z } from 'zod/v4';
import { linkAllowed, type Manifest } from './define.ts';

/** A face's `data` as JSON, how many cards one plugin may put on the canvas, and how many are looked at to choose them. */
const MAX_DATA = 64 * 1024;
const MAX_CARDS = 60;
const MAX_READ = 2000;
const MAX_ITEMS = 50;
const MAX_BLOCKS = 12;

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : null);

/** `v` by the schema, without the optional fields that do not fit; null when a required one does not. */
function fit<T>(schema: z.ZodType<T>, v: Bag, lost: (field: string) => void): T | null {
  let left = v;
  for (let i = 0; i < 20; i++) {
    const r = schema.safeParse(left);
    if (r.success) return r.data;
    const field = r.error.issues[0].path[0];
    if (typeof field !== 'string' || !Object.hasOwn(left, field)) return null;
    const { [field]: _gone, ...rest } = left;
    lost(field);
    left = rest;
  }
  return null;
}

/**
 * At most as many as fit, in the order they came: first what waits for the owner, then the rest, one connection's after
 * another's, so that no account fills the places of the others.
 */
function shared(cards: CardDraft[]): CardDraft[] {
  if (cards.length <= MAX_CARDS) return cards;
  const kept = new Set<CardDraft>();
  for (const some of [cards.filter((c) => c.tone === 'needs-you'), cards]) {
    const by = [...Map.groupBy(some.filter((c) => !kept.has(c)), (c) => c.instance ?? '').values()];
    for (let i = 0; kept.size < MAX_CARDS && by.some((own) => i < own.length); i++) for (const own of by) if (i < own.length && kept.size < MAX_CARDS) kept.add(own[i]);
  }
  return cards.filter((c) => kept.has(c));
}

/**
 * The cards that can be shown, what was left out of them (names and reasons, never the text itself), and how many whole
 * cards found no place (`over`).
 */
export function checkCards(manifest: Pick<Manifest, 'links' | 'place'>, raw: unknown, instances: ReadonlySet<string>): { cards: CardDraft[]; dropped: string[]; over: number } {
  const dropped: string[] = [];
  const cards: CardDraft[] = [];
  const seen = new Set<string>();

  const link = (href: unknown, where: string): boolean => {
    if (typeof href === 'string' && linkAllowed(href, manifest.links)) return true;
    dropped.push(`${where}: a link its manifest does not allow`);
    return false;
  };
  const actions = (v: unknown, where: string): CardAction[] => (Array.isArray(v) ? v : []).flatMap((a) => {
    const ok = CardAction.safeParse(a);
    if (!ok.success) dropped.push(`${where}: an action that is not one`);
    return ok.success && (ok.data.href === undefined || link(ok.data.href, where)) ? [ok.data] : [];
  });
  const item = (v: unknown, where: string): CardItem | null => {
    const b = bag(v);
    if (!b) { dropped.push(`${where}: an item that is not one`); return null; }
    const { href, actions: acts, instance, ...left } = b;
    if (typeof instance === 'string' && instances.has(instance)) left.instance = instance;
    else if (instance !== undefined) dropped.push(`${where}: an item of an unknown connection`);
    if (acts !== undefined) left.actions = actions(acts, where);
    if (href !== undefined && link(href, where)) left.href = href;
    const out = fit(CardItem, left, (f) => dropped.push(`${where}: an item's ${f}`));
    if (!out) dropped.push(`${where}: an item`);
    return out;
  };
  const list = (b: Bag, where: string, ids: Set<string>): CardBlock | null => {
    const given = Array.isArray(b.items) ? b.items : [];
    const items: CardItem[] = [];
    for (const i of given) {
      const x = item(i, where);
      if (!x) continue;
      if (ids.has(x.id)) dropped.push(`${where}: two items with one id`);
      else if (items.length === MAX_ITEMS) { dropped.push(`${where}: more than ${MAX_ITEMS} items`); break; } else { ids.add(x.id); items.push(x); }
    }
    const more = (typeof b.more === 'number' && b.more > 0 ? Math.floor(b.more) : 0) + given.length - items.length;
    const ok = CardBlock.safeParse({ type: 'list', ...(typeof b.title === 'string' ? { title: b.title.slice(0, 80) } : {}), items, ...(more ? { more } : {}) });
    return ok.success ? ok.data : null;
  };
  const block = (v: unknown, where: string, ids: Set<string>): CardBlock | null => {
    const b = bag(v);
    if (b?.type === 'list') return list(b, where, ids);
    if ((b?.type === 'qr' || b?.type === 'code') && manifest.place === 'board') { dropped.push(`${where}: a pairing code on the board`); return null; }
    const ok = CardBlock.safeParse(v);
    if (!ok.success) dropped.push(`${where}: a block`);
    return ok.success ? ok.data : null;
  };
  /** A face's own part: kept whole or left out whole, and then the blocks are drawn. */
  const face = (kind: unknown, data: unknown, where: string): Bag => {
    if (data === undefined) return kind === undefined ? {} : { kind };
    try { if (JSON.stringify(data).length <= MAX_DATA) return { data, ...(kind === undefined ? {} : { kind }) }; } catch { /* a loop: not JSON */ }
    dropped.push(`${where}: data that is not JSON, or over 64 KiB`);
    return {};
  };

  if (!Array.isArray(raw)) return { cards, dropped: ['cards() did not return a list'], over: 0 };
  for (const v of raw.slice(0, MAX_READ)) {
    const c = bag(v);
    const where = typeof c?.id === 'string' ? c.id.slice(0, 32) : 'a card';
    if (!c) { dropped.push('a card that is not one'); continue; }
    if (c.instance !== undefined && !(typeof c.instance === 'string' && instances.has(c.instance))) { dropped.push(`${where}: a card of an unknown connection`); continue; }
    const { data, kind, blocks, actions: acts, ...left } = c;
    const ids = new Set<string>();
    const kept = (Array.isArray(blocks) ? blocks : []).map((b) => block(b, where, ids)).filter((b) => b !== null);
    if (kept.length > MAX_BLOCKS) dropped.push(`${where}: more than ${MAX_BLOCKS} blocks`);
    Object.assign(left, face(kind, data, where), { blocks: kept.slice(0, MAX_BLOCKS) }, acts === undefined ? {} : { actions: actions(acts, where) });
    const card = fit(CardDraft, left, (f) => dropped.push(`${where}: its ${f}`));
    const key = `${card?.instance ?? ''} ${card?.id}`;
    if (!card) dropped.push(`${where}: the card`);
    else if (seen.has(key)) dropped.push(`${where}: two cards with one id`);
    else { seen.add(key); cards.push(card); }
  }
  const placed = shared(cards), over = cards.length - placed.length + Math.max(0, raw.length - MAX_READ);
  if (over) dropped.push(`${over} cards over the ${MAX_CARDS} there is room for`);
  return { cards: placed, dropped, over };
}

/** The items of a card that wait for the owner. A `needs-you` card with none waits itself, its headline saying why. */
export const waiting = (card: Pick<CardDraft, 'blocks'>): CardItem[] => card.blocks.flatMap((b) => (b.type === 'list' ? b.items.filter((i) => i.tone === 'needs-you') : []));
