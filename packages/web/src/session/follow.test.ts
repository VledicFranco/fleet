// A terminal is read at its end until its reader scrolls away; where they went is never taken from them by what comes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Terminal } from '@xterm/xterm';
import { followEnd } from './follow.ts';

/** A frame of 300 px over a screen of 40 rows, 20 px each, and what a browser tells it. */
function terminal() {
  let written = 0, scrolled = () => undefined as void, sized = () => undefined as void;
  const screen = { offsetHeight: 800 };
  const term = {
    rows: 40, element: { querySelector: () => screen },
    buffer: { active: { baseY: 0, getLine: (i: number) => ({ translateToString: () => (i < written ? 'words' : '') }) } },
  } as unknown as Terminal;
  const frame = {
    clientHeight: 300, scrollTop: 0, get scrollHeight() { return Math.max(this.clientHeight, screen.offsetHeight); },
    addEventListener: (_: string, f: () => void) => { scrolled = f; }, removeEventListener: () => undefined,
  };
  const before = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { constructor(f: () => void) { sized = f; } observe() { /* told by hand */ } disconnect() { /* nothing runs */ } } as unknown as typeof ResizeObserver;
  const end = followEnd(term, frame as unknown as HTMLElement);
  globalThis.ResizeObserver = before;
  return {
    frame, write: (rows: number) => { written = rows; end.follow(); },
    /** By hand; `told`: the browser says so before more comes. */
    scroll: (top: number, told = true) => { frame.scrollTop = top; if (told) scrolled(); }, tell: () => scrolled(),
    size: (frameHigh: number, screenHigh: number) => { frame.clientHeight = frameHigh; screen.offsetHeight = screenHigh; frame.scrollTop = Math.min(frame.scrollTop, Math.max(0, screenHigh - frameHigh)); sized(); },
  };
}

test('it stands at the end of what is written and stays there, also while a screen is drawn anew in pieces', () => {
  const t = terminal();
  t.write(30);
  assert.equal(t.frame.scrollTop, 300);
  t.write(0);
  t.write(35);
  assert.equal(t.frame.scrollTop, 400);
});

test('who scrolled up stays there while the screen is drawn anew in pieces, and back at the end follows again', () => {
  for (const told of [true, false]) {
    const t = terminal();
    t.write(35);
    t.scroll(0, told);
    t.write(0); // Claude Code cleared the screen, and its lines are still on their way
    t.tell(); // the browser's word of the scroll can come as late as this
    t.write(36);
    assert.equal(t.frame.scrollTop, 0, told ? 'told at once' : 'told late');
    t.scroll(420);
    t.write(38);
    assert.equal(t.frame.scrollTop, 460);
  }
});

test('once all of it is in sight nobody is away from its end: it follows when it grows again', () => {
  const t = terminal();
  t.write(35);
  t.scroll(0);
  t.size(300, 300); // «Fit to window»
  t.size(300, 800);
  t.write(35);
  assert.equal(t.frame.scrollTop, 400);
});
