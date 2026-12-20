// A button of a plugin's card, or of one of its items: it shows at once that it was pressed, and neither it nor its
// neighbours can be pressed again until the hub answered. A link says the host it goes to.
import type { CardAction, PluginCard } from '@fleet/protocol';
import { AnswerButton, cardSays, Glyph, Host, itemOf, itemSays } from '../kit/index.ts';
import { pressOf, useGoing } from './act.ts';

export function ActButton({ plugin, card, item, action: a, lost, small, testId }: {
  plugin: string; card: PluginCard; item: string | null; action: CardAction; lost: boolean; small?: boolean; testId: string;
}) {
  const going = useGoing(plugin, card, item);
  const of = item === null ? undefined : itemOf(card, item);
  const off = going !== null && !a.href;
  return (
    // Off without `disabled`, which would take the focus from whoever pressed it with the keyboard.
    <AnswerButton answers={of ? itemSays(of) : cardSays(card)} className={`btn${small ? ' btn-small' : ''}${a.primary ? ' btn-primary' : ''}`} disabled={lost && !a.href} aria-disabled={off || undefined} aria-busy={going === a.id || undefined}
      onClick={() => { if (!off) void pressOf(plugin, card, a, item); }} data-testid={testId}>{a.icon && <Glyph icon={a.icon} size={small ? 13 : 15} />} {a.label}{a.href && <Host href={a.href} />}</AnswerButton>
  );
}
