// New session: on a phone, where the form is longer than the screen, what refused a start is brought into view, each time; and
// what it says of the accounts one may choose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { draw, hub, newPage } from '../page.testkit.ts';
import { NewSessionDialog } from './index.ts';

const nodes = [{ id: 'n1', name: 'mini', online: true, roots: ['/w'], worktrees: true }] as unknown as NodeInfo[];
/** The dialog's form while `run` runs. The dialog is drawn into the body, outside what `draw` finds: its form is kept as it is made. */
async function withForm(run: (form: () => { textContent: string }, shown: Array<[string, unknown]>) => Promise<void>): Promise<void> {
  newPage();
  const shown: Array<[string, unknown]> = [];
  const page = document as unknown as { body: { ownerDocument: unknown }; createElement(name: string): object; querySelector: unknown };
  const make = page.createElement;
  let form = { textContent: '' };
  page.body.ownerDocument = page;
  page.querySelector = () => null;
  page.createElement = (name) => {
    const made = Object.assign(make(name), {
      select: () => undefined, contains: () => true,
      scrollIntoView(this: { textContent: string }, how: unknown) { shown.push([this.textContent, how]); },
    });
    if (name === 'form') form = made as unknown as typeof form;
    return made;
  };
  hub.set('/api/workdirs', () => ({ items: [], dirs: [] }));
  hub.set('/api/vault', () => ({ secrets: [] }));
  hub.set('/api/vault/profiles', () => ({ profiles: [] }));
  try { await run(() => form, shown); } finally { page.createElement = make; }
}

test('N-7: a refused start is scrolled into view, whole, and again when it is refused again', () => withForm(async (form, shown) => {
  const why = 'No separate copy of /w: the repository\'s own git setting pull.rebase';
  let answer = () => undefined as void;
  hub.set('/api/sessions', () => new Promise((_, no) => { answer = () => no(new Error(why)); }));
  const accounts = [{ id: 'a1', nodeId: 'n1', name: 'one', status: 'ready' }] as unknown as AccountInfo[];
  const p = await draw(createElement(NewSessionDialog, { nodes, accounts, sessions: [] }));
  const submit = async () => {
    const props = Object.entries(form()).find(([k]) => k.startsWith('__reactProps$'))![1] as unknown as { onSubmit(e: object): Promise<void> };
    // The page draws while the hub has not answered: what was said before goes meanwhile.
    await act(async () => { void props.onSubmit({ preventDefault: () => undefined }); });
    await act(async () => answer());
  };
  await submit();
  assert.deepEqual(shown, [[why, { block: 'nearest' }]]);
  await submit();
  assert.equal(shown.length, 2, 'said again, it is brought into view again');
  await p.close();
}));

test('AUTO-USAGE: of an account to choose whose usage was read hours ago it is said when', () => withForm(async (form) => {
  const account = (name: string, hours: number) => ({ id: name, nodeId: 'n1', name, status: 'ready', usage: { source: 'probe', observedAt: new Date(-hours * 3_600_000).toISOString(), weekPct: 30 } });
  const p = await draw(createElement(NewSessionDialog, { nodes, accounts: [account('work', 0.2), account('spare', 3)] as unknown as AccountInfo[], sessions: [] }));
  assert.match(form().textContent, /most headroomwork · week 30% usedspare · week 30% used, read 3h agoPermissions/);
  await p.close();
}));

test('H-14 AC-1: an account to choose says how much of its week is used as its card on the map does: nothing where that week is over', () => withForm(async (form) => {
  const account = (name: string, weekResetsAt: number) => ({ id: name, nodeId: 'n1', name, status: 'ready', usage: { source: 'statusline', observedAt: new Date(-1).toISOString(), weekPct: 71.4, weekResetsAt: new Date(weekResetsAt).toISOString() } });
  const p = await draw(createElement(NewSessionDialog, { nodes, accounts: [account('work', 60_000), account('spare', 0)] as unknown as AccountInfo[], sessions: [] }));
  assert.match(form().textContent, /most headroomwork · week 71% usedsparePermissions/);
  await p.close();
}));
