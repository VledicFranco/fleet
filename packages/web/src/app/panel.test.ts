// A panel and the Escape key: the panel's own, unless a dialog stands over it.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createElement } from 'react';
import { ui } from '../data/index.ts';
import { draw, happens, newPage, put } from '../page.testkit.ts';
import { Panel } from './Panel.tsx';

beforeEach(newPage);

test('UX rule 1: Escape closes the panel on show, but an open dialog first: under one the key is not the panel\'s', async () => {
  const went: string[] = [];
  put('location', { hash: '#/lysica', protocol: 'http:', host: 'hub.test', replace: (to: string) => { went.push(to); } });
  const escape = () => happens('keydown', { key: 'Escape', defaultPrevented: false, target: null });
  const p = await draw(createElement(Panel, { id: 'lysica', title: 'Lysica', icon: 'globe', size: 'wide', modal: false, notes: null, children: null }));
  try {
    // A dialog of the page's own, as Lysica's browser is: the panel hears the key before the dialog's own listener does.
    ui.open({ kind: 'her-browser' });
    await escape();
    assert.deepEqual(went, [], 'the key was the dialog\'s');
    ui.close();
    await escape();
    assert.deepEqual(went, ['#/'], 'with none open it is the panel\'s');
  } finally { ui.close(); await p.close(); }
});
