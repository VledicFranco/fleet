// A page put in the place of the one that asks (navigate(path, instead): a connection's card in its form's place): over the canvas
// as that one was, never on a page the owner has left or closed, and after a dialog that stands over it. The history is
// Chromium's, as history.testkit.ts walks it.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { happens, wait } from '../page.testkit.ts';
import { closePanel, navigate } from './route.ts';
import { at, canvas, closed, dialog, entries, fresh, land, leftPage, onCanvas, page, settled, tell, vault } from './history.testkit.ts';

beforeEach(fresh);

test('a page put in the place of a panel opened from the canvas is over the canvas too: Escape steps back to it', async () => {
  await vault();
  navigate('/list', '/vault'); // a connection's card in the place of its form
  await tell();
  closePanel();
  await land();
  await settled('fleet', 0);
});

test('a page put in the place of a panel opened from another panel: Escape puts the canvas in its place', async () => {
  await vault();
  navigate('/list');
  await tell();
  navigate('/audit', '/list');
  await tell();
  closePanel();
  await settled('fleet', 2);
});

test('a page asked for in the place of a panel that Escape closes before its turn: the canvas stays, and nothing takes its place', async () => {
  await vault();
  closePanel(); // Escape on a connection's «connecting» page
  navigate('/list', '/vault'); // its card comes before the step out of the panel lands
  await land();
  await settled('fleet', 0);
});

test('a page asked for in the place of a panel under a dialog waits for the dialog, and the last one asked takes the panel\'s place', async () => {
  await vault();
  await dialog(true); // N, over a connection's «connecting» page
  navigate('/list', '/vault'); // its card comes
  await tell();
  assert.equal(page.text('route'), 'vault');
  assert.equal((history.state as { dialog?: boolean }).dialog, true);
  navigate('/audit', '/vault'); // and then its own page
  await dialog(false); // cancelled
  await wait(10);
  await land(); // off the dialog's entry, and then the page in the panel's place
  assert.equal(page.text('route'), 'audit');
  assert.equal(at, 1);
  closePanel(); // over the canvas, as the panel was
  await land();
  await settled('fleet', 0);
});

test('a page asked for in the place of a panel under a dialog that the owner closes with Back comes once the dialog has', async () => {
  await vault();
  await dialog(true);
  navigate('/list', '/vault');
  history.back();
  await land();
  assert.equal(closed, 1);
  assert.equal(page.text('route'), 'vault');
  await dialog(false);
  await wait(10);
  await tell();
  await settled('list', 1);
});

test('a page asked for in the place of a panel that the page under a dialog left, or that closed with the dialog: nothing takes its place', async () => {
  await vault();
  await dialog(true);
  navigate('/list', '/vault');
  navigate('/audit'); // the form opened what it made, in its own place
  await tell();
  await dialog(false);
  await wait(10);
  await tell();
  await settled('audit', 2);

  onCanvas();
  await vault();
  await dialog(true);
  closePanel(); // a login finished under the New session form
  navigate('/list', '/vault');
  await dialog(false);
  await wait(10);
  await land();
  await land();
  assert.ok(!entries.some((e) => e.hash === '#/list'), 'the page that was to take the panel\'s place showed');
  await settled('fleet', 0);
});

test('a page asked for in the place of a panel on a dialog\'s entry with no dialog open: off that entry first, then in the panel\'s place', async () => {
  await vault();
  history.pushState({ ...(history.state as object), dialog: true }, ''); // come back to by Forward
  navigate('/list', '/vault');
  await land();
  await settled('list', 1);
});

test('a page asked for in the place of a panel once the step out of it has landed, before the page is told: the canvas stays', async () => {
  await vault();
  closePanel(); // Escape on a connection's «connecting» page
  await land(() => navigate('/list', '/vault')); // its card, between the landing and its hashchange
  await settled('fleet', 0);
});

test('a page asked for in the place of one the owner has just left, before the page is told: the page the owner went to stays', async () => {
  await vault();
  navigate('/audit'); // a link
  navigate('/list', '/vault'); // the card, before the hashchange
  await tell();
  await settled('audit', 2);

  onCanvas();
  await vault();
  navigate('/audit');
  await tell();
  closePanel(); // Escape on a panel opened from another: the canvas in its place
  navigate('/list', '/audit');
  await tell();
  await settled('fleet', 2);
});

test('pages asked for in the place of a panel while a step is on its way: the last one asked comes', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10); // the step off the dialog's entry is on its way
  navigate('/audit', '/vault'); // the connection's own page, after its timer
  navigate('/list', '/vault'); // and then its card
  await land();
  await settled('list', 1);
});

test('a page asked for by a panel the owner has left, once the page was told of the move: the page the owner went to stays', async () => {
  await vault();
  navigate('/audit'); // a link
  await tell(); // the page is told, and the form's own effect still runs after (React)
  navigate('/list', '/vault');
  await settled('audit', 2);
});

test('a page asked for in the place of a panel whose close waits for the dialog just closed over it: nothing takes its place, even for a moment', async () => {
  await vault();
  await dialog(true);
  closePanel(); // a login finished under the New session form
  await dialog(false); // its cleanup has not run yet
  navigate('/list', '/vault');
  await wait(10);
  await land();
  await land();
  assert.ok(!entries.some((e) => e.hash === '#/list'), 'the page that was to take the panel\'s place showed');
  await settled('fleet', 0);
});

test('a page asked for, a link, and a page asked for again while a step is on its way: the last ask comes after the link, and finds the panel gone', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10); // the step off the dialog's entry is on its way
  navigate('/audit', '/vault');
  navigate('/accounts'); // a link
  navigate('/list', '/vault');
  await land();
  await tell();
  assert.equal(entries[1].hash, '#/vault', 'the panel stays where it was, under the page the link opened');
  await settled('accounts', 2);
});

test('a step that left the page drops the page asked for meanwhile: a later dialog that closes does not bring it', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10); // the step off the dialog's entry is on its way
  navigate('/list', '/vault');
  leftPage(); // the step left the page
  await happens('pageshow', { persisted: true }); // and Forward brought it back from the browser's cache
  await dialog(true);
  await dialog(false);
  await wait(10);
  await land();
  await settled('vault', 1);
});

test('a page asked for twice in a queue that a closed dialog asked for again, with a link between: the last ask comes after the link', async () => {
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10); // the step off the dialog's entry is on its way
  await dialog(true); // N, before the landing: its entry waits
  navigate('/audit', '/vault'); // the connection's own page, in the queue
  await dialog(false); // cancelled: its cleanup asks for that page again
  await wait(10);
  navigate('/accounts'); // a link
  navigate('/list', '/vault'); // the card
  await land();
  await tell();
  assert.equal(entries[1].hash, '#/vault', 'the panel stays where it was, under the page the link opened');
  await settled('accounts', 2);

  onCanvas();
  await vault();
  await dialog(true);
  await dialog(false);
  await wait(10);
  await dialog(true);
  navigate('/audit', '/vault');
  await dialog(false);
  await wait(10);
  closePanel(); // Escape
  navigate('/list', '/vault'); // the card, after the Escape
  await land();
  await land();
  assert.ok(!entries.some((e) => e.hash === '#/list' || e.hash === '#/audit'), 'a page asked for after Escape took the panel\'s place');
  await settled('fleet', 0);
});

test('a page asked for by an address that is no page of Fleet\'s, or by the canvas: nothing is put in the canvas\'s place', async () => {
  await canvas();
  navigate('/list', '/no-such-page');
  navigate('/list', '');
  navigate('/list', '/');
  await tell();
  await settled('fleet', 0);
});
