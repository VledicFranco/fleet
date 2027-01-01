// A page without a browser, for the tests of what a view does over time (a second tap, a question that comes right after
// another): the least of the DOM that React draws into, a hub that answers what the test says, and a clock and places that the
// test moves (each thing stands a line under what comes before it, and where `lay` puts it).
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { mock } from 'node:test';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { NodeResources } from '@fleet/protocol';
import { MARK_LATE_MS } from '@fleet/protocol/browser';
import { ui } from './data/index.ts';

/** Who wants to hear that something moved: what a ResizeObserver or a scroll would call. */
const watching = new Set<() => void>();

/** Who wants to hear that the page is looked at again, or no more. */
const looking = new Set<() => void>();
/** The owner turns to another tab, or comes back. */
export const seen = (is: boolean): Promise<void> => act(async () => { Object.assign(page, { hidden: !is, visibilityState: is ? 'visible' : 'hidden' }); for (const fn of [...looking]) fn(); });

/** What `/api/resources` answers of one computer, n1, with one session, s1 (O-12). */
export const reading = (memMb: number, cpuPct: number | null, node: Partial<NodeResources['node']> = {}): { nodes: NodeResources[] } => ({
  nodes: [{ nodeId: 'n1', at: '', tookMs: 1, node: { memMb: 9216, totalMb: 16384, cpuPct: 10, cores: 8, sessionsMb: memMb, limitMb: null, ...node }, sessions: [{ sessionId: 's1', memMb, cpuPct, procs: 2 }] }],
});

/** What the page scrolled by itself, by its class, and where to. */
export const scrolls: Array<{ what: string | undefined; top: number | undefined }> = [];

const LINE = 20;

/** What the stylesheet cuts, by its words: its box shows a line less than they take. */
export const cut = new Set<string>();
/** How high what carries this test id is from the moment it is drawn, before anything is told of it; else that is told by `lay`. */
export const highs = new Map<string, number>();

/** The words of what the page scrolled into view, oldest first; and the classes of each, for what says nothing in words (a line of buttons with icons). */
export const brought: string[] = [], broughtAs: string[] = [];

/** What the stylesheet of a conversation takes out of the flow by one class (`.a { position: sticky`), and how. */
const placed = new Map(['lysica/lysica.css', 'session/chat.css'].flatMap((f) => [...readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/^\.([\w-]+) \{[^}]*?\bposition: (sticky|absolute|fixed)/gm)].map(([, name, how]) => [name, how] as const)));
const placedAs = (n?: { attributes?: Record<string, string> }): string | undefined => (n?.attributes?.class ?? '').split(' ').map((c) => placed.get(c)).find(Boolean);

class Node {
  childNodes: Node[] = [];
  parentNode: Node | null = null;
  attributes: Record<string, string> = {};
  style = { setProperty: () => undefined };
  /** A class put on for a moment, as her eyes blink: nobody sees it here. */
  classList = { add: () => undefined, remove: () => undefined };
  ownerDocument: unknown = null;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  nodeValue = '';
  offsetLeft = 0; offsetParent = null;
  private down = 0;
  scrollLeft = 0; clientHeight = 0; clientWidth = 0; scrollWidth = 0;
  private scrolled = 0; private high = 0;
  /** As high as the test says (`lay`); else a list that scrolls is as high as what is in it. */
  get scrollHeight(): number { return cut.has(this.textContent) ? this.clientHeight + LINE : this.high || (this.clientHeight ? Math.max(this.clientHeight, this.whole) : 0); }
  set scrollHeight(v: number) { this.high = v; }
  /** One that got shorter is cut where it ends, and stays there. */
  get scrollTop(): number { return this.scrolled = this.clientHeight ? Math.min(this.scrolled, Math.max(0, this.scrollHeight - this.clientHeight)) : this.scrolled; }
  set scrollTop(v: number) { this.scrolled = v; }
  private words = '';
  constructor(readonly nodeName: string, readonly nodeType = 1) {}
  get tagName() { return this.nodeName; }
  get parentElement(): Node | null { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  /** Taken out of the page, or in what was. */
  private out = false;
  get isConnected(): boolean { return !this.out && (this.parentElement?.isConnected ?? true); }
  get children(): Node[] { return this.childNodes.filter((c) => c.nodeType === 1); }
  set offsetTop(v: number) { this.down = v; }
  get offsetTop(): number {
    let top = this.down;
    for (let at: Node = this; at.parentNode; at = at.parentNode) {
      const before = at.parentNode.childNodes;
      for (const c of before.slice(0, before.indexOf(at))) top += c.tall;
    }
    // What is kept in sight is as far down as what scrolls it is scrolled, once that is further than its own place.
    if (placedAs(this) === 'sticky') for (let at = this.parentNode; at; at = at.parentNode) if (at.scrollTop) return Math.max(top, at.offsetTop + at.scrollTop);
    return top;
  }
  /** A list that scrolls (`clientHeight`) is as tall as it is, whatever is in it. */
  get tall(): number { return this.nodeType !== 1 ? 0 : this.clientHeight || this.whole; }
  private get whole(): number { return LINE + this.childNodes.reduce((sum, c) => sum + c.tall, 0); }
  get firstChild(): Node | null { return this.childNodes[0] ?? null; }
  get lastChild(): Node | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): Node | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  insertBefore(c: Node, before: Node | null) {
    c.parentNode?.removeChild(c);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, c);
    c.parentNode = this;
    c.out = false;
    return c;
  }
  appendChild(c: Node) { return this.insertBefore(c, null); }
  removeChild(c: Node) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; c.out = true; return c; }
  setAttribute(k: string, v: unknown) { this.attributes[k] = String(v); if (k === 'data-testid') this.clientHeight = highs.get(String(v)) ?? this.clientHeight; }
  getAttribute(k: string) { return this.attributes[k] ?? null; }
  removeAttribute(k: string) { delete this.attributes[k]; }
  /** A tap calls the button's own handler. Who watches a list as it scrolls hears of it from `lay`: by how they listen, which React's own never says. */
  addEventListener(what: string, fn: () => void, how?: unknown) { if (what === 'scroll' && typeof how === 'object') watching.add(fn); }
  removeEventListener(_: string, fn: () => void) { watching.delete(fn); }
  /** A browser takes its time: the test says where it is by then (`lay`). */
  scrollTo(to: { top?: number }) { scrolls.push({ what: this.attributes.class, top: to.top }); }
  focus() { /* nobody is at the keyboard */ }
  select() { /* as above */ }
  scrollIntoView() { brought.push(this.textContent); broughtAs.push(this.attributes.class ?? ''); }
  getBoundingClientRect() {
    let top = this.offsetTop;
    for (let at = this.parentNode; at; at = at.parentNode) top -= at.scrollTop;
    return { left: 0, top, width: 0, height: this.tall, bottom: top + this.tall };
  }
  contains(n: Node | null): boolean { return this.all().includes(n!); }
  /** By their names alone, as fields are looked for: `input, textarea`; or by a name and its types, as switches are: `input:is([type="checkbox"], …)`. */
  matches(what = '') { const [names, types] = what.split(':is('); return names.toUpperCase().split(', ').includes(this.nodeName) && (!types || types.includes(`[type="${this.attributes.type}"]`)); }
  /** By one class or another, `.a, .b`, or by names alone. */
  closest(what = ''): Node | null { return (what.startsWith('.') ? what.split(', ').some((one) => (this.attributes.class ?? '').split(' ').includes(one.slice(1))) : this.matches(what)) ? this : this.parentElement?.closest(what) ?? null; }
  get textContent(): string { return this.words + this.nodeValue + this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v: string) { this.childNodes = []; this.words = v; }
  /** A <select>'s: React picks among them by their value. */
  get options(): Node[] { return this.all().filter((n) => n.nodeName === 'OPTION'); }
  /** By classes alone: `.a, .b.c`. */
  querySelectorAll(what: string): Node[] {
    const any = what.split(',').map((one) => one.trim().slice(1).split('.'));
    return this.all().slice(1).filter((n) => { const has = (n.attributes.class ?? '').split(' '); return any.some((all) => all.every((c) => has.includes(c))); });
  }
  querySelector(what: string): Node | null { return this.querySelectorAll(what)[0] ?? null; }
  all(): Node[] { return [this, ...this.childNodes.flatMap((c) => c.all())]; }
}

const make = (name: string, type = 1): Node => Object.assign(new Node(name.toUpperCase(), type), { ownerDocument: page });
const page = Object.assign(new Node('#document', 9), {
  createElement: (name: string) => make(name), createElementNS: (_: string, name: string) => make(name),
  addEventListener: (what: string, fn: () => void) => { if (what === 'scroll') watching.add(fn); if (what === 'visibilitychange') looking.add(fn); },
  removeEventListener: (_: string, fn: () => void) => { watching.delete(fn); looking.delete(fn); },
  createTextNode: (v: string) => Object.assign(make('#text', 3), { nodeValue: v }),
  querySelector: () => null, visibilityState: 'visible', hidden: false, body: new Node('BODY'), documentElement: new Node('HTML'), activeElement: null as Node | null,
});
page.activeElement = page.body;
page.body.ownerDocument = page;

/** Replaces a global of the browser's. */
export const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
const kept = new Map<string, string>();
put('window', globalThis);
put('document', page);
put('location', { hash: '#/', protocol: 'http:', host: 'hub.test', replace: () => undefined });
put('history', { state: {}, replaceState: () => undefined, pushState: () => undefined, back: () => undefined });
put('HTMLIFrameElement', class {});
/** Whether what the page draws is in sight: a test lays a page over it (`sight.hidden = true`), as the stylesheet does in a browser. */
export const sight = { hidden: false };
put('getComputedStyle', (e?: { attributes?: Record<string, string>; style?: { position?: string } }) => ({ visibility: sight.hidden ? 'hidden' : 'visible', position: e?.style?.position ?? placedAs(e) }));
const onWindow = new Map<string, Set<(e: object) => void>>();
put('addEventListener', (what: string, fn: (e: object) => void) => { onWindow.set(what, (onWindow.get(what) ?? new Set()).add(fn)); });
/** What the browser tells the whole page: a finger that goes down or up, wherever it is. */
export const happens = (what: string, event: object = {}): Promise<void> => act(async () => { for (const fn of [...(onWindow.get(what) ?? [])]) fn(event); });
/** What the browser tells the page while the script that caused it still runs: popstate, as the address changes. */
export const happensNow = (what: string, event: object = {}): void => { for (const fn of [...(onWindow.get(what) ?? [])]) fn(event); };
put('removeEventListener', (what: string, fn: (e: object) => void) => { onWindow.get(what)?.delete(fn); });
put('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
put('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
put('IS_REACT_ACT_ENVIRONMENT', true);
const changes = new Set<() => void>();
/** The page changed: what a MutationObserver would call. */
export const changed = (): void => { for (const fn of [...changes]) fn(); };
put('MutationObserver', class { constructor(readonly fn: () => void) { /* told once it observes */ } observe() { changes.add(this.fn); } disconnect() { changes.delete(this.fn); } });
put('ResizeObserver', class {
  constructor(private readonly told: () => void) {}
  observe() { watching.add(this.told); }
  disconnect() { watching.delete(this.told); }
});

const drawing = new Map<number, () => void>();
let asked = 0;
put('requestAnimationFrame', (fn: () => void) => { drawing.set(++asked, fn); return asked; });
put('cancelAnimationFrame', (n: number) => { drawing.delete(n); });
/** The page is drawn `n` times, at one moment of its clock. Without this it never is, as while it is hidden. */
export const frames = (n: number): Promise<void> => act(async () => { for (; n > 0; n--) { const now = [...drawing.values()]; drawing.clear(); for (const fn of now) fn(); } });

/** A microphone that hears a few words each time, and what writes a recording down for the hub: for who asks for it. */
export function microphone(): void {
  put('MediaRecorder', class {
    static isTypeSupported = () => true;
    state = 'inactive';
    mimeType = 'audio/webm';
    onstop: (() => void) | null = null;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['said '.repeat(400)]) }); this.onstop?.(); }
  });
  put('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }) } });
  put('requestAnimationFrame', () => 0);
  put('cancelAnimationFrame', () => undefined);
  put('FileReader', class { result = ''; onload: (() => void) | null = null; readAsDataURL() { this.result = 'data:audio/webm;base64,AA'; queueMicrotask(() => this.onload?.()); } });
}

/**
 * Lets a test import a view that a plugin's own face is drawn in (the canvas's cards): a stylesheet it imports is the
 * browser's to apply, and here an empty module. Static imports are loaded before this runs: import the view after it, with
 * `await import()`.
 */
export function withoutStylesheets(): void {
  registerHooks({ load: (url, context, next) => (new URL(url).pathname.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)) });
}

/** What the page asked the hub, oldest first. */
export const calls: Array<{ at: number; path: string; body: Record<string, unknown> }> = [];
/** What the hub answers by path; anything else gets `{}`. A thrown error is a refusal in the hub's words (409, or its `status`), with what its `body` holds besides; a TypeError is no answer at all, as a browser's fetch throws it. What came with a mark is answered with it. */
export const hub = new Map<string, (body: Record<string, unknown>, query: URLSearchParams) => unknown>();
/** Rejects once the page gives its request up. */
const givenUp = (signal?: AbortSignal) => new Promise<never>((_, no) => signal?.addEventListener('abort', () => no(new TypeError('given up'))));
put('fetch', async (url: string, init?: { body?: string; signal?: AbortSignal }) => {
  const [path, query] = url.split('?'), body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
  calls.push({ at: Date.now(), path, body });
  try { return new Response(JSON.stringify({ ...('mark' in body ? { mark: body.mark } : {}), ...(await Promise.race([hub.get(path)?.(body, new URLSearchParams(query)), givenUp(init?.signal)]) as object | undefined) })); } catch (e) { if (e instanceof TypeError) throw e; return new Response(JSON.stringify({ ...(e as { body?: object }).body, error: (e as Error).message }), { status: (e as { status?: number }).status ?? 409 }); }
});

/** A refusal of the hub's, for what answers in `hub`. */
export const refusal = (error: string, status = 409, body: object = {}): Error => Object.assign(new Error(error), { status, body });

/**
 * What the hub does with the prompts of one session, each with a mark (hub api/marks.ts): it `says` what became of one as it is typed, or throws
 * why it was not, and says that again to the same mark. `lost`: the network goes, before one is `there`, or as its answer comes `back`.
 */
export function takesPrompts(session: string): { typed: string[]; asked: Array<Record<string, unknown>>; lost: 'there' | 'back' | null; says: (words: string) => object } {
  const at: ReturnType<typeof takesPrompts> = { typed: [], asked: [], lost: null, says: () => ({ accepted: true }) }, became = new Map<string, () => object>();
  const first = (words: string, mark: string, late: boolean): (() => object) => {
    try {
      if (late) throw refusal('It never arrived, and that is too long ago to send it now by itself');
      const r = at.says(words);
      at.typed.push(words);
      return () => ({ ...r, mark });
    } catch (e) { return () => { throw refusal((e as Error).message, (e as { status?: number }).status, { ...(e as { body?: object }).body, mark }); }; }
  };
  hub.set(`/api/sessions/${session}/prompt`, (body) => {
    at.asked.push(body);
    if (at.lost === 'there') throw new TypeError('Failed to fetch');
    const { mark, age } = body as { mark: string; age: number }, words = String(body.words ?? body.caption ?? '');
    if (!became.has(mark)) became.set(mark, first(words, mark, age >= MARK_LATE_MS));
    if (at.lost === 'back') throw new TypeError('Failed to fetch');
    return became.get(mark)!();
  });
  return at;
}

/**
 * The line is cut before any reply to what the page asks at `path`, and the browser sends it once more by itself: the hub took the first, what that
 * answered is over by now, and it knows the second for the same one by its mark alone (hub api/answers.ts).
 */
export const sentTwice = (path: string): void => { hub.set(path, (body) => { if (typeof body.mark !== 'string') throw refusal('It no longer asks that: look at what it asks now'); return { ok: true }; }); };

/** The hub's socket, for who starts the store (`wsManager.start`): it opens and greets with this fleet (null: not yet), says something, or is gone. */
export function hubSocket(): { opens(fleet: object | null): Promise<void>; says(message: object): Promise<void>; gone(): Promise<void> } {
  interface At { onopen(): void; onmessage(e: { data: string }): void; onclose(e: { code: number }): void }
  let at!: At;
  put('WebSocket', class { static OPEN = 1; readyState = 1; constructor() { at = this as unknown as At; } send() { /* a hub that listens */ } close() { /* gone */ } });
  const says = (message: object) => act(async () => { at.onmessage({ data: JSON.stringify(message) }); });
  return { says, gone: () => act(async () => { at.onclose({ code: 1006 }); }), opens: async (fleet) => { await act(async () => { at.onopen(); }); if (fleet) await says({ t: 'fleet', nodes: [], accounts: [], sessions: [], events: [], suggestions: [], ...fleet }); } };
}

/** A new page at time 0, with nothing kept, nothing asked and nothing said: what an earlier test left standing would never go, with its clock gone. */
export function newPage(): void {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 });
  kept.clear();
  cut.clear();
  highs.clear();
  sight.hidden = false;
  hub.clear();
  // As a hub from before it: a test of that list says what it holds.
  hub.set('/api/idle/page', () => { throw refusal('no such endpoint', 404); });
  hub.set('/api/state', () => ({ values: {} }));
  hub.set('/api/workstreams', () => ({ workstreams: [], total: 0 }));
  drawing.clear();
  calls.length = 0;
  scrolls.length = 0;
  brought.length = broughtAs.length = 0;
  for (const { id } of ui.get().toasts) ui.dismiss(id);
}

/** Lets what the hub answered reach the page, which reads it in a few turns of its own. */
export const answered = (): Promise<void> => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => { setImmediate(r); }); });

/** Lets `ms` go by in small steps, as a browser draws between its timers. */
export async function wait(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 10) await act(async () => { mock.timers.tick(Math.min(10, left)); });
}

/** The page sleeps, as in a pocket: `ms` go by in which nothing of it runs. */
export const sleeps = (ms: number): Promise<void> => act(async () => { mock.timers.setTime(Date.now() + ms); mock.timers.tick(10); });

export interface Drawn {
  show(view: ReactNode): Promise<void>;
  /** The words of what carries this test id (or, here and below, this title), or null when nothing does. */
  text(testId: string): string | null;
  /** How far down the page it stands: from the top of the list that scrolls it, too, however far that is scrolled. */
  down(testId: string): number;
  /** How high it is, with all that is in it. */
  tall(testId: string): number;
  /** What React gave it: its value, its title, whether it is off. */
  props(testId: string): Record<string, unknown>;
  /** The thing itself, for what it is drawn of; and how many in it have this attribute. */
  node(testId: string): unknown;
  with(testId: string, attribute: string): number;
  /** Calls its handler: nothing when it is not there or is off. */
  fire(testId: string, on: string, event?: object): Promise<void>;
  tap(testId: string): Promise<void>;
  /** The keyboard goes to it, away from where it was; null: to the page. */
  focus(testId: string | null): Promise<void>;
  /** Puts it so far down from its line, or scrolls it. `told`: false as in the moment before the browser tells the page of what it laid out. */
  lay(testId: string, where: Partial<Record<'offsetLeft' | 'offsetTop' | 'scrollTop' | 'scrollHeight' | 'clientHeight', number>>, told?: boolean): Promise<void>;
  close(): Promise<void>;
}

/** Draws `view`. What it draws into the body (a dialog) is found as well. */
export async function draw(view: ReactNode): Promise<Drawn> {
  const box = make('div'), root = createRoot(box as unknown as Element);
  const find = (id: string) => [...box.all(), ...page.body.all()].find((n) => n.attributes['data-testid'] === id || n.attributes.title === id);
  const propsOf = (n: Node | undefined) => (n ? Object.entries(n).find(([k]) => k.startsWith('__reactProps$'))?.[1] as Record<string, unknown> : {});
  const show = (v: ReactNode) => act(async () => { root.render(v); });
  const fire = (id: string, on: string, event: object = {}) => act(async () => { const p = propsOf(find(id)); if (!p.disabled) (p[on] as ((e: object) => void) | undefined)?.(event); });
  await show(view);
  return {
    show, text: (id) => find(id)?.textContent ?? null, down: (id) => find(id)!.offsetTop, tall: (id) => find(id)!.tall, props: (id) => propsOf(find(id)), node: (id) => find(id), with: (id, a) => find(id)!.all().filter((n) => a in n.attributes).length, fire, tap: (id) => fire(id, 'onClick'),
    lay: (id, where, told = true) => act(async () => { Object.assign(find(id)!, where); if (told) for (const fn of [...watching]) fn(); }),
    focus: (id) => act(async () => {
      const was = page.activeElement!, gone = propsOf(was)?.onBlur as (() => void) | undefined;
      page.activeElement = (id !== null && find(id)) || page.body;
      if (was !== page.activeElement) gone?.();
    }),
    close: () => act(async () => { page.activeElement = page.body; root.unmount(); }),
  };
}
