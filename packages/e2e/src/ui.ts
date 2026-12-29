// Browser helpers shared by specs.
import { expect, test, type Locator, type Page, type PageScreenshotOptions } from '@playwright/test';
import type { Fleet } from './harness.ts';

/** Opens the fleet: no password (ADR-013), the page gets its cookie on its own. */
export async function login(page: Page, fleet: Fleet): Promise<void> {
  await page.goto(fleet.url);
  await expect(page.getByTestId('nav-fleet')).toBeVisible();
}

/**
 * A picture for a person to look at, in the test's output folder. No test may read it or count on it: with `E2E_SHOTS=off`
 * none is taken, for a run whose pictures nobody will open. A picture that a test checks is `page.screenshot` in that test.
 * By default it also ends what moves on the page (`animations: 'disabled'`), so a test that needs the page at rest waits for
 * that itself. `options` replace that default. It pays where a spec takes many (mission, ux); without one the next step comes
 * sooner, so a spec whose pictures are to go through here is run some times with them off first.
 */
export async function picture(page: Page, name: string, options: PageScreenshotOptions = { animations: 'disabled' }): Promise<void> {
  if (process.env.E2E_SHOTS === 'off') return;
  await page.screenshot({ ...options, path: test.info().outputPath(name) });
}

/** The owner turns to another tab, or comes back: a browser that a test drives shows every page it has. Says when, by the page's own clock. */
export const turn = (page: Page, hidden: boolean): Promise<number> => page.evaluate((hidden) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  const at = Date.now();
  document.dispatchEvent(new Event('visibilitychange'));
  return at;
}, hidden);

/**
 * What stands over her line alone came, grew or went and so moved the line between the two: neither takes a tap for 450 ms then (app/Chat.tsx, kit/moved.ts).
 * Waits until that line has been where it is for 500 ms, however late the last of that came. What the hub has yet to say may still come right after: a test first
 * waits for what is to stand there, by its words or its state.
 */
export const lineStands = (page: Page): Promise<void> => page.getByTestId('chat-pane').evaluate((pane) => new Promise((done) => {
  let top = NaN, since = 0;
  const look = () => {
    const now = pane.getBoundingClientRect().top;
    if (now !== top) { top = now; since = performance.now(); }
    if (performance.now() - since >= 500) done(); else requestAnimationFrame(look);
  };
  look();
}));

/** Letters 15 % wider than this browser's, as some phones have them. */
export const widerLetters = (page: Page) => page.addStyleTag({ content: '* { letter-spacing: .075em !important; }' });

/** Of what Lysica asks in her conversation: what a finger finds with nothing scrolled, of the question, what the yes is to, how it is undone and each answer; and how the card stands in the conversation, which is what scrolls. */
export const herQuestion = (page: Page) => page.getByTestId('asked-here').evaluate((e) => {
  const body = e.closest('.lys')!, card = e.querySelector('.decision-card')!.getBoundingClientRect(), found = (x: Element, y: number) => { const r = x.getBoundingClientRect(); return x.contains(document.elementFromPoint(r.left + r.width / 2, y)); };
  const box = (q: string) => [...e.querySelectorAll(q)].map((x) => [x, x.getBoundingClientRect()] as const);
  return {
    beginning: box('.decision-what > span').every(([x, r]) => found(x, r.top + 4)), rest: box('[data-testid="decision-yes"], [data-testid="decision-undo"], .decision-options .btn').every(([x, r]) => [r.top + 3, (r.top + r.bottom) / 2, r.bottom - 3].every((y) => found(x, y))),
    scrolled: body.scrollTop, part: card.height / body.clientHeight, wide: Math.round(card.width), rows: new Set(box('.decision-options .btn').map(([, r]) => Math.round(r.top))).size,
  };
});

/**
 * Opens a page of the top bar over the canvas (accounts, computers, list, plugins…), and waits for it. Lysica's is no panel:
 * her conversation stands beside the canvas at every address (`chat-pane`), and at her own nothing covers it.
 */
export async function openPanel(page: Page, name: 'lysica' | 'list' | 'plugins' | 'accounts' | 'computers' | 'vault' | 'audit'): Promise<void> {
  const link = page.getByTestId(`nav-${name}`);
  if ((await link.getAttribute('aria-current')) !== 'page') {
    // A large panel covers the bar, for the owner too: it is closed first.
    if (await page.locator('[data-testid="panel"][aria-modal="true"]').count()) await page.getByTestId('back-to-fleet').click();
    await link.click();
  }
  if (name !== 'lysica') { await expect(page.getByTestId('panel')).toBeVisible(); return; }
  await expect(page.getByTestId('panel')).toHaveCount(0);
  await expect(page.getByTestId('lysica-view')).toBeVisible();
}

/** A worker's session page opens on its conversation: this goes to its terminal, as the owner does, and does nothing where that is what stands there. */
export async function showTerminal(page: Page): Promise<void> {
  const tab = page.getByTestId('view-terminal'), pane = page.locator('.term-pane');
  await expect(tab.or(pane).first()).toBeAttached();
  // Once its panel stands: a click on what still comes in is tried again, and each try scrolls the page.
  await expect(page.locator('.panel-over.arriving')).toHaveCount(0);
  if (!(await pane.count())) await tab.click();
  await expect(pane).toBeAttached();
}

/** Opens a session's page at its terminal. */
export async function openSession(page: Page, fleet: Fleet, sessionId: string): Promise<void> {
  await page.goto(`${fleet.url}/#/session/${sessionId}`);
  await page.locator(`[data-session="${sessionId}"]`).waitFor();
  await showTerminal(page);
  await page.waitForFunction((id) => (window as unknown as { __fleetTerm?: { sessionId: string } }).__fleetTerm?.sessionId === id, sessionId);
}

/** Text currently shown by the browser's xterm.js (viewport). */
export function browserScreen(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __fleetTerm: { screen: () => string } }).__fleetTerm.screen());
}

export async function expectScreen(page: Page, re: RegExp, timeout?: number): Promise<void> {
  await expect.poll(() => browserScreen(page), { timeout, message: `browser terminal should match ${re}` }).toMatch(re);
}

export const norm = (s: string) => s.split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');

/** The core rendering invariant: the browser's terminal == the node's headless screen model. */
export async function expectBrowserMatchesServer(page: Page, fleet: Fleet, sessionId: string): Promise<void> {
  await expect.poll(async () => {
    const [b, s] = await Promise.all([browserScreen(page), fleet.ok<{ text: string }>('GET', `/api/sessions/${sessionId}/screen`)]);
    return norm(b) === norm(s.text) ? 'same' : `browser:\n${norm(b)}\n---- server:\n${norm(s.text)}`;
  }).toBe('same');
}

/**
 * How a text is drawn in what holds it (its card, else the panel's body or its bar), once scrolled into view: on how many lines, how far
 * past that box's inner right edge (the text's or its own box's, a menu or a button being a box; a scrollbar is not inner),
 * and how far a line of it reaches below a box that hides or scrolls, from the text's own box up to that one. A name cut with
 * «…» stays on one line, one cut sideways is drawn past its box, one cut at its foot (a short height, a clamp, a scroll box
 * shorter than it) has a line below such a box, and one a box that hides would have to be scrolled to is as far out as that
 * scroll. Not measured: a mask, a clip-path or paint containment.
 */
export function drawnIn(el: Locator): Promise<{ lines: number; past: number; hidden: number }> {
  return el.evaluate((e) => {
    const card = e.closest('.card') ?? e.closest('.panel-body') ?? e.closest('.panel-bar')!;
    // A box that hides (the owner cannot scroll it) that the scroll into view moves is one that cut the text: kept, and put back.
    const shut: Array<[Element, number, number]> = [];
    for (let b = e.parentElement; b && b !== card.parentElement; b = b.parentElement) {
      const st = getComputedStyle(b);
      if ([st.overflowX, st.overflowY].some((o) => o === 'hidden' || o === 'clip')) shut.push([b, b.scrollTop, b.scrollLeft]);
    }
    e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const box = card.getBoundingClientRect(), cs = getComputedStyle(card);
    const edge = box.left + card.clientLeft + card.clientWidth - parseFloat(cs.paddingRight);
    const rects: DOMRect[] = [], walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    let hidden = 0;
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const r = document.createRange(); r.selectNodeContents(t);
      const own = [...r.getClientRects()], foot = Math.max(...own.map((x) => x.bottom));
      rects.push(...own);
      for (let b: Element | null = t.parentElement; b && b !== card.parentElement; b = b.parentElement) {
        const st = getComputedStyle(b);
        const clips = st.overflowX !== 'visible' || st.overflowY !== 'visible';
        if (clips) hidden = Math.max(hidden, foot - (b.getBoundingClientRect().top + b.clientTop + b.clientHeight));
      }
    }
    const past = Math.max(e.getBoundingClientRect().right, ...rects.map((r) => r.right)) - edge;
    for (const [b, top, left] of shut) {
      hidden = Math.max(hidden, Math.abs(b.scrollTop - top), Math.abs(b.scrollLeft - left));
      b.scrollTop = top; b.scrollLeft = left;
    }
    return { lines: new Set(rects.map((r) => Math.round(r.top))).size, past, hidden };
  });
}

/** Whether the last letter of what stands there can be read as it stands: on the screen, with nothing over it, and not under the line it is cut through because it goes on (kit/asked.tsx). */
export const endInSight = (what: Locator): Promise<boolean> => what.evaluate((e) => {
  const all = document.createRange();
  all.selectNodeContents(e);
  // The mask's last stop, as the browser has it; where all of it is in sight that is no number of pixels.
  const last = [...all.getClientRects()].at(-1)!, cut = Number(/rgba\(0, 0, 0, 0\) ([\d.]+)px\)$/.exec(getComputedStyle(e).maskImage)?.[1] ?? Infinity), foot = Math.min(e.getBoundingClientRect().top + cut, e.getBoundingClientRect().bottom);
  return last.bottom <= Math.min(foot + 1, innerHeight) && e.contains(document.elementFromPoint(last.right - 3, last.bottom - 3));
});

/** A website's name of this many letters, of parts with a dash in them, so that it can break anywhere; its end says whose site it is. */
export const longHost = (letters: number): string => `${'a-long-name.'.repeat(Math.ceil(letters / 12)).slice(0, letters - 12).replace(/[-.]$/, 'x')}.example.com`;

/** Which of the keys, the prompt box and what a permission is answered with are not wholly in sight, with nothing over them from top to bottom. A key past the bar's edge is scrolled to. */
export const covered = (page: Page): Promise<Array<string | null>> => page.locator('.keybar .btn-key, [data-testid="composer"], [data-testid="composer-send"], [data-testid="composer-waits"], .permission .btn').evaluateAll((all) => all.map((e) => {
  const r = e.getBoundingClientRect(), x = r.x + r.width / 2;
  if (x > innerWidth - 16) return '';
  return Array.from({ length: 12 }, (_, i) => r.y + r.height * (i + 0.5) / 12).every((y) => e.contains(document.elementFromPoint(x, y))) && r.bottom <= innerHeight ? '' : e.getAttribute('data-testid');
}).filter(Boolean));

/** A finger goes `by` px down (up when negative), from `from` px under the middle of what is in sight of `on`, as a phone's browser takes it: that decides what scrolls, and a box that keeps a swipe to itself keeps this one. */
export async function swipe(page: Page, on: Locator, by: number, from = 0): Promise<void> {
  const { x, y } = await on.evaluate((e) => { const r = e.getBoundingClientRect(), [top, foot] = [Math.max(r.top, 0), Math.min(r.bottom, innerHeight)]; return { x: r.x + r.width / 2, y: (top + foot) / 2 }; }), start = y + from;
  const cdp = await page.context().newCDPSession(page), touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: Array<{ x: number; y: number }>) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', { x, y: start });
  for (const part of [0.25, 0.5, 0.75, 1]) await touch('touchMove', { x, y: start + by * part });
  await page.waitForTimeout(100); // it rests before it lifts: what glides on would take the next tap for the one that stops it
  await touch('touchEnd');
  await cdp.detach();
}

/**
 * From the next click on, keeps tapping the answer that lies at `x`, `y` until 300 ms after the tray's next question took the place
 * of the one before (it takes no tap for 450, kit/moved.ts). In the page, so that no tap comes later than it means to on a busy
 * computer. What it gives waits until it is over, and says how many of those taps met an answer of that next question.
 */
export async function tapsAgain(page: Page, x: number, y: number): Promise<() => Promise<number>> {
  const taps = await page.evaluateHandle(({ x, y }) => {
    const tray = document.querySelector('[data-testid="needs-you"]')!, asks = () => tray.querySelector<HTMLElement>('.decision')?.dataset.key, before = asks();
    const over = new Promise<number>((done) => document.addEventListener('click', () => {
      let came = 0, met = 0;
      const tap = () => {
        if (came && performance.now() - came > 300) { clearInterval(t); drawn.disconnect(); done(met); return; }
        const answer = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-testid^="quick-"]');
        if (came && answer) met++;
        answer?.click();
      };
      // Told in the step in which the page is changed: counted from there, no tap comes after the 450 ms.
      const drawn = new MutationObserver(() => { if (!came && asks() !== before) { came = performance.now(); tap(); } });
      drawn.observe(tray, { childList: true, subtree: true });
      const t = setInterval(tap, 50);
    }, { once: true }));
    return { over };
  }, { x, y });
  return () => taps.evaluate((w) => w.over);
}

/** What is wrong with how a command stands in `root`: one that is not whole is cut through the middle of a line, the words under it
    count what is missing, and they and the answers, each clear of the next, take a finger. Whole, it has neither. It is as bright as any
    words of the page. Nothing there to look at is no answer: it throws, with what the page shows in its place. */
export const commandWrong = (page: Page, root: string, answers: string[]): Promise<string[]> => page.evaluate(([root, ...answers]) => {
  const at = document.querySelector(root), box = at?.querySelector<HTMLElement>('.asked-lines');
  if (!at || !box) throw new Error(`${at ? 'no command in ' : ''}${root} is ${at ? 'drawn' : 'gone'}; the page says: ${document.body.innerText.slice(0, 300)}`);
  const more = at.querySelector('.asked-more');
  const line = parseFloat(getComputedStyle(box).lineHeight), missing = box.scrollHeight - box.clientHeight > 1, bad: string[] = [];
  const by = (e: Element) => { const b = e.getBoundingClientRect(); return [b.top + 3, (b.top + b.bottom) / 2, b.bottom - 3].every((y) => e.contains(document.elementFromPoint(b.left + Math.min(b.width / 2, 40), y))); };
  // Where the drawing itself ends: the mask's last stop, as the browser has it.
  const cut = Number(/([\d.]+)px\)$/.exec(getComputedStyle(box).maskImage)?.[1] ?? NaN) / line;
  if (getComputedStyle(box.firstElementChild!).color !== getComputedStyle(document.body).color) bad.push(`its letters are ${getComputedStyle(box.firstElementChild!).color}`);
  if (missing !== !!more) bad.push(`${box.scrollHeight - box.clientHeight} px missing, and it says ${more?.textContent}`);
  if (missing && !(Math.abs(cut % 1 - .6) < .03 && cut * line < box.clientHeight + 3)) bad.push(`cut after ${cut} lines of ${box.clientHeight / line}`);
  if (missing && Number(/^\d+/.exec(more?.textContent ?? '')?.[0]) + Math.floor(cut) !== Math.round(box.scrollHeight / line)) bad.push(`${more?.textContent} after ${cut}`);
  const stand = [box, ...(more ? [more] : []), ...answers.map((id) => at.querySelector(`[data-testid="${id}"]`)!)];
  // The words by their letters: what a finger finds of them reaches up over the last lines.
  const letters = (e: Element) => { const r = document.createRange(); r.selectNode(e.lastChild!); return r.getBoundingClientRect().top; };
  const edges = [box.getBoundingClientRect().bottom, ...(more ? [letters(more), more.getBoundingClientRect().bottom] : []), stand[more ? 2 : 1].getBoundingClientRect().top];
  if (edges.some((y, i) => i > 0 && y < edges[i - 1] - 1)) bad.push(`one over the other: ${edges.map(Math.round).join()}`);
  for (const e of stand.slice(1)) if (!by(e)) bad.push(`${e.textContent} takes no finger`);
  return bad;
}, [root, ...answers]);

/**
 * For a test that holds back what a page asks of a session's history: the page gives that up after 15 s (packages/web, lysica/useHistory.ts) and says that it did not load,
 * and on a busy computer what the test does meanwhile takes longer. This page waits for as long as the test does. Called before the page is opened.
 */
export const waitsForHistory = (page: Page) => page.addInitScript(() => {
  const real = window.fetch;
  window.fetch = (what, how) => real(what, /\/api\/sessions\/[^/]+\/events/.test(String(what)) ? { ...how, signal: null } : how);
});

/** Where the canvas's camera is, as the page draws it. */
export const camera = (page: Page) => page.locator('.react-flow__viewport').getAttribute('style');
/** Where the camera came to rest: the same place for five frames the browser drew (by the clock, a page that has not drawn yet would look at rest). */
export const atRest = (page: Page): Promise<string> => page.locator('.react-flow__viewport').evaluate((el) => new Promise((done) => {
  let last = '', same = 0;
  const look = () => {
    const now = el.getAttribute('style') ?? '';
    same = now === last ? same + 1 : 0;
    last = now;
    if (same >= 5) done(now); else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}));
