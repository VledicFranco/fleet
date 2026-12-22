// New session on a phone, where the form is longer than the screen: what refused a start is brought into view, each time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { draw, hub, newPage } from '../page.testkit.ts';
import { NewSessionDialog } from './index.ts';

test('N-7: a refused start is scrolled into view, whole, and again when it is refused again', async () => {
  newPage();
  const shown: Array<[string, unknown]> = [];
  const page = document as unknown as { body: { ownerDocument: unknown }; createElement(name: string): object; querySelector: unknown };
  const make = page.createElement;
  // The dialog is drawn into the body, outside what `draw` finds: its form is kept as it is made.
  let form: object = {};
  page.body.ownerDocument = page;
  page.querySelector = () => null;
  page.createElement = (name) => {
    const made = Object.assign(make(name), {
      options: [], select: () => undefined, contains: () => true,
      scrollIntoView(this: { textContent: string }, how: unknown) { shown.push([this.textContent, how]); },
    });
    if (name === 'form') form = made;
    return made;
  };
  try {
    const why = 'No separate copy of /w: the repository\'s own git setting pull.rebase';
    hub.set('/api/workdirs', () => ({ items: [], dirs: [] }));
    hub.set('/api/vault', () => ({ secrets: [] }));
    hub.set('/api/vault/profiles', () => ({ profiles: [] }));
    let answer = () => undefined as void;
    hub.set('/api/sessions', () => new Promise((_, no) => { answer = () => no(new Error(why)); }));
    const nodes = [{ id: 'n1', name: 'mini', online: true, roots: ['/w'], worktrees: true }] as unknown as NodeInfo[];
    const accounts = [{ id: 'a1', nodeId: 'n1', name: 'one', status: 'ready' }] as unknown as AccountInfo[];
    const p = await draw(createElement(NewSessionDialog, { nodes, accounts, sessions: [] }));
    const submit = async () => {
      const props = Object.entries(form).find(([k]) => k.startsWith('__reactProps$'))![1] as { onSubmit(e: object): Promise<void> };
      // The page draws while the hub has not answered: what was said before goes meanwhile.
      await act(async () => { void props.onSubmit({ preventDefault: () => undefined }); });
      await act(async () => answer());
    };
    await submit();
    assert.deepEqual(shown, [[why, { block: 'nearest' }]]);
    await submit();
    assert.equal(shown.length, 2, 'said again, it is brought into view again');
    await p.close();
  } finally { page.createElement = make; }
});
