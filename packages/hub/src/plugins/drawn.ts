// What the page and Lysica are shown of a plugin: its cards, checked and with their age, what it is, and its tools' inputs.
import { checkCards, z, type AnyPlugin, type ToolDef } from '@fleet/plugin-kit';
import type { CardDraft, ConnectionInfo, PluginCard, PluginInfo, Tone } from '@fleet/protocol';
import type { Connection } from './connection.ts';
import { inPlugin } from './guard.ts';
import { errorName } from './rules.ts';
import type { Row } from './store.ts';

const CALM: ReadonlySet<Tone> = new Set(['quiet', 'working', 'done']);

/** Those that are on and cannot be read as they are set up, by the names the owner gave them. */
export const missingOf = (mine: readonly Connection[]): string[] => mine.filter((c) => c.row.enabled && !c.drawn).map((c) => c.row.title);

/** The cards of a plugin now, over all its connections (`mine`). */
export function cardsOf(p: AnyPlugin, mine: readonly Connection[], o: { now: Date; zone: string; log(line: string): void }): PluginCard[] {
  const all = mine.filter((c) => c.drawn), missing = missingOf(mine);
  const stray = (e: unknown) => o.log(`its cards: an error nobody waited for (${errorName(e)})`);
  let drawn: ReturnType<typeof checkCards>;
  try { drawn = inPlugin(stray, () => checkCards(p.manifest, p.cards(all.map((c) => c.plain()), { now: o.now, zone: o.zone, missing }), new Set(all.map((c) => c.id)))); } catch (e) {
    o.log(`its cards could not be drawn (${errorName(e)})`);
    // Its own card turns red (ADR-017 §5): what it last showed may no longer be so.
    return [{ id: 'broken', title: p.manifest.title, icon: p.manifest.icon, tone: 'broken', headline: 'It could not be drawn. The hub\'s log names the error', blocks: [], at: null }];
  }
  const { cards, dropped, over } = drawn;
  if (dropped.length) o.log(`left out of its cards: ${[...new Set(dropped)].slice(0, 5).join('; ')}`);
  const shown = cards.map((c) => finished(c, all, missing));
  if (over) shown.push({ id: 'over', title: p.manifest.title, icon: p.manifest.icon, tone: 'unknown', size: 's', headline: `${over} more cards than there is room for are not shown`, blocks: [], at: null });
  return shown;
}

/**
 * A card's age, and on one over every connection the ones it knows nothing of: a merged day must not look free. One
 * connection's card that calls all well from an old read says that it is old: «nobody waits» must not be read as now.
 */
function finished(card: CardDraft, all: readonly Connection[], left: readonly string[]): PluginCard {
  const { at, ...c } = card;
  const ages = (card.instance ? all.filter((x) => x.id === card.instance) : all).map((x) => x.at);
  const oldest = ages.length && ages.every((x) => x !== null) ? ages.reduce((a, b) => (a! < b! ? a : b)) : null;
  const missing = !card.instance && left.length ? `Not known: ${left.join(', ')}` : '';
  const own = all.find((x) => x.id === card.instance);
  const old = own && own.info().health !== 'ok' && CALM.has(c.tone) ? { tone: 'unknown' as const, ...(c.headline ? { headline: `When last read: ${c.headline}`.slice(0, 200) } : {}) } : {};
  return { ...c, ...old, ...(missing ? { coverage: [c.coverage, missing].filter(Boolean).join('. ').slice(0, 300) } : {}), at: at ?? oldest?.toISOString() ?? null };
}

export function infoOf(p: AnyPlugin, noVault: boolean): PluginInfo {
  const m = p.manifest;
  return {
    title: m.title, icon: m.icon, summary: noVault ? `${m.summary} (needs the vault, which is not open)` : m.summary, multiple: m.multiple, place: m.place ?? 'life', fields: [...m.fields], oauth: p.oauth !== undefined,
    tools: Object.entries(p.tools ?? {}).map(([name, t]) => ({ name: toolName(p, name), description: t.description, effect: t.effect, words: t.words })),
  };
}

const toolName = (p: AnyPlugin, name: string): string => `${p.manifest.id.replaceAll('-', '_')}_${name}`;

/**
 * An account of a plugin as the list over all the owner's accounts has it (E-5). `p` undefined: this release does not have
 * its plugin. `c` undefined: this hub does not run it, or not yet.
 */
export function accountOf(row: Row, p: AnyPlugin | undefined, c: Connection | undefined): ConnectionInfo {
  return {
    id: row.id, title: row.title, kind: p?.manifest.kind ?? 'other', domain: row.domain ?? null, purpose: row.purpose ?? p?.manifest.summary ?? null,
    reach: { by: 'plugin', plugin: row.plugin, health: c?.health ?? (p && row.enabled ? 'starting' : 'off'), words: row.words, tools: p ? Object.keys(p.tools ?? {}).map((name) => toolName(p, name)) : [] },
  };
}

/** A tool's input for her MCP server; where there can be several connections, she may name one. */
export function schemaOf(p: AnyPlugin, t: ToolDef<unknown, unknown>): Record<string, unknown> {
  const s = z.toJSONSchema(t.input, { io: 'input' }) as { properties?: Record<string, unknown> } & Record<string, unknown>;
  if (p.manifest.multiple) s.properties = { ...s.properties, connection: { type: 'string', description: 'Only this connection, by its name or id. Left out: all of them together.' } };
  return s;
}
