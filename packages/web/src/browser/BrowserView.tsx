// The live picture of a session's browser (W-2, ADR-040), with a slim bar over it: its state, the site and the rest of
// the address, the title, and the one button that takes it over or hands it back. Only the newest picture is drawn, at
// the page's own shape, on a calm ground. While the owner holds it the bar is filled and says who waits, the picture takes
// the pointer, and with the focus in it every key is the watched page's (F6 leaves it, as it leaves a terminal; Esc is
// the page's, so the button hands it back, and so does closing the view, or the page itself). Looking away does not: a
// hold outlasts a hidden tab, so a code read in another app can be typed. No key stays down in the page behind the
// owner's back: one that is down when the keys leave the picture, or the hold ends, is let go of. Under a finger a tap
// is a click, a drag scrolls, and a line under the picture types into the page, for a picture cannot raise a phone's keyboard.
// A phone draws a desktop page about a quarter of its size: two fingers make the picture larger and move it in its place, and so
// does a button in its corner; one finger stays the page's while the owner drives, and moves the larger picture while they
// only look. The bar and the keys stay where they are.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { SessionInfo, ViewFrame, ViewInput } from '@fleet/protocol';
import { sameKey } from '@fleet/protocol/browser';
import { errorText, sessionName, ui, views } from '../data/index.ts';
import { AnswerButton, freshKey, Icon, useFleet, useLost, useMedia, useTick } from '../kit/index.ts';
import { Burst, buttonOf, Finger, Fingers, FIT, keyOf, LEAVE, placeOf, settled, textOf, wheelOf, zoomed, ZOOM_STEP, type Zoom } from './input.ts';
import { hasTheKeys, keysAreItsAgain, keysAreNobodys, typesInto } from './spent.ts';
import { useInSight, useView } from './useView.ts';
import { addressOf, browsingOf, holdLeft, PHASE_WORD, phaseOf, phaseWords, startsWhen, viewTarget } from './words.ts';

/** How long the button shows what the owner asked for before the fleet has said so. */
const WISH_MS = 5000;

export function BrowserView({ session: s, onClose, wide, onWide, onDrives }: {
  session: SessionInfo;
  /** Closes the view, where its place has a way to: that hands the browser back too. */
  onClose?: () => void;
  /** Beside a chat or a terminal: whether the picture has the larger share, and the button that changes it. */
  wide?: boolean; onWide?: (wide: boolean) => void;
  /** Told before it is drawn whether the owner drives, as this view shows it: what stands around it follows that and no guess of its own. */
  onDrives?: (drives: boolean) => void;
}) {
  const fleet = useFleet();
  const lost = useLost() !== null;
  const touch = useMedia('(pointer: coarse)');
  const target = viewTarget(s), name = sessionName(s);
  const node = fleet.nodes.find((n) => n.id === s.nodeId);
  const browsing = browsingOf(s, fleet.sessions);
  // One browser can have several agents in it (W-2): a guest's view says whose it is, and taking it over makes them all wait.
  const host = target === s.id ? null : fleet.sessions.find((x) => x.id === target) ?? null;
  const others = fleet.sessions.filter((x) => x.id !== s.id && x.state !== 'exited' && viewTarget(x) === target);
  const who = others.length === 0 ? name : others.length === 1 ? `${name} and ${sessionName(others[0]!)}` : `${name} and ${others.length} others`;

  const root = useRef<HTMLElement>(null), stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), acts = useRef<HTMLSpanElement>(null);
  const inSight = useInSight(root);
  /** The page's own size, in its pixels: what a finger's drag is counted in, and the shape the picture keeps. */
  const page = useRef({ width: 1280, height: 800 });
  const [shape, setShape] = useState(1.6);
  const newest = useRef<ViewFrame | null>(null), painting = useRef(false);
  const paint = useCallback(async () => {
    if (painting.current) return;
    painting.current = true;
    try {
      // Never a queue: whatever came while one was drawn, only the newest is drawn next.
      for (let f = newest.current; f; f = newest.current) {
        newest.current = null;
        const c = canvas.current;
        if (!c) break;
        let picture: ImageBitmap;
        try { picture = await createImageBitmap(new Blob([f.jpeg as BlobPart], { type: 'image/jpeg' })); } catch { continue; }
        // Drawn at the picture's own pixels, and sized by the stylesheet: as sharp as it was sent, on any screen.
        if (c.width !== picture.width || c.height !== picture.height) { c.width = picture.width; c.height = picture.height; }
        c.getContext('2d')?.drawImage(picture, 0, 0);
        picture.close();
        if (f.width > 0 && f.height > 0) { page.current = { width: f.width, height: f.height }; setShape(f.width / f.height); }
      }
    } finally { painting.current = false; }
  }, []);
  const draw = useCallback((f: ViewFrame) => { newest.current = f; void paint(); }, [paint]);

  // The hold: what the owner asked for shows at once, and the fleet's word corrects it.
  const real = browsing?.held ?? false;
  const [wish, setWish] = useState<boolean | null>(null);
  /** This view took it: leaving the view gives it back, and a hidden tab does not stop the watching. */
  const mine = useRef(false);
  const { shown, error, picture } = useView(target, inSight && s.state !== 'exited', draw, mine.current && (wish ?? real));
  useEffect(() => { if (wish !== null && wish === real) setWish(null); }, [wish, real]);
  // A hold that ended by itself (three minutes without a move) is not this view's any more: one taken since, on another
  // device, is not this view's to end when it closes.
  const was = useRef(real);
  useEffect(() => { if (was.current && !real && wish === null) mine.current = false; was.current = real; }, [real, wish]);
  useEffect(() => {
    if (wish === null) return;
    const t = setTimeout(() => { if (wish && !real && !typesInto()) drove.current = false; flushSync(() => setWish(null)); }, WISH_MS);
    return () => clearTimeout(t);
  }, [wish]);
  const phase = phaseOf({ ended: s.state === 'exited', online: node?.online ?? false, error, open: shown?.open ?? null, browsing: browsing !== null, picture, held: browsing !== null && (wish ?? real) });
  const driving = phase === 'held';
  useLayoutEffect(() => { onDrives?.(driving); return () => onDrives?.(false); }, [driving]);
  // Theirs until now as this view said it, the fleet's word on it still on its way or not, and not handed back by them: what they type on is meant for its page.
  // Read as it is drawn, for the line under the picture goes with the hold.
  const drove = useRef(false), typesOn = drove.current && !driving && wish !== false && hasTheKeys();
  useLayoutEffect(() => { if (typesOn) keysAreNobodys(); else if (driving && !drove.current) keysAreItsAgain(); drove.current = driving; });
  /** When the owner last moved in it, from this view: the hold ends by itself so long after. Null: it was taken elsewhere. */
  const moved = useRef<number | null>(null);
  const hold = async (on: boolean) => {
    if (!on) letGo.current();
    setWish(on);
    mine.current = on;
    moved.current = on ? Date.now() : null;
    // It was never theirs: only what they typed into its page meanwhile goes on for that. Drawn at once: the toast that says why would draw it as theirs once more.
    const refused = () => { mine.current = false; if (!typesInto()) drove.current = false; flushSync(() => setWish(null)); };
    try {
      if ((await views.hold(target, on)).held !== on) refused();
    } catch (e) {
      refused();
      ui.toast('err', on ? `${name} keeps its browser` : 'The browser was not handed back', errorText(e));
    }
  };
  useEffect(() => () => { if (mine.current) { letGo.current(); void views.hold(target, false).catch(() => undefined); } }, [target]);
  // The page itself goes away (its tab closed, another address): handed back on its way out, as far as a browser lets a page.
  useEffect(() => {
    const leave = () => { if (mine.current) views.leaving(target); };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [target]);
  useTick(driving ? 1000 : 60_000);
  const left = driving ? holdLeft(moved.current, Date.now()) : null;

  // How large the picture stands in its place (a phone): this view's alone, and its own size again in another's browser.
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const large = zoom.z > 1, fingers = useRef(new Fingers()), pan = useRef<{ clientX: number; clientY: number } | null>(null);
  const place = useRef<HTMLDivElement>(null), zoomer = useRef<HTMLButtonElement>(null);
  useEffect(() => { setZoom(FIT); }, [target]);
  /** How far the larger picture may be pulled up past its lower edge, as a share of its place: the room its button takes there. */
  const past = (): number => {
    const p = place.current?.getBoundingClientRect(), b = zoomer.current?.getBoundingClientRect();
    return p && b && p.height > 0 && b.top < p.bottom ? Math.min(1, (p.bottom - b.top) / p.height) : 0;
  };

  // The owner's hand.
  const burst = useRef(new Burst()), finger = useRef(new Finger()), drawn = useRef(0);
  const go = (evs: ViewInput[]) => {
    for (const ev of evs) views.input(target, ev);
    if (evs.length) moved.current = Date.now();
  };
  const act = (ev: ViewInput) => {
    go(burst.current.push(ev));
    if (burst.current.waits && !drawn.current) drawn.current = requestAnimationFrame(() => { drawn.current = 0; go(burst.current.flush()); });
  };
  useEffect(() => () => cancelAnimationFrame(drawn.current), []);
  const acting = useRef(act);
  acting.current = act;
  /** The keys that are down in the watched page by this view's doing: each comes up when the keys leave the picture or the hold ends. */
  const down = useRef(new Set<string>());
  const letGo = useRef(() => undefined as void);
  letGo.current = () => { for (const key of [...down.current]) { down.current.delete(key); act({ k: 'key', down: false, key }); } };
  // The wheel is the page's own unless it is told otherwise before it scrolls: React's listener comes too late for that.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !driving) return;
    const turn = (e: WheelEvent) => { e.preventDefault(); acting.current(wheelOf(e, placeOf(e, c.getBoundingClientRect()))); };
    c.addEventListener('wheel', turn, { passive: false });
    return () => c.removeEventListener('wheel', turn);
  }, [driving]);

  // Another finger down, wherever it is, ends what the one on the picture began: the two are a pinch, also where one of
  // them missed the picture, and never a tap or a drag in the watched page.
  useEffect(() => {
    const other = (e: PointerEvent) => { if (e.pointerType === 'touch') { finger.current.cancel(); pan.current = null; } };
    window.addEventListener('pointerdown', other, true);
    return () => window.removeEventListener('pointerdown', other, true);
  }, []);

  const [typed, setTyped] = useState('');
  const press = (key: string) => { act({ k: 'key', down: true, key }); act({ k: 'key', down: false, key }); };
  const where = addressOf(shown?.url), words = phaseWords(phase, name, node?.name ?? 'Its computer', error, startsWhen(s, fleet.sessions));
  const label = `${PHASE_WORD[phase]}${lost ? ', as it was' : ''}`;
  // What a finger began ends as a hold begins or ends under it: a drag begun in one hold scrolls nothing in the next, and a
  // picture moved while looking does not jump once the hold is handed back.
  useEffect(() => { finger.current.cancel(); pan.current = null; }, [driving]);

  // Where the picture does not let a finger scroll Fleet's page (larger than its place, or driven), the browser still
  // follows a finger lifted in motion with a fling of its own, which moves nothing, and a tap that comes while it lasts
  // (half a second after a quick drag) only ends it: «Take over» or «Fit» pressed right after moving the picture did
  // nothing. A move the page takes for itself is followed by none. Seen in Chromium on Windows with a finger lifted in
  // motion (the tap got its down and up and no click), not in the Chromium of the test containers, nor after a finger that
  // rested before it lifted.
  useEffect(() => {
    const picture = canvas.current;
    if (!picture || !(large || driving)) return;
    const own = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); };
    picture.addEventListener('touchmove', own, { passive: false });
    return () => picture.removeEventListener('touchmove', own);
  }, [large, driving]);

  // One line at any width: its end is cut before it grows, so the seconds stand at its head, and it is read whole where the pointer rests on it.
  const says = left === null ? `You are driving. ${who} ${others.length ? 'wait' : 'waits'}.` : `In ${left} s ${who} ${others.length ? 'have' : 'has'} it back, unless you go on.`;
  const canShare = s.state !== 'exited' && s.role !== 'login' && (node?.online ?? false);

  return (
    <section ref={root} className={`bv${driving ? ' bv-driving' : ''}`} aria-label={`${name}'s browser`} data-phase={phase} data-stale={lost || undefined} data-testid="browser-view">
      <header className="bv-bar">
        <span className="bv-state" title={label}><i className="bv-dot" aria-hidden="true" /><span className="sr" data-testid="view-state">{label}</span></span>
        {driving && (
          <span className="bv-nav">
            <button className="icon-btn" onClick={() => act({ k: 'go', to: 'back' })} aria-label="Back" title="Back" data-testid="view-back"><Icon name="back" /></button>
            <button className="icon-btn" onClick={() => act({ k: 'go', to: 'forward' })} aria-label="Forward" title="Forward" data-testid="view-forward"><Icon name="forward" /></button>
            <button className="icon-btn" onClick={() => act({ k: 'go', to: 'reload' })} aria-label="Load the page again" title="Load the page again" data-testid="view-reload"><Icon name="refresh" /></button>
          </span>
        )}
        <span className="bv-where" data-testid="view-address">
          {where ? <>{where.host && <b>{where.host}</b>}{where.rest && <span>{where.rest}</span>}</> : <span>{phase === 'live' || phase === 'held' ? 'A blank tab' : `${name}'s browser`}</span>}
        </span>
        {driving
          ? <span className="bv-title bv-says" role="status" title={says} data-testid="view-driving">{left === null ? says : <>In <b data-testid="view-left">{left} s</b>{says.slice(`In ${left} s`.length)}</>}</span>
          : <span className="bv-title" data-testid="view-title">{host && <b data-testid="view-host">{sessionName(host)}'s browser{shown?.title ? ' · ' : ''}</b>}{shown?.title ?? ''}</span>}
        {(shown?.tabs ?? 0) > 1 && <span className="chip bv-tabs" data-testid="view-tabs">{shown!.tabs} tabs</span>}
        {/* The view comes back by itself, over what the owner was at (Pane.tsx): a tap meant for that holds no browser and opens no form. */}
        <span ref={acts} className="bv-acts">
          {/* One button in two states, for React too: the keys stay on it. An Enter held down is one, and does not take the other act as well. */}
          {driving
            ? <AnswerButton answers="hand back" onKeyDown={freshKey} className="btn btn-primary btn-small bv-hold" onClick={() => void hold(false)} title={`${name} goes on in its browser`} data-testid="view-hand-back">Hand back</AnswerButton>
            : <AnswerButton answers="take over" onKeyDown={freshKey} className="btn btn-small bv-hold" disabled={phase !== 'live' || lost} onClick={() => void hold(true)} title={`Click, type and scroll in it yourself. ${name} waits meanwhile.`} data-testid="view-take-over"><Icon name="target" size={14} /> Take over</AnswerButton>}
          {canShare && !driving && <AnswerButton answers="add an agent" className="btn btn-small btn-quiet bv-share" onClick={() => ui.open({ kind: 'new-session', nodeId: s.nodeId, join: target })} aria-label="Add an agent to this browser" title="Start another session that works in this same browser, with its tabs and logins" data-testid="view-add-agent"><Icon name="plus" size={14} /><span className="bv-long">Add an agent</span><span className="bv-short">Agent</span></AnswerButton>}
          {onWide && <button className="icon-btn bv-size" onClick={() => onWide(!wide)} aria-pressed={!!wide} aria-label={wide ? 'Give the browser less room' : 'Give the browser more room'} title={wide ? 'Give the browser less room' : 'Give the browser more room'} data-testid="view-size"><Icon name="fit" /></button>}
          {onClose && <button className="icon-btn bv-close" onClick={onClose} aria-label="Close the browser" title={driving ? 'Hand back and close' : 'Close the browser'} data-testid="view-close"><Icon name="x" /></button>}
        </span>
      </header>
      <div ref={stage} className="bv-stage" style={{ '--bv-shape': String(shape) } as React.CSSProperties} tabIndex={driving ? 0 : -1} role="group"
        aria-label={driving ? `${name}'s page: every key goes to it, ${LEAVE} leaves it` : `${name}'s page, as it is now`} data-testid="view-stage"
        onKeyDown={(e) => {
          if (e.key === LEAVE) { e.preventDefault(); acts.current?.querySelector<HTMLElement>('.bv-hold')?.focus(); return; }
          if (!driving) return;
          e.stopPropagation(); // no key of the page's own fires meanwhile (UX rule 7)
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return; // the paste itself brings the text
          const key = keyOf(e.nativeEvent);
          if (key === null) return;
          e.preventDefault();
          down.current.add(key);
          act({ k: 'key', down: true, key });
        }}
        onBlur={() => { if (driving) letGo.current(); }}
        onKeyUp={(e) => {
          if (!driving || e.key === LEAVE) return;
          e.stopPropagation();
          const key = keyOf(e.nativeEvent);
          // Under the name it went down with: `a` comes up for the `A` that went down when Shift was let go of first.
          if (key !== null) for (const k of sameKey(down.current, key)) { down.current.delete(k); act({ k: 'key', down: false, key: k }); }
        }}
        onPaste={(e) => { if (!driving) return; e.preventDefault(); for (const ev of textOf(e.clipboardData.getData('text'))) act(ev); }}>
        <div ref={place} className="bv-place" data-zoomed={large || undefined} data-testid="view-place">
        <canvas ref={canvas} className="bv-picture" width={1280} height={800} aria-hidden="true" data-testid="view-canvas"
          style={large ? { transform: `translate(${zoom.x * 100}%, ${zoom.y * 100}%) scale(${zoom.z})` } : undefined}
          onContextMenu={(e) => { if (driving) e.preventDefault(); }}
          onPointerDown={(e) => {
            const touched = e.pointerType === 'touch';
            if (!driving && !touched) return;
            if (driving) stage.current?.focus({ preventScroll: true });
            if (touched) {
              // Two fingers hold the picture itself, whoever drives: what the first one began (a tap, a drag) ends there, for good.
              if (fingers.current.down(e.pointerId, e, e.currentTarget.getBoundingClientRect(), zoom, e.isPrimary)) { finger.current.cancel(); pan.current = null; }
              else if (driving) finger.current.down(e, Date.now());
              else pan.current = { clientX: e.clientX, clientY: e.clientY };
              return;
            }
            e.currentTarget.setPointerCapture?.(e.pointerId);
            const at = placeOf(e, e.currentTarget.getBoundingClientRect());
            act({ k: 'move', ...at });
            act({ k: 'down', ...at, button: buttonOf(e.button) });
          }}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (e.pointerType !== 'touch') { if (driving) act({ k: 'move', ...placeOf(e, box) }); return; }
            const held = fingers.current.move(e.pointerId, e, box, zoom, past());
            if (held) { setZoom(held); return; }
            if (driving) { const scroll = finger.current.move(e, box, page.current.width / (box.width || 1)); if (scroll) act(scroll); return; }
            const from = pan.current;
            if (!from) return;
            // Only looking: one finger moves a picture larger than its place, as far as the finger went (at its own size there is nowhere to move it).
            const dx = ((e.clientX - from.clientX) / (box.width || 1)) * zoom.z, dy = ((e.clientY - from.clientY) / (box.height || 1)) * zoom.z;
            const room = past();
            pan.current = { clientX: e.clientX, clientY: e.clientY };
            setZoom((v) => settled({ z: v.z, x: v.x + dx, y: v.y + dy }, room));
          }}
          onPointerUp={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (e.pointerType !== 'touch') { if (driving) act({ k: 'up', ...placeOf(e, box), button: buttonOf(e.button) }); return; }
            fingers.current.up(e.pointerId);
            pan.current = null;
            // A click, if the finger began in this hold and stayed where it went down: a hold that began or ended under it left it nothing (above).
            for (const ev of finger.current.up(box, Date.now())) act(ev);
          }}
          onPointerCancel={(e) => { fingers.current.up(e.pointerId); pan.current = null; finger.current.cancel(); }} />
        {touch && (phase === 'live' || phase === 'held') && (
          // Its keys are its own while the owner drives: none of them goes to the watched page. While they look, a key is the page's that holds the view (Esc closes it).
          <button ref={zoomer} type="button" className="bv-zoom" onClick={() => setZoom((v) => (v.z > 1 ? FIT : zoomed(FIT, ZOOM_STEP, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 })))} onKeyDown={driving ? (e) => e.stopPropagation() : undefined}
            aria-label={large ? 'Fit: show the whole page again' : 'Zoom: make the page larger'} data-testid="view-zoom">{large ? 'Fit' : 'Zoom'}</button>
        )}
        </div>
        {words && (
          <div className="bv-empty" role="status" data-testid="view-empty">
            <Icon name="globe" size={26} />
            <b>{words.says}</b>
            {words.more && <p>{words.more}</p>}
            {words.again && <button className="btn btn-small" disabled={lost} onClick={() => views.again(target)} data-testid="view-again"><Icon name="refresh" size={14} /> Try again</button>}
          </div>
        )}
      </div>
      {driving && touch && (
        <form className="bv-type" data-writes onSubmit={(e) => { e.preventDefault(); if (typed) { for (const ev of textOf(typed)) act(ev); setTyped(''); } else press('Enter'); }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type into the page" aria-label="Type into the page" enterKeyHint="send" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} data-testid="view-type" />
          <button type="button" className="btn btn-small" onClick={() => press('Backspace')} aria-label="Delete a letter in the page" data-testid="view-backspace">⌫</button>
          <button type="button" className="btn btn-small" onClick={() => { if (typed) { for (const ev of textOf(typed)) act(ev); setTyped(''); } press('Enter'); }} data-testid="view-enter">Enter</button>
        </form>
      )}
    </section>
  );
}
