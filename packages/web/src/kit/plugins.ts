// What the page works out from the plugins' state (ADR-017 §5, §6): which items wait for the owner, which are people who
// wrote (H-22), what is wrong with a connection and the one button that mends it, and the keys that name a card across updates. Pure.
import type { CardItem, PluginCard, PluginInstance, PluginState, Tone } from '@fleet/protocol';
import { asTone } from './tone.tsx';

export const cardKey = (plugin: string, card: { instance?: string | undefined; id: string }): string => `${plugin}:${card.instance ?? ''}:${card.id}`;
export const instanceOf = (p: PluginState, id: string | null | undefined): PluginInstance | null => (id ? p.instances.find((i) => i.id === id) : p.info?.multiple === false ? p.instances[0] : null) ?? null;
const listed = (c: PluginCard): CardItem[] => c.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
/** What an item says, and which it is: what its buttons answer. */
export const itemSays = (i: CardItem): string => [i.id, i.title, i.who, i.detail].join('\n');
/** The same for a button of the card itself, which answers all that the card says. Its figures count on by themselves, and ask nothing. */
export const cardSays = (c: PluginCard): string => [c.id, c.title, c.headline, ...c.blocks.map((b) => (b.type === 'text' ? b.text : b.type === 'list' ? b.items.map(itemSays).join('\n') : ''))].join('\n');
export const itemOf = (c: PluginCard, id: string): CardItem | undefined => listed(c).find((i) => i.id === id);

export type Fix = 'login' | 'settings' | 'again';
export interface Trouble { tone: Tone; says: string; fix: Fix | null; label: string }

/** What is the matter with a connection, or null while it reads as it should. A health this page does not know is an error. */
export function troubleOf(p: PluginState, i: PluginInstance): Trouble | null {
  const fix = (f: Fix | null, label = '') => ({ fix: p.info ? f : 'settings' as const, label: p.info ? label : 'Settings' });
  switch (i.health) {
    case 'ok': return null;
    case 'off': return { tone: 'quiet', says: 'Switched off', ...fix('settings', 'Settings') };
    case 'starting': return { tone: 'working', says: i.detail ?? 'Reading for the first time', ...fix(null) };
    case 'setup': return { tone: 'needs-you', says: i.detail ?? 'Its settings are not complete', ...fix('settings', 'Settings') };
    // On the provider's page; else with a new token, which the form takes; else it asks for a new link by itself (a paired phone).
    case 'auth': return { tone: 'needs-you', says: i.detail ?? 'It has to log in again', ...fix(p.info?.oauth ? 'login' : p.info?.fields.some((f) => f.kind === 'secret') ? 'settings' : 'again', 'Reconnect') };
    case 'stale': return { tone: 'unknown', says: i.detail ?? 'It has not answered lately', ...fix('again', 'Try now') };
    default: return { tone: 'broken', says: i.detail ?? 'It cannot be read', ...fix('again', 'Try now') };
  }
}

/** A card's state as drawn: its own, unless what it shows is not known to be true any more. */
export function cardTone(p: PluginState, c: PluginCard): Tone {
  const own = asTone(c.tone), i = instanceOf(p, c.instance);
  const t = i && troubleOf(p, i);
  return !t || own === 'needs-you' ? own : t.tone;
}

/** Connections with a trouble and no card of their own to say it on (a first login, a failed setup, an account in a merged card). */
export const silent = (p: PluginState): Array<{ instance: PluginInstance; trouble: Trouble }> => p.instances
  .filter((i) => i.health !== 'off' && !p.cards.some((c) => c.instance === i.id))
  .flatMap((instance) => { const trouble = troubleOf(p, instance); return trouble ? [{ instance, trouble }] : []; });

/** One thing of a card that waits for the owner: an item, or the card itself when none of its items does. */
export interface Waits { plugin: PluginState; card: PluginCard; item: CardItem | null }
export function waits(plugins: readonly PluginState[]): Waits[] {
  return plugins.flatMap((plugin) => plugin.cards.flatMap((card): Waits[] => {
    const items = listed(card).filter((i) => asTone(i.tone ?? 'quiet') === 'needs-you');
    if (items.length) return items.map((item) => ({ plugin, card, item }));
    return asTone(card.tone) === 'needs-you' ? [{ plugin, card, item: null }] : [];
  }));
}

/**
 * The people who wrote and wait for an answer (H-22): the items their card marks so. News, not a decision: `waits` has none of
 * them, for their tone is quiet, and one that is amber all the same is a decision and stays one. `more`: how many their lists left out.
 */
export function wrote(plugins: readonly PluginState[]): { items: Waits[]; more: number } {
  const said = (i: CardItem) => i.message === true && asTone(i.tone ?? 'quiet') !== 'needs-you';
  const items = plugins.flatMap((plugin) => plugin.cards.flatMap((card) => listed(card).filter(said).map((item): Waits => ({ plugin, card, item }))));
  const more = plugins.flatMap((p) => p.cards).flatMap((c) => c.blocks).reduce((n, b) => n + (b.type === 'list' && b.items.some(said) ? b.more ?? 0 : 0), 0);
  return { items, more };
}
