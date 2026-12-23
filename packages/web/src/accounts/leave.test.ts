// Adding an account, left before it ended: what ends then closes nothing the owner opened since and goes nowhere.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { NodeInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { answered, draw, hub, newPage, put } from '../page.testkit.ts';
import { AddAccountDialog } from './index.ts';

const nodes = [{ id: 'n1', name: 'mini', online: true, roots: ['/w'] }] as unknown as NodeInfo[];
let answer: (r: unknown) => Promise<void>;
let went: string[];
beforeEach(() => {
  newPage();
  ui.close();
  for (const t of ui.get().toasts) ui.dismiss(t.id);
  hub.set('/api/accounts', () => new Promise((yes, no) => { answer = (r) => { if (r instanceof Error) no(r); else yes(r); return answered(); }; }));
  hub.set('/api/accounts/a1/login', () => ({ id: 's1' }));
  went = [];
  put('location', { get hash() { return went.at(-1) ?? '#/'; }, set hash(v: string) { went.push(v); }, protocol: 'http:', host: 'hub.test', replace: (v: string) => { went.push(v); } });
});
const open = async () => { await act(async () => ui.open({ kind: 'add-account' })); return draw(createElement(AddAccountDialog, { nodes, accounts: [] })); };
const account = (status: string) => ({ id: 'a1', nodeId: 'n1', name: 'main', status });

test('a login that opens while the form is still there is gone to; after that it is told, with the way there', async () => {
  let p = await open();
  await p.tap('acc-submit');
  await answer(account('new'));
  assert.deepEqual([went, ui.get().dialog, ui.get().toasts], [['#/session/s1'], null, []]);
  await p.close();
  went = [];
  p = await open();
  await p.tap('acc-submit');
  await p.close(); // Back
  const since = { kind: 'new-session' } as const;
  await act(async () => ui.open(since));
  await answer(account('new'));
  assert.deepEqual([went, ui.get().dialog], [[], since]);
  const told = ui.get().toasts.at(-1)!;
  assert.equal(told.title, 'main can be logged in now');
  await act(async () => told.open!());
  assert.deepEqual(went, ['#/session/s1']);
});

test('one taken over from the computer closes nothing either, and what went wrong is told', async () => {
  const since = { kind: 'new-session' } as const;
  for (const [ends, says] of [[account('ready'), 'main is ready'], [new Error('No such folder.'), 'main: that did not work'], [new TypeError('Failed to fetch'), 'No answer about main']] as const) {
    const p = await open();
    await p.tap('acc-adopt-default');
    await p.close();
    await act(async () => ui.open(since));
    await answer(ends);
    assert.deepEqual([went, ui.get().dialog, ui.get().toasts.at(-1)?.title], [[], since, says]);
  }
});
