// The page of a login closes by itself once the account is in, and says so then, however long Claude Code took to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, Fragment } from 'react';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { sessionPath, Toasts, whenText } from '../kit/index.ts';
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

test('a login into an account that is out of usage is done too: its page closes, and says that it is logged in and when it has usage again', async (t) => {
  const went: string[] = [];
  t.mock.method(location, 'replace', (to: string) => { went.push(to); });
  t.after(() => { location.hash = '#/'; });
  const reset = new Date(Date.now() + 3 * 3_600_000).toISOString();
  for (const [more, says] of [
    [{ usage: { weekPct: 40, sessionPct: 100, sessionResetsAt: reset, observedAt: new Date().toISOString(), source: 'statusline' } }, `personal is logged in, out of usage until ${whenText(reset)}`],
    [{ usage: null, depletedReason: 'usage at 100%', depletedUntil: reset }, 'personal is logged in, its usage is being read'],
    [{ usage: { weekPct: 60, observedAt: new Date().toISOString(), source: 'probe' }, depletedReason: "You've hit your Opus weekly limit · resets 3am (UTC)", depletedUntil: reset }, 'personal is logged in, out of usage · resets 3am (UTC)'],
  ] as const) {
    newPage();
    went.length = 0;
    location.hash = `#${sessionPath('s')}`;
    const spent = account('depleted').map((a) => ({ ...a, ...more })) as AccountInfo[];
    const p = await draw(view(account('needs-login'), session('login')));
    await p.show(view(spent, session('login')));
    assert.deepEqual([p.text('toast'), went], [null, []], 'its session still closes');
    await p.show(view(spent));
    assert.equal(p.text('toast'), says);
    assert.deepEqual(went, ['#/'], 'the page closes, once');
    await p.close();
  }
});
