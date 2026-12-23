// New session over time: a model written by its id is asked for before the start, and is there again the next time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { calls, draw, hub, newPage, put } from '../page.testkit.ts';
import { whenText } from '../kit/index.ts';
import { AddAccountDialog } from '../accounts/index.ts';
import { NewSessionDialog } from './index.ts';

interface El { attributes: Record<string, string>; nodeName: string; textContent: string; ownerDocument: unknown; all(): El[] }
const page = document as unknown as { body: El; createElement(name: string): object; querySelector: unknown };
const nodes = [{ id: 'n1', name: 'mini', online: true, roots: ['/w'] }] as unknown as NodeInfo[];
const accounts = [{ id: 'a1', nodeId: 'n1', name: 'one', status: 'ready' }] as unknown as AccountInfo[];

test('no account of that computer is ready: it says why, that each is used up and until when, and «logged-in» only where a login is what is missing', async () => {
  newPage();
  const make = page.createElement;
  page.body.ownerDocument = page;
  page.querySelector = () => null;
  page.createElement = (name) => Object.assign(make(name), { select: () => undefined, contains: () => true, scrollIntoView: () => undefined });
  for (const path of ['/api/workdirs', '/api/vault', '/api/vault/profiles']) hub.set(path, () => ({ items: [], dirs: [], secrets: [], profiles: [] }));
  const back = new Date(Date.now() + 3_600_000).toISOString();
  const says = async (...all: Array<Partial<AccountInfo>>) => {
    const p = await draw(createElement(NewSessionDialog, { nodes, accounts: all.map((a, i) => ({ id: `a${i}`, nodeId: 'n1', ...a }) as AccountInfo), sessions: [] }));
    const text = page.body.all().find((e) => e.nodeName === 'FORM')!.textContent;
    await p.close();
    return text;
  };
  try {
    const none = 'A session needs a logged-in Claude account.';
    const spent = await says({ name: 'one', status: 'depleted', usage: { sessionPct: 100, sessionResetsAt: back, observedAt: '', source: 'statusline' } }, { name: 'two', status: 'depleted', depletedReason: "You've hit your limit · resets 3am (UTC)" }, { name: 'three', status: 'needs-login' });
    assert.ok(spent.includes(`one is out of usage until ${whenText(back)}, two is out of usage · resets 3am (UTC).`), spent);
    assert.ok(!spent.includes(none));
    assert.ok((await says({ name: 'three', status: 'needs-login' })).includes(none));
  } finally { page.createElement = make; }
});

test('«Other…» asks for the id before it can start, and remembers it once a session started with it; on a phone the folder is not selected as the form opens', async () => {
  newPage();
  const make = page.createElement;
  let selected = 0;
  page.body.ownerDocument = page;
  page.querySelector = () => null;
  page.createElement = (name) => Object.assign(make(name), { select: () => { selected++; }, contains: () => true, scrollIntoView: () => undefined });
  const find = (id: string) => page.body.all().find((e) => e.attributes['data-testid'] === id);
  const props = (e: El) => Object.entries(e).find(([k]) => k.startsWith('__reactProps$'))![1] as unknown as Record<string, (e: object) => void> & { disabled?: boolean; value?: string };
  const form = () => page.body.all().find((e) => e.nodeName === 'FORM')!;
  hub.set('/api/workdirs', () => ({ items: [], dirs: [] }));
  hub.set('/api/vault', () => ({ secrets: [] }));
  hub.set('/api/vault/profiles', () => ({ profiles: [] }));
  hub.set('/api/sessions', () => ({ id: 's1' }));
  const open = () => draw(createElement(NewSessionDialog, { nodes, accounts, sessions: [] }));
  const off = () => props(find('ns-submit')!).disabled;
  try {
    let p = await open();
    assert.equal(selected, 0, 'a finger: no keyboard over the form');
    assert.equal(off(), false);
    await act(async () => props(find('ns-model-custom')!).onClick({}));
    assert.equal(off(), true);
    assert.ok(form().textContent.includes('Write the model\'s id, or pick one above.'), form().textContent);
    await p.close();
    p = await open();
    assert.deepEqual([find('ns-model'), off()], [undefined, false], 'left without an id: the next form is not stuck on it');
    await act(async () => props(find('ns-model-custom')!).onClick({}));
    // One of the short names on the way to a longer id is still being written.
    for (const value of ['opus', 'opus-one', ' my-model-1 ']) { await act(async () => props(find('ns-model')!).onChange({ target: { value } })); assert.equal(props(find('ns-model')!).value, value); }
    assert.equal(off(), false);
    await act(async () => props(form()).onSubmit({ preventDefault: () => undefined }));
    assert.equal(calls.find((c) => c.path === '/api/sessions')?.body.model, 'my-model-1');
    await p.close();
    put('matchMedia', (q: string) => ({ matches: q.includes('fine'), addEventListener: () => undefined, removeEventListener: () => undefined }));
    p = await open();
    assert.deepEqual([props(find('ns-model')!).value, off(), selected], ['my-model-1', false, 1]);
    await p.close();
  } finally {
    page.createElement = make;
    put('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  }
});

test('opened while the page still learns its computers, each form starts from one as soon as it is known, and keeps what was typed meanwhile', async () => {
  newPage();
  const make = page.createElement;
  page.body.ownerDocument = page;
  page.querySelector = () => null;
  page.createElement = (name) => Object.assign(make(name), { select: () => undefined, contains: () => true, scrollIntoView: () => undefined });
  const props = (id: string) => Object.entries(page.body.all().find((e) => e.attributes['data-testid'] === id)!).find(([k]) => k.startsWith('__reactProps$'))![1] as unknown as { value: string; disabled: boolean; onChange(e: object): void };
  for (const path of ['/api/workdirs', '/api/vault', '/api/vault/profiles']) hub.set(path, () => ({ items: [], dirs: [], secrets: [], profiles: [] }));
  const session = (known: boolean) => createElement(NewSessionDialog, { nodes: known ? nodes : [], accounts: known ? accounts : [], sessions: [] });
  const account = (known: boolean) => createElement(AddAccountDialog, { nodes: known ? nodes : [], accounts: [] });
  try {
    for (const typed of [null, '/w/shop']) {
      const p = await draw(session(false));
      assert.deepEqual([props('ns-cwd').value, props('ns-submit').disabled], ['', true]);
      if (typed) await act(async () => props('ns-cwd').onChange({ target: { value: typed } }));
      await p.show(session(true));
      assert.deepEqual([props('ns-cwd').value, props('ns-submit').disabled], [typed ?? '/w', false], String(typed));
      await p.close();
    }
    const p = await draw(account(false));
    assert.equal(props('acc-adopt-default').disabled, true);
    await p.show(account(true));
    assert.equal(props('acc-adopt-default').disabled, false);
    await p.close();
  } finally { page.createElement = make; }
});
