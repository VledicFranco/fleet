// Live xterm.js view of one session. Hydrates from the hub's snapshot, then applies streamed frames
// in seq order. The PTY size is owned by the node: the view follows session.cols/rows, and "Fit"
// asks the hub to resize the PTY to this viewport (this viewer becomes the driver). It opens at its end, where Claude writes
// and asks, and stays there while more comes, unless the owner scrolled away from it. Every key typed in it is the
// session's, Tab too: so Tab stops at its frame and goes on, Enter goes in and F6 comes out again. Once keys may have gone nowhere
// none follow them until the owner has looked: that is said on the prompt box (KeysLost.tsx), and going in by hand is having looked.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import type { TermSnapshot } from '@fleet/protocol';
import { wsManager, type TermHandler } from '../data/index.ts';
import { chunkInput, isTerminalAnswer, typedKeys } from '@fleet/protocol/browser';
import { useFleet } from '../kit/index.ts';
import { followEnd, lastLine } from './follow.ts';
import { loginLink } from './link.ts';

declare global {
  interface Window {
    __fleetTerm?: { screen: () => string; cols: number; rows: number; sessionId: string };
  }
}

/** The rows on the screen, after `above` of those that went off its top. */
function screenRows(term: Terminal, above = 0): string[] {
  const buf = term.buffer.active;
  return Array.from({ length: above + term.rows }, (_, i) => (buf.getLine(buf.baseY - above + i)?.translateToString(true) ?? '').replace(/\s+$/, ''));
}
/** The page its login asks to open. On a screen of a phone's width the address alone is a dozen rows, and may begin above it. */
function loginOn(term: Terminal): string | null {
  const above = Math.min(term.buffer.active.baseY, 40);
  return loginLink(screenRows(term, above), above);
}
const screenText = (term: Terminal): string => screenRows(term).join('\n').replace(/\n+$/, '');

/** How long it is said at the least that keys may not have arrived: the owner types on, and the next may arrive at once. */
const READ_MS = 5000;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function TerminalPane({ sessionId, cols, rows, title, ended, onLogin, enterRef }: {
  sessionId: string; cols: number; rows: number; title?: string; /** Nothing more comes: with nothing in it, it is not shown. */ ended: boolean;
  /** For a login's terminal alone: told the page it asks to open, and null once that is gone from it. */ onLogin?: (href: string | null) => void;
  /** Where its page finds the way into it. */ enterRef: MutableRefObject<() => void>;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [attached, setAttached] = useState(false);
  const [blank, setBlank] = useState(false);
  const { connected, keysLost } = useFleet(), missed = keysLost === sessionId;
  // What is said of them lies over the foot of a phone's page, and the line to look at may stand there.
  useEffect(() => { if (missed) frameRef.current?.scrollIntoView({ block: 'nearest' }); }, [missed]);
  const login = useRef(onLogin);
  login.current = onLogin;

  useEffect(() => {
    const host = hostRef.current, frame = frameRef.current;
    if (!host || !frame) return;
    // Born at the session's own size, so the snapshot does not resize (and reflow) a default 80×24 grid.
    const term = new Terminal({
      ...(cols > 0 && rows > 0 ? { cols, rows } : {}),
      fontFamily: "'SF Mono', ui-monospace, Menlo, Monaco, monospace",
      fontSize: 13,
      allowProposedApi: true,
      scrollback: 5000,
      cursorBlink: true,
      theme: { background: '#0a0c11', foreground: '#dfe3ee', cursor: '#ff9d76', selectionBackground: 'rgba(255, 157, 118, 0.28)' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(host);
    if (term.textarea) term.textarea.tabIndex = -1;
    // A key held down since before the terminal had the keys repeats nothing in it: the Enter that led here, or what was meant for a browser that went.
    const began = new Set<string>();
    term.textarea?.addEventListener('focus', () => { began.clear(); });
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown' && !e.repeat) began.add(e.code);
      if (e.repeat && !began.has(e.code)) { e.preventDefault(); return false; }
      if (e.key !== 'F6') return true;
      if (e.type === 'keydown') { e.preventDefault(); frameRef.current?.focus(); }
      return false;
    });
    if (!location.search.includes('nowebgl')) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        /* DOM renderer fallback */
      }
    }
    termRef.current = term;
    fitRef.current = fit;

    const expose = () => {
      window.__fleetTerm = { screen: () => screenText(term), cols: term.cols, rows: term.rows, sessionId };
    };
    expose();
    const end = followEnd(term, frame);
    const written = () => {
      end.follow();
      setBlank(term.buffer.active.baseY === 0 && lastLine(term) < 0);
      if (login.current) login.current(loginOn(term));
    };

    let lastSeq = -1;
    let hydrated = false;
    let pending: { seq: number; data: string }[] = [];
    let told = 0, goes: ReturnType<typeof setTimeout> | undefined;
    /** Keys arrive again, or the terminal is there anew and shows what did: no more is said of those that did not, once it could be read. */
    const lostNoMore = () => { clearTimeout(goes); goes = setTimeout(() => setLost(null), Math.max(0, told + READ_MS - Date.now())); };
    const handler: TermHandler = {
      onSnapshot(s: TermSnapshot) {
        term.reset();
        if (s.cols !== term.cols || s.rows !== term.rows) term.resize(s.cols, s.rows);
        term.write(s.data, written);
        lastSeq = s.seq;
        hydrated = true;
        for (const f of pending) if (f.seq > lastSeq) { lastSeq = f.seq; term.write(f.data, written); }
        pending = [];
        setError(null);
        lostNoMore();
        setAttached(true);
        expose();
      },
      onData(seq, data) {
        if (!hydrated) { pending.push({ seq, data }); return; }
        if (seq <= lastSeq) return;
        lastSeq = seq;
        term.write(data, written);
      },
      onError(message, keys) {
        if (!keys) { setError(message); return; }
        clearTimeout(goes);
        told = Date.now();
        setLost(message);
      },
      onTyped: lostNoMore,
    };
    wsManager.attach(sessionId, handler);
    const input = term.onData((data) => {
      if (isTerminalAnswer(data)) return; // a program asked, nobody typed: it goes unanswered, as while no page shows the terminal
      const typed = typedKeys(data) !== ''; // what xterm sends by itself is no key, and nothing misses it
      for (const piece of chunkInput(data)) if (typed) wsManager.type(sessionId, piece); else wsManager.send({ t: 'input', sessionId, data: piece });
    });
    const resized = term.onResize(expose);

    return () => {
      wsManager.detach(sessionId, handler);
      clearTimeout(goes);
      input.dispose();
      resized.dispose();
      end.stop();
      login.current?.(null);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      if (window.__fleetTerm?.sessionId === sessionId) delete window.__fleetTerm;
    };
  }, [sessionId]);

  // Follow the PTY size (another viewer, or the supervisor, may have resized it).
  useEffect(() => {
    const term = termRef.current;
    if (term && cols > 0 && rows > 0 && (term.cols !== cols || term.rows !== rows)) term.resize(cols, rows);
  }, [cols, rows]);

  const fitToView = () => {
    const term = termRef.current, host = hostRef.current, frame = frameRef.current;
    if (!host || !frame) return;
    // Measured at what is in sight: the host is as wide as the grid it holds, and would propose that again.
    host.style.width = `${frame.clientWidth}px`;
    const dims = fitRef.current?.proposeDimensions();
    host.style.width = '';
    if (!term || !dims || !dims.cols || !dims.rows) return;
    const c = clamp(dims.cols, 20, 500);
    const r = clamp(dims.rows, 5, 200);
    term.resize(c, r);
    wsManager.send({ t: 'resize', sessionId, cols: c, rows: r });
  };

  /** Into it, by the owner's own hand: what did not arrive has been looked at, once it can be. */
  const enter = () => { if (connected) wsManager.goOn(sessionId); termRef.current?.focus(); };
  enterRef.current = enter;

  return (
    <div className="term-pane" hidden={ended && blank}>
      <div className="term-toolbar">
        <span className="term-lights" aria-hidden="true"><i /><i /><i /></span>
        <span className="term-title" title={title}>{title ?? 'claude'}</span>
        <span className="muted small">{cols}×{rows}{attached ? '' : ' · attaching…'}</span>
        <button className="btn btn-small btn-quiet" onClick={fitToView} title="Resize the session to fit this window" data-testid="fit-terminal">Fit to window</button>
      </div>
      {/* Both always there, for a screen reader tells what changes in one and not what comes with it; empty, they take no room. */}
      <div className={error ? 'error' : undefined} role="status" data-testid="terminal-error">{error}</div>
      <div className={lost ? 'error' : undefined} role="status" data-testid="keys-error">{lost && `Some keys may not have arrived: ${lost}`}</div>
      <div className="term-wrap" ref={frameRef} tabIndex={0} role="group" aria-label="The session's terminal: Enter to type in it, F6 to leave it" data-testid="terminal-frame"
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); if (!e.repeat) enter(); } }}>
        <div className="term-host" ref={hostRef} data-testid="terminal" onClick={enter} />
      </div>
    </div>
  );
}
