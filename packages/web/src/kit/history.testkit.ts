// The browser's history as Chromium walks it, and a page that shows its route, for the routing tests (route.test.ts and
// route-replace.test.ts). A step back lands a moment after it is asked; here it lands when the test says (`land`), so the
// order of a timer, a key and a landing in each case is set on purpose rather than by the speed of the machine.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { draw, happens, happensNow, newPage, put, wait, type Drawn } from '../page.testkit.ts';
import { freshPage, navigate, parseRoute, useBackCloses, useRoute } from './route.ts';

interface Kept { hash: string; state: unknown }
/** The entries of the history, the one on show, and how many steps back are on their way. */
export let entries: Kept[] = [], at = 0, asked = 0;
/** What the browser tells the page once the script has run: an address changed by the page itself. */
const told: string[] = [];
/**
 * As Chromium does it: a new address says popstate at once and hashchange after; the address on show makes no entry,
 * says nothing and keeps its state, and put in its own place (replace) says popstate alone and keeps its state.
 */
const goTo = (hash: string, instead: boolean) => {
  const was = entries[at].hash;
  if (hash === was && !instead) return;
  if (instead) entries[at] = { hash, state: hash === was ? entries[at].state : null };
  else { entries = [...entries.slice(0, at + 1), { hash, state: null }]; at++; }
  happensNow('popstate');
  if (hash !== was) told.push('hashchange');
};
put('history', {
  get state() { return entries[at].state; },
  pushState(state: unknown) { entries = [...entries.slice(0, at + 1), { hash: entries[at].hash, state }]; at++; },
  replaceState(state: unknown) { entries[at] = { ...entries[at], state }; },
  back() { asked++; },
});
put('location', {
  get hash() { return entries[at].hash; },
  set hash(v: string) { goTo(v, false); },
  replace(v: string) { goTo(v, true); },
  protocol: 'http:', host: 'hub.test',
});
/** The browser tells the page of the addresses it changed. */
export const tell = async (): Promise<void> => { while (told.length) await happens(told.shift()!); };
/**
 * The oldest step back asked lands: the browser says popstate, and hashchange when the address is another. `between`: what
 * runs after the popstate and before the hashchange, which the browser tells in a task of its own.
 */
export async function land(between?: () => void): Promise<void> {
  assert.ok(asked > 0, 'no step back was on its way');
  asked--;
  const was = entries[at].hash;
  at--;
  await happens('popstate');
  between?.();
  if (entries[at].hash !== was) await happens('hashchange');
  await tell();
}

/** How often a landing told the dialog it was closed by Back. */
export let closed = 0;
function Page({ dialog }: { dialog: boolean }) {
  useBackCloses(dialog, () => { closed++; });
  return createElement('p', { 'data-testid': 'route' }, useRoute().name);
}
export let page: Drawn;
/** The page, drawn where the address says (the canvas, as a case starts), with no dialog open. */
export async function canvas(): Promise<void> {
  page = await draw(createElement(Page, { dialog: false }));
}
/** The canvas, then the vault opened from it. */
export async function vault(): Promise<void> {
  await canvas();
  navigate('/vault');
  await tell();
  assert.equal(page.text('route'), 'vault');
}
/** A dialog over the page, open or closed. */
export const dialog = (open: boolean): Promise<void> => page.show(createElement(Page, { dialog: open }));
/**
 * Everything asked has landed and nothing is left to land or to tell (an address a timer changed is told, then the page has
 * the time to go on from it); the page is where `name` says, as its address is, `where` entries from the start.
 */
export async function settled(name: string, where: number): Promise<void> {
  await wait(50);
  await tell();
  await wait(50);
  assert.deepEqual(told, [], 'the address changed again after it had been told');
  assert.equal(asked, 0, 'a step back nobody waited for');
  assert.equal(page.text('route'), name);
  assert.equal(parseRoute(entries[at].hash).name, name);
  assert.equal(at, where);
  await page.close();
}

/** For each case's beforeEach: a page just loaded, on the canvas, with nothing left of the case before. */
export function fresh(): void {
  newPage();
  freshPage();
  onCanvas();
  asked = 0;
  told.length = 0;
  closed = 0;
}
/** The history starts again, on the canvas (a second part of a case). */
export function onCanvas(): void {
  entries = [{ hash: '#/', state: null }];
  at = 0;
}
/** The browser loads the page again: its history is as it was, and what the page knew is gone. */
export async function reload(): Promise<void> {
  await page.close();
  newPage();
  freshPage();
  await canvas();
}
/** The step on its way left the page, and Forward brought it back from the browser's cache: no popstate comes for it. */
export function leftPage(): void { asked = 0; }
