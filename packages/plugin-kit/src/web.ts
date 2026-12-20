// @fleet/plugin-kit/web (ADR-017): a plugin's own way to draw one of its cards, for when the common blocks are not
// enough. The page hands a face all it may use; a face that throws is replaced by the card's blocks, and one that cannot use
// its card returns them itself. Types only: nothing here ships in the page.
import type { ComponentType, ReactElement, ReactNode } from 'react';
import type { PluginCard } from '@fleet/protocol';

export interface FaceProps {
  card: PluginCard;
  /** `card`: on the canvas, in the card's fixed box. `panel`: opened, with room and its own scroll. */
  where: 'card' | 'panel';
  /** Ticks every half minute. */
  now: Date;
  /** The hub is out of reach: the card is as it was, and `act` only opens links. A face shows its other buttons as off. */
  lost: boolean;
  /**
   * Runs one of the card's or an item's actions as the owner, or opens it when it is a link. A face writes no address
   * itself (G-PLUGIN refuses one): every link is an item's or an action's, where the hub checked it.
   */
  act(action: string, item?: string): void;
  /** Pressing that one does nothing now: the press before it has no answer yet, the list just moved, or the hub is away (a link still opens then). */
  busy(action: string, item?: string): boolean;
  /** The card's blocks as the page draws them: what a face returns when `data` is no shape it knows, or where it has nothing better (a face for the opened card alone returns them on the canvas). */
  blocks: ReactElement;
  /** One of the page's icons. */
  icon(name: string, size?: number): ReactNode;
}

/** The `./web` half of a plugin exports `faces`: by the card's `kind`. */
export type Faces = Record<string, ComponentType<FaceProps>>;
