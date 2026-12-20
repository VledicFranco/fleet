// Live xterm.js view of one session. Hydrates from the hub's snapshot, then applies streamed frames
// in seq order. The PTY size is owned by the node: the view follows session.cols/rows, and "Fit"
// asks the hub to resize the PTY to this viewport (this viewer becomes the driver). Every key typed in it is the
// session's, Tab too: so Tab stops at its frame and goes on, Enter goes in and F6 comes out again.
import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import type { TermSnapshot } from '@fleet/protocol';
import { wsManager, type TermHandler } from '../data/index.ts';
import { chunkInput } from '@fleet/protocol/browser';

declare global {
  interface Window {
    __fleetTerm?: { screen: () => string; cols: number; rows: number; sessionId: string };
  }
}

function screenText(term: Terminal): string {
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = buf.baseY; i < buf.baseY + term.rows; i++) lines.push((buf.getLine(i)?.translateToString(true) ?? '').replace(/\s+$/, ''));
  return lines.join('\n').replace(/\n+$/, '');
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function TerminalPane({ sessionId, cols, rows, title }: { sessionId: string; cols: number; rows: number; title?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attached, setAttached] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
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

    let lastSeq = -1;
    let hydrated = false;
    let pending: { seq: number; data: string }[] = [];
    const handler: TermHandler = {
      onSnapshot(s: TermSnapshot) {
        term.reset();
        if (s.cols !== term.cols || s.rows !== term.rows) term.resize(s.cols, s.rows);
        term.write(s.data);
        lastSeq = s.seq;
        hydrated = true;
        for (const f of pending) if (f.seq > lastSeq) { lastSeq = f.seq; term.write(f.data); }
        pending = [];
        setError(null);
        setAttached(true);
        expose();
      },
      onData(seq, data) {
        if (!hydrated) { pending.push({ seq, data }); return; }
        if (seq <= lastSeq) return;
        lastSeq = seq;
        term.write(data);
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
    const term = termRef.current;
    const dims = fitRef.current?.proposeDimensions();
    if (!term || !dims || !dims.cols || !dims.rows) return;
    const c = clamp(dims.cols, 20, 500);
    const r = clamp(dims.rows, 5, 200);
    term.resize(c, r);
    wsManager.send({ t: 'resize', sessionId, cols: c, rows: r });
  };

  return (
    <div className="term-pane">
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
