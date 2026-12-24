// How long a toast stands: what went wrong, and what the owner can go to, waits until they look; what only tells of a moment does not come back.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { ui } from '../data/index.ts';
import { newPage, seen, wait } from '../page.testkit.ts';

const toasts = () => ui.get().toasts.map((x) => x.title);
beforeEach(() => { newPage(); for (const x of ui.get().toasts) ui.dismiss(x.id); });

test('what can be taken back, and what is only so for a moment, runs out while nobody looks: as the owner comes back neither an undo that is over nor what is no longer true stands there again; what went wrong does, and what they can go to', async () => {
  ui.undoable('Archived', async () => undefined);
  ui.toast('ok', 'She will read it when she is done');
  ui.toast('err', 'Your message was not sent');
  await wait(2000);
  assert.equal(toasts().length, 3);
  await seen(false);
  await wait(20_000);
  ui.toast('warn', 'Nothing says that api took your message');
  ui.made('api started', () => undefined);
  assert.deepEqual(toasts(), ['Your message was not sent', 'Nothing says that api took your message', 'api started'], 'at most four stand: what is over takes the place of none');
  await wait(300_000);
  await seen(true);
  await wait(10);
  assert.deepEqual(toasts(), ['Your message was not sent', 'Nothing says that api took your message', 'api started']);
  await wait(12_500);
  assert.deepEqual(toasts(), []);
});

test('looked away for a moment, the owner finds an undo there for what is left of its time, and no longer', async () => {
  ui.undoable('Archived', async () => undefined);
  await wait(2000);
  await seen(false);
  await wait(3000);
  await seen(true);
  await wait(2500);
  assert.deepEqual(toasts(), ['Archived']);
  await wait(600);
  assert.deepEqual(toasts(), []);
});
