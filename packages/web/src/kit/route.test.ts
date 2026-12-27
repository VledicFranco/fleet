// The page's routing: a dialog's own entry of the history, a panel closed by a step back, what comes while a step is on its
// way, and every link to a page of Fleet a PageLink. The history is Chromium's, as history.testkit.ts walks it; a page put in
// the place of the one on show: route-replace.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { draw, happens, wait } from '../page.testkit.ts';
import { cameAnew, closePanel, loadedThere, navigate } from './route.ts';
import { PageLink } from './widgets.tsx';
import { asked, at, canvas, closed, dialog, fresh, land, leftPage, onCanvas, page, reload, settled, tell, vault } from './history.testkit.ts';

beforeEach(fresh);

test('an Escape that comes before a closed dialog\'s entry is gone closes the panel: it steps off that entry first', async () => {
  await vault();
  await dialog(true);
  await dialog(false); // its own step off its entry waits for a timer
  closePanel();
  await land(); // off the dialog's entry, before that timer: on the vault's own, same address
  assert.equal(page.text('route'), 'vault');
  await wait(10); // the dialog's timer finds the step out of the panel on its way and asks for none of its own
  await land();
  await settled('fleet', 0);
});

test('Escape before the closed dialog\'s timer, and the timer before the landing: the order Chromium keeps', async () => {
  // The dialog's timer is due from the moment it closes, so it fires before any step back lands (40 times in 40, probed).
  await vault();
  await dialog(true);
  await dialog(false);
  closePanel(); // Escape: off the dialog's entry
  await wait(10); // the dialog's own step waits for that one, and does not ask a second
  assert.equal(asked, 1);
  await land();
  await land();
  await settled('fleet', 0);
});

test('the same Escape once the dialog\'s own step is on its way waits for it, and does not step twice', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10); // the dialog's timer: a step off its entry
  closePanel();
  closePanel(); // a second Escape
  await land();
  await land();
  await settled('fleet', 0);
});

test('a page asked for while the step off a dialog\'s entry is on its way is not undone when the step lands', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10);
  navigate('/list');
  assert.equal(page.text('route'), 'vault');
  await land();
  assert.equal(page.text('route'), 'list');
  history.back(); // the owner's Back returns to the vault
  await land();
  await settled('vault', 1);
});

test('Escape, then a key for another page, before the step out of the panel lands: the other page shows, over the canvas', async () => {
  await vault();
  closePanel();
  navigate('/list');
  await land();
  await settled('list', 1);
});

test('a panel asked to close under an open dialog closes once the dialog has, unless the page went on from the dialog', async () => {
  await vault();
  await dialog(true);
  closePanel(); // a login finished under the New session form
  assert.equal(asked, 0);
  assert.equal(page.text('route'), 'vault');
  await dialog(false);
  await wait(10);
  await land();
  await land();
  await settled('fleet', 0);

  onCanvas();
  await vault();
  await dialog(true);
  closePanel();
  navigate('/list'); // the form opened what it made, in the dialog's place
  await tell();
  await dialog(false);
  await settled('list', 2);
});

test('a panel closed once its dialog closed is closed once: opened again, a dialog cancelled over it leaves it open', async () => {
  await vault();
  await dialog(true);
  closePanel(); // a login finished under the New session form
  await dialog(false);
  await wait(10);
  await land();
  await land();
  assert.equal(page.text('route'), 'fleet');
  navigate('/vault'); // the same panel, later
  await tell();
  await dialog(true);
  await dialog(false); // cancelled
  await wait(10);
  await land();
  await settled('vault', 1);
});

test('the page loaded again with a dialog open: it steps off the dialog\'s entry by itself, and one Back then leaves the page', async () => {
  await vault();
  await dialog(true);
  await reload();
  assert.equal(page.text('route'), 'vault');
  assert.equal(asked, 1, 'off the entry of a dialog that is not there any more');
  await land();
  history.back(); // the owner's
  await land();
  await settled('fleet', 0);
});

test('a dialog opened before that step has landed keeps an entry of its own; a page loaded again with none open takes no step', async () => {
  await vault();
  await dialog(true);
  await reload();
  await dialog(true); // N
  await land();
  assert.deepEqual([closed, page.text('route'), (history.state as { dialog?: boolean }).dialog, at], [0, 'vault', true, 2]);
  await dialog(false);
  await wait(10);
  await land();
  await page.close();

  fresh();
  await vault();
  await reload();
  assert.equal(asked, 0);
  await settled('vault', 1);
});

test('a dialog\'s entry come back to by Forward, with no dialog open: Escape steps off it, then out', async () => {
  await vault();
  history.pushState({ ...(history.state as object), dialog: true }, '');
  closePanel();
  await land();
  await land();
  await settled('fleet', 0);
});

test('a dialog opened on a dialog\'s entry come back to by Forward or a reload takes that entry, and leaves no second', async () => {
  await vault();
  history.pushState({ ...(history.state as object), dialog: true }, '');
  await dialog(true); // N
  await dialog(false); // and cancelled
  await wait(10);
  await land();
  await settled('vault', 1);
});

test('a step that left the page, which Forward brings back from the browser\'s cache, holds nothing up', async () => {
  await vault();
  closePanel();
  leftPage(); // the step left the page: no popstate comes
  await happens('pageshow', { persisted: true });
  navigate('/list');
  await tell();
  await settled('list', 2);
});

test('a panel asked to close under a dialog that the owner closes with Back closes as well: the owner is still on it', async () => {
  await vault();
  await dialog(true);
  closePanel();
  history.back(); // the owner's Back (or a phone's back gesture) closes the dialog and keeps the page under it
  await land();
  assert.equal(closed, 1);
  await dialog(false);
  await wait(10);
  await land();
  await settled('fleet', 0);
});

test('a dialog opened while a step is on its way keeps its entry: the landing does not take it, nor close the dialog', async () => {
  await vault();
  closePanel(); // Escape
  await dialog(true); // N, before the step out of the panel lands
  assert.equal(asked, 1);
  await land();
  assert.equal(closed, 0);
  assert.equal(page.text('route'), 'fleet');
  assert.equal((history.state as { dialog?: boolean }).dialog, true);
  await dialog(false);
  await wait(10);
  await land();
  await settled('fleet', 0);
});

test('a page key and Escape while a step is on its way: the page opens and closes over the canvas, and no entry is left twice', async () => {
  await vault();
  closePanel();
  navigate('/list');
  closePanel();
  await land(); // on the canvas: the list opens, marked as opened from it, and the Escape steps back out of it
  await land();
  await settled('fleet', 0);
});

test('a link to a page of Fleet pressed while a step is on its way waits for it; with a modifier it is the browser\'s', async () => {
  await vault();
  closePanel();
  let went = 0;
  const link = await draw(createElement(PageLink, { to: '/list', onGo: () => { went++; }, 'data-testid': 'go' }, 'the list'));
  let prevented = 0;
  const press = (more: object = {}) => link.fire('go', 'onClick', { button: 0, defaultPrevented: false, preventDefault: () => { prevented++; }, ...more });
  for (const key of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) await press({ [key]: true });
  await press({ button: 1 });
  assert.equal(prevented, 0);
  assert.equal(went, 0);
  await press();
  assert.equal(prevented, 1);
  assert.equal(went, 1);
  assert.equal(page.text('route'), 'vault');
  await land();
  await tell();
  await link.close();
  await settled('list', 1);
});

test('asking for the page on show keeps its entry and its mark: Escape then steps back to the canvas', async () => {
  await vault();
  navigate('/vault'); // its card on the canvas, or its key, with the vault already open beside it
  await tell();
  closePanel();
  await land();
  await settled('fleet', 0);
});

test('a dialog opened and closed again while a step is on its way leaves nothing: no entry of its own, no listener', async () => {
  await vault();
  closePanel(); // Escape
  await dialog(true);
  await dialog(false); // before the step out of the vault lands
  await land();
  assert.notEqual((history.state as { dialog?: boolean } | null)?.dialog, true);
  await settled('fleet', 0);
});

test('Escape, then a key that opens a dialog, while a closed dialog\'s step is on its way: the panel closes, the dialog opens over the canvas', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10); // its step off its entry is on its way
  assert.equal(asked, 1);
  closePanel(); // Escape: no dialog stands over the panel now
  await dialog(true); // N: the New session form
  await land(); // off the closed dialog's entry, onto the vault's
  await land(); // out of the vault
  assert.equal(page.text('route'), 'fleet');
  assert.equal((history.state as { dialog?: boolean }).dialog, true);
  assert.equal(at, 1);
  await dialog(false);
  await wait(10);
  await land();
  await settled('fleet', 0);
});

test('every link to a page of Fleet in the source is a PageLink: a plain one is undone by a step on its way', () => {
  const src = path.join(import.meta.dirname, '..');
  const plain = (fs.readdirSync(src, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|testkit/.test(f))
    .flatMap((f) => fs.readFileSync(path.join(src, f), 'utf8').split('\n').map((line, i) => ({ f, at: `${f}:${i + 1}`, line })))
    .filter(({ f, line }) => /href\s*=\s*\{?\s*['"`]\/?#/.test(line) && !(path.basename(f) === 'widgets.tsx' && line.includes('href={`#${to}`}')))
    .map(({ at }) => at);
  assert.deepEqual(plain, []);
  for (const plainLink of ['href="#/vault"', "href={'#/vault'}", 'href={"#/vault"}', 'href={ `#/session/${id}` }', 'href="/#/vault"', 'href = "#/vault"', "location.href = '#/vault'"]) {
    assert.match(plainLink, /href\s*=\s*\{?\s*['"`]\/?#/);
  }
});

test('a link whose own handler took the press is left to it: no page, and nothing done first', async () => {
  await canvas();
  let went = 0, prevented = 0;
  const link = await draw(createElement(PageLink, { to: '/list', onGo: () => { went++; }, onClick: (e) => e.preventDefault(), 'data-testid': 'own' }, 'the list'));
  const event = { button: 0, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; prevented++; } };
  await link.fire('own', 'onClick', event);
  assert.equal(prevented, 1);
  assert.equal(went, 0);
  await link.close();
  await settled('fleet', 0);
});

test('a panel asked to close under a dialog that is gone when its turn comes closes then, not after some later dialog', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10); // its step off its entry is on its way
  await dialog(true); // another dialog: its entry waits for the step
  closePanel(); // a login finished under it
  await dialog(false); // and it is cancelled, all before the step lands
  await wait(10);
  await land();
  await land(); // out of the vault
  await settled('fleet', 0);
});

test('Escape on a just-closed dialog\'s entry, then N before the step lands: the panel closes, the dialog opens over the canvas', async () => {
  await vault();
  await dialog(true);
  await dialog(false); // its timer has not fired
  closePanel(); // Escape: off the closed dialog's entry first
  await dialog(true); // N
  await land();
  await land(); // out of the vault
  assert.equal(page.text('route'), 'fleet');
  assert.equal((history.state as { dialog?: boolean }).dialog, true);
  await dialog(false);
  await wait(10);
  await land();
  await settled('fleet', 0);
});

test('from one panel to the next, Escape puts the canvas in the second\'s place, and does not step back to the first', async () => {
  await vault();
  navigate('/list'); // its key, from the vault
  await tell();
  closePanel();
  await settled('fleet', 2);
});

test('a page opened in a dialog\'s place, over a panel: Escape puts the canvas in its place, and does not step back to the panel', async () => {
  await vault();
  await dialog(true);
  navigate('/list'); // the form opened what it made, in its own place
  await tell();
  await dialog(false);
  closePanel();
  await settled('fleet', 2);
});

test('an address gone to (a key, a button, a link) is told from one come back to by Back: there her conversation is as the owner left it', async () => {
  await canvas();
  assert.deepEqual([cameAnew(), loadedThere()], [true, true], 'a page just loaded');
  navigate('/lysica');
  await tell();
  assert.deepEqual([page.text('route'), cameAnew(), loadedThere()], ['lysica', true, false], 'gone to by the page, whose entry has its mark before the browser tells of it');
  navigate('/vault');
  await tell();
  history.back();
  await land();
  assert.deepEqual([page.text('route'), cameAnew(), loadedThere()], ['lysica', false, false], 'come back to');
  location.hash = '#/audit'; // a link of the browser's own: its entry has no mark yet
  await tell();
  assert.deepEqual([page.text('route'), cameAnew()], ['audit', true]);
  history.back();
  await land();
  assert.deepEqual([page.text('route'), cameAnew()], ['lysica', false]);
  navigate('/vault');
  navigate('/lysica'); // before the browser told of the first
  await tell();
  assert.deepEqual([page.text('route'), cameAnew()], ['lysica', true], 'two in a row: the first to be told of is not taken for the last');
  navigate('/vault');
  await tell();
  navigate('/audit', '/vault');
  await tell();
  assert.deepEqual([page.text('route'), cameAnew()], ['audit', true], 'put in another page\'s place');
  await page.close();
});
