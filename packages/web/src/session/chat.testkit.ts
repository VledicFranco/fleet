// A worker's conversation drawn by itself, whose place is measured: each line of it is as high as what is in it. For session/covered.test.ts, away.test.ts, follows.test.ts, leaves.test.ts and written.test.ts.
import { createElement } from 'react';
import type { FleetEvent, Words } from '@fleet/protocol';
import type { Drawn } from '../page.testkit.ts';
import { Chat, type Talk } from './Chat.tsx';
import { session } from './lost.testkit.ts';
import type { Turn } from './turns.ts';

export const of = (turns: Turn[], drawn = true, load: Talk['load'] = 'loaded', over: object = {}) => createElement(Chat, { s: session(over), online: true, drawn, onAsked: () => undefined, talk: { turns, load, more: false, again: () => undefined } });
interface Node { textContent: string; offsetTop: number; children: Node[]; querySelector(what: string): Node | null }
interface Box { scrollTop: number; scrollHeight: number; clientHeight: number; children: Node[]; all(): Node[] }
export const box = (p: Drawn) => p.node('chat') as Box;
/** How far down the view the line stands that says this alone. */
export const stands = (p: Drawn, words: string) => box(p).all().find((n) => n.textContent === words)!.offsetTop - p.down('chat') - box(p).scrollTop;
export const scrolls = (high: number) => ({ clientHeight: high, scrollTo(this: { scrollTop: number }, o: { top: number }) { this.scrollTop = o.top; } }) as never;
/** The view told of its own scrolling as a browser does it, a frame later. */
export const scrolled = (p: Drawn) => p.fire('chat', 'onScroll');
/** The reader's own hand. */
export const goes = async (p: Drawn, top: number) => { await p.fire('chat', 'onWheel'); await p.lay('chat', { scrollTop: top } as never, false); await scrolled(p); };
/** The browser tells of what came, once it has laid it out. */
export const laid = (p: Drawn) => p.lay('chat', {});

export const answer = (id: number): Turn => ({ kind: 'answer', id, at: '', text: `answer ${id}`, cut: false });
/** An answer higher than the view. */
export const long = (id: number): Turn => ({ kind: 'answer', id, at: '', text: [`answer ${id}`, ...Array.from({ length: 12 }, (_, i) => `line ${i}`)].join('\n\n'), cut: false });
export const did: Turn = { kind: 'steps', id: 50, at: '', steps: [{ id: 50, tool: 'Read', label: 'Read a file', given: '', detail: '', state: 'over' }], failed: [], denied: [], before: [] };
/** What Claude writes just now, a paragraph a line. */
export const writing = (words: string, lines: number): string => [words, ...Array.from({ length: lines }, (_, i) => `line ${i}`)].join('\n\n');

/** Events of a session and words of Claude's, minute by minute, as its page has them. */
export const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
export const event = (id: number, kind: string, data: object, at = id) => ({ id, at: minute(at), kind, sessionId: 's', data }) as never as FleetEvent;
export const words = (id: string, at: number, text: string, more: Partial<Words> = {}): Words => ({ id, at: minute(at), text, ...more });
