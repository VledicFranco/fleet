// The page of a login closes by itself once the account is in, and says so then, however long Claude Code took to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, Fragment } from 'react';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { Toasts } from '../kit/index.ts';
import { draw, newPage, wait } from '../page.testkit.ts';
import { useLoginDone } from './login.ts';

const session = (role: string) => ({ id: 's', accountId: 'a', role }) as unknown as SessionInfo;
const account = (status: string) => [{ id: 'a', name: 'personal', status, email: null }] as unknown as AccountInfo[];
function Page({ s, accounts }: { s?: SessionInfo; accounts: AccountInfo[] }) { useLoginDone(s, accounts); return null; }
const view = (accounts: AccountInfo[], s?: SessionInfo) => createElement(Fragment, null, createElement(Page, { s, accounts }), createElement(Toasts));

test('a login that takes long to close still says that the account is ready once the page goes back, and says it once', async () => {
  newPage();
  const p = await draw(view(account('needs-login'), session('login')));
  await p.show(view(account('ready'), session('login')));
  await act(async () => { ui.toast('ok', 'personal is ready'); }); // App.tsx, as it happens
  await wait(6000);
  assert.equal(p.text('toast'), null, 'the session still closes');
  await p.show(view(account('ready')));
  assert.equal(p.text('toast'), 'personal is ready');
  await act(async () => { ui.toast('ok', 'personal is ready'); });
  await wait(5300);
  assert.equal(p.text('toast'), null, 'it stood there once');
  // One that was given up, and a session of the owner's that is gone, say nothing.
  for (const [role, status] of [['login', 'needs-login'], ['worker', 'ready']] as const) {
    const q = await draw(view(account(status), session(role)));
    await q.show(view(account(status)));
    assert.equal(q.text('toast'), null, role);
    await q.close();
  }
  await p.close();
});
