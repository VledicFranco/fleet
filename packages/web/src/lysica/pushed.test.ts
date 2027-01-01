// A picture that grows above what is read in her conversation moves nobody (pushed.testkit.ts says it all).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { idOf, pushed } from '../pushed.testkit.ts';
import type { ThreadItem } from './chat.ts';
import { Thread } from './Thread.tsx';

const idle = { id: 'l', state: 'idle', createdAt: '2026-01-01T00:00:00Z', pendingPermission: null } as unknown as SessionInfo;
const items = (lines: readonly string[], error: boolean): ThreadItem[] => [...lines.map((text): ThreadItem => ({ kind: 'her', id: idOf(text), at: '', text })), ...(error ? [{ kind: 'error', id: 99, at: '', text: 'Her turn stopped' } as const] : [])];
// The note that her earlier conversation did not load stands at the top of the view wherever they scroll.
for (const [history, where] of [['loaded', ''], ['failed', 'her earlier conversation did not load, and a note says so: ']] as const) pushed({ box: 'lys-thread', isNew: 'lys-new', view: (lines, error) => createElement(Thread, { items: items(lines, error), pending: [], session: idle, history, manifest: null, onRetry: () => undefined, onResend: () => undefined, unread: [], opensAt: null, watched: items(lines, error).map((i) => i.id), onSight: () => undefined }) }, where);

test('what a line of hers comes in with is over once it ran: one that holds on (`both`, `forwards`) keeps Chromium from holding what is read in place', () => {
  const css = readFileSync(new URL('./lysica.css', import.meta.url), 'utf8');
  for (const line of ['.lys-msg', '.lys-steps']) assert.match(css, new RegExp(`^\\${line} \\{[^}]*animation: lys-msg-in [^;]* backwards;`, 'm'), line);
});
