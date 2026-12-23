// New session over time: a model written by its id is asked for before the start, and is there again the next time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { calls, draw, hub, newPage, put } from '../page.testkit.ts';
import { NewSessionDialog } from './index.ts';

interface El { attributes: Record<string, string>; nodeName: string; textContent: string; ownerDocument: unknown; all(): El[] }
const page = document as unknown as { body: El; createElement(name: string): object; querySelector: unknown };
const nodes = [{ id: 'n1', name: 'mini', online: true, roots: ['/w'] }] as unknown as NodeInfo[];
const accounts = [{ id: 'a1', nodeId: 'n1', name: 'one', status: 'ready' }] as unknown as AccountInfo[];

test('«Other…» asks for the id before it can start, and remembers it once a session started with it; on a phone the folder is not selected as the form opens', async () => {
  newPage();
  const make = page.createElement;
  let selected = 0;
  page.body.ownerDocument = page;
  page.querySelector = () => null;
  page.createElement = (name) => Object.assign(make(name), { options: [], select: () => { selected++; }, contains: () => true, scrollIntoView: () => undefined });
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
