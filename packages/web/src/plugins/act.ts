// Running what a plugin's card offers, the same from the canvas, the tray and a panel (ADR-017 §6): a button of a card or an
// item, a link (opened in a tab of its own, with no way back to this page), and the one button that mends a connection.
import { useSyncExternalStore } from 'react';
import type { CardAction, PluginCard } from '@fleet/protocol';
import { errorText, newMark, notAnswered, pluginsApi, ui, unanswered, type Press } from '../data/index.ts';
import { connectionPath, navigate, type Fix } from '../kit/index.ts';

export const openLink = (href: string): void => { window.open(href, '_blank', 'noopener,noreferrer'); };

/** The presses under way: of which item (or card), and which of its buttons. From the tap until the hub answered: the card has changed by then. */
let going: ReadonlyMap<string, string> = new Map();
const watchers = new Set<() => void>();
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
function mark(of: string, action: string | null): void {
  const next = new Map(going);
  if (action === null) next.delete(of); else next.set(of, action);
  going = next;
  for (const w of watchers) w();
}
const placeOf = (plugin: string, instance: string | null | undefined, card: string, item: string | null) => JSON.stringify([plugin, instance ?? null, card, item]);

/** The button of this item, or of the card itself, that was pressed and has no answer yet. */
export const useGoing = (plugin: string, card: PluginCard, item: string | null): string | null => useSyncExternalStore(watch, () => going.get(placeOf(plugin, card.instance, card.id, item)) ?? null);
/** The same for all of a card's items, for a plugin's own face. */
export function useGoingIn(plugin: string, card: PluginCard): (item: string | null) => string | null {
  const now = useSyncExternalStore(watch, () => going);
  return (item) => now.get(placeOf(plugin, card.instance, card.id, item)) ?? null;
}

/** Runs it after its question, if it has one. Resolves once it ran, failed (said in a toast) or was left for later. */
export async function press(p: Press, label: string, confirm?: string): Promise<void> {
  const of = placeOf(p.plugin, p.instance, p.card, p.item);
  const run = async () => {
    if (going.has(of)) return;
    mark(of, p.action);
    try {
      const { message, undo } = await pluginsApi.press(p, newMark());
      if (undo) ui.undoable(message ?? `${label}: done`, () => pluginsApi.undo(undo, newMark())); else if (message) ui.toast('ok', message);
    } finally { mark(of, null); }
  };
  if (confirm) { ui.open({ kind: 'confirm', danger: true, title: `${label}?`, body: confirm, confirmLabel: label, onConfirm: run }); return; }
  try { await run(); } catch (e) { ui.toast('err', notAnswered(e), errorText(e)); }
}

export function pressOf(plugin: string, card: PluginCard, action: CardAction, item: string | null): Promise<void> {
  if (action.href) { openLink(action.href); return Promise.resolve(); }
  return press({ plugin, instance: card.instance ?? null, card: card.id, item, action: action.id, at: card.at }, action.label, action.confirm);
}

/** Logs in on the provider's page when this connection has one; otherwise its settings are where it is mended. */
export async function logIn(id: string): Promise<void> {
  try {
    const { url } = await pluginsApi.login(id);
    if (url) location.assign(url); else navigate(connectionPath(id));
  } catch (e) { ui.toast('err', 'That login did not start', errorText(e)); navigate(connectionPath(id)); }
}

/** What a toast says of a «Read now» that failed: it answered nothing. */
export const notRead = (e: unknown): string => (unanswered(e) ? 'It may not have been read' : 'It was not read');

/** `says`: of a failure; it is an answer to what the connection asked, unless told otherwise. */
export async function mend(id: string, fix: Fix, says = notAnswered): Promise<void> {
  if (fix === 'settings') { navigate(connectionPath(id)); return; }
  if (fix === 'login') { await logIn(id); return; }
  try { await pluginsApi.again(id); } catch (e) { ui.toast('err', says(e), errorText(e)); }
}
