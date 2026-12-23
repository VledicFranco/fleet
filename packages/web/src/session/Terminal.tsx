// Live xterm.js view of one session. Hydrates from the hub's snapshot, then applies streamed frames
// in seq order. The PTY size is owned by the node: the view follows session.cols/rows, and "Fit"
// asks the hub to resize the PTY to this viewport (this viewer becomes the driver). It opens at its end, where Claude writes
// and asks, and stays there while more comes, unless the owner scrolled away from it. Every key typed in it is the
// session's, Tab too: so Tab stops at its frame and goes on, Enter goes in and F6 comes out again.
import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import type { TermSnapshot } from '@fleet/protocol';
import { wsManager, type TermHandler } from '../data/index.ts';
import { chunkInput } from '@fleet/protocol/browser';
import { loginLink } from './link.ts';

declare global {
  interface Window {
    __fleetTerm?: { screen: () => string; cols: number; rows: number; sessionId: string };
  }
}

function screenRows(term: Terminal): string[] {
  const buf = term.buffer.active;
  return Array.from({ length: term.rows }, (_, i) => (buf.getLine(buf.baseY + i)?.translateToString(true) ?? '').replace(/\s+$/, ''));
}
const screenText = (term: Terminal): string => screenRows(term).join('\n').replace(/\n+$/, '');

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The last line of the screen that holds anything, from 0; -1 when nothing does. */
function lastLine(term: Terminal): number {
  const buf = term.buffer.active;
  let at = term.rows - 1;
  while (at >= 0 && !buf.getLine(buf.baseY + at)?.translateToString(true).trim()) at--;
  return at;
}

/**
 * Keeps the frame at the end of what is written: a screen is often higher than its frame, and Claude Code leaves blank rows
 * under its prompt. Who scrolled away from there stays where they are.
 */
function followEnd(term: Terminal, frame: HTMLElement): { follow: () => void; stop: () => void } {
  const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
  let end = 0, height = -1, follows = true;
  // Only in a frame of the size it was left at: as that changes, the browser moves what is in it, not the owner.
  const look = () => { if (frame.clientHeight === height) follows = frame.scrollTop >= Math.min(end, frame.scrollHeight - height) - 8; };
  const follow = () => {
    look();
    height = frame.clientHeight;
    end = Math.max(0, ((lastLine(term) + 1) * (screen?.offsetHeight ?? 0)) / term.rows - height);
    if (follows) frame.scrollTop = end;
  };
  const sized = new ResizeObserver(follow);
  for (const el of [frame, screen]) if (el) sized.observe(el);
  frame.addEventListener('scroll', look, { passive: true });
  return { follow, stop: () => { sized.disconnect(); frame.removeEventListener('scroll', look); } };
}

export function TerminalPane({ sessionId, cols, rows, title, ended, onLogin }: {
  sessionId: string; cols: number; rows: number; title?: string; /** Nothing more comes: with nothing in it, it is not shown. */ ended: boolean;
  /** For a login's terminal alone: told the page it asks to open, and null once that is gone from it. */ onLogin?: (href: string | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attached, setAttached] = useState(false);
  const [blank, setBlank] = useState(false);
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
    term.attachCustomKeyEventHandler((e) => {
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
      login.current?.(loginLink(screenRows(term)));
    };

    let lastSeq = -1;
    let hydrated = false;
    let pending: { seq: number; data: string }[] = [];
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
        setAttached(true);
        expose();
      },
      onData(seq, data) {
        if (!hydrated) { pending.push({ seq, data }); return; }
        if (seq <= lastSeq) return;
        lastSeq = seq;
        term.write(data, written);
      },
      onError(message) {
        setError(message);
      },
    };
    wsManager.attach(sessionId, handler);
    const input = term.onData((data) => { for (const piece of chunkInput(data)) wsManager.send({ t: 'input', sessionId, data: piece }); });
    const resized = term.onResize(expose);

    return () => {
      wsManager.detach(sessionId, handler);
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

  return (
    <div className="term-pane" hidden={ended && blank}>
      <div className="term-toolbar">
        <span className="term-lights" aria-hidden="true"><i /><i /><i /></span>
        <span className="term-title" title={title}>{title ?? 'claude'}</span>
        <span className="muted small">{cols}×{rows}{attached ? '' : ' · attaching…'}</span>
        <button className="btn btn-small btn-quiet" onClick={fitToView} title="Resize the session to fit this window" data-testid="fit-terminal">Fit to window</button>
      </div>
      {error && <div className="error" data-testid="terminal-error">{error}</div>}
      <div className="term-wrap" ref={frameRef} tabIndex={0} role="group" aria-label="The session's terminal: Enter to type in it, F6 to leave it" data-testid="terminal-frame"
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); termRef.current?.focus(); } }}>
        <div className="term-host" ref={hostRef} data-testid="terminal" onClick={() => termRef.current?.focus()} />
      </div>
    </div>
  );
}
