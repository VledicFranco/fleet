// What a card shows, on the canvas or opened: the plugin's own face for its kind, when it has one (registry.ts), else its
// blocks. A face that throws is replaced by the blocks, and says so in the console: one plugin never takes the page down.
import { cardSays, Glyph, itemOf, Safe, useMoved } from '../kit/index.ts';
import { openLink, pressOf, useGoingIn } from './act.ts';
import { Blocks, type Seen } from './Blocks.tsx';
import { FACES } from './registry.ts';

export function Body(seen: Seen) {
  const { plugin, card, where, now, lost } = seen;
  const moved = useMoved(cardSays(card)), going = useGoingIn(plugin.id, card);
  const blocks = <Blocks seen={seen} />;
  // One row has no room for a picture.
  const Face = card.kind && !(where === 'card' && card.size === 's') && Object.hasOwn(FACES, plugin.id) && Object.hasOwn(FACES[plugin.id], card.kind) ? FACES[plugin.id][card.kind] : null;
  if (!Face) return blocks;
  const offered = (id: string, of?: string) => (of === undefined ? card.actions : itemOf(card, of)?.actions)?.find((a) => a.id === id);
  const busy = (id: string, of?: string) => moved || (!offered(id, of)?.href && (lost || going(of ?? null) !== null));
  const act = (id: string, of?: string) => {
    const item = of === undefined ? undefined : itemOf(card, of), action = offered(id, of);
    if (moved || (action && busy(id, of))) return; // meant for another, or the hub would have to do it
    if (action) void pressOf(plugin.id, card, action, of ?? null); else if (item?.href) openLink(item.href);
  };
  // A new card is a new try: what broke the face may have been in the old one. What the face keeps by itself stays.
  return <Safe from={card.at} name={`the face of ${plugin.id}`} instead={blocks}><Face card={card} where={where} now={now} lost={lost} act={act} busy={busy} blocks={blocks} icon={(name, size) => <Glyph icon={name} size={size} />} /></Safe>;
}

