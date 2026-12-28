// The loopback receiver for Claude Code's hooks and statusline: http://127.0.0.1:<port>/hook/<session>,
// /statusline/<session> and /hold/<session>, each guarded by that session's secret (Bearer). Anything else is a 404. It hands the JSON to the
// session, then answers. A permission's dialog does not wait for the PermissionRequest hook's answer
// (https://github.com/anthropics/claude-code/issues/12176). A permission (or a hook that does not say
// what it is) cut off on its way, malformed, or that the session failed on is reported lost; other malformed bodies are dropped.
// A MessageDisplay is answered before the session hears of it (ADR-043). Only a SessionStart's answer waits for more: what the conversation that starts is told (`told`, A-17); any other is `{}`.
// /hold is asked before each browser tool of a session (a PreToolUse hook of its own, ADR-040) and tells the session nothing:
// its answer waits while the owner holds that browser (`held`), and is `{}` or the refusal that says why.
import http from 'node:http';

export interface HookTarget {
  readonly secret: string;
  handleHook(p: Record<string, unknown>): void;
  /** A permission's hook was lost: cut off on its way (Claude Code or the relay gave up on it), malformed, or failed in the session. Claude Code can
   *  draw a dialog that no hook told of. */
  hookLost(): void;
  handleStatusline(j: Record<string, unknown>): void;
}

export interface HookReceiver { readonly port: number; close(): void }

/** What a SessionStart hook is answered with (null: nothing), asked once its session has taken it. Claude Code waits for it. */
export type StartReply = (sessionId: string, hook: Record<string, unknown>) => Promise<object | null>;
/** What a browser tool's hook is answered with, once the session's browser is free (null: go on) or was held too long (the refusal). */
export type HoldReply = (sessionId: string) => Promise<object | null>;

export function startHookReceiver(lookup: (sessionId: string) => HookTarget | undefined, told: StartReply = async () => null, held: HoldReply = async () => null): Promise<HookReceiver> {
  const server = http.createServer((req, res) => {
    req.on('error', () => { /* the relay gave up (its own timeout): nothing to answer */ });
    const m = req.url?.match(/^\/(hook|statusline|hold)\/([\w-]+)/);
    const s = m ? lookup(m[2]) : undefined;
    const auth = req.headers.authorization ?? '';
    if (!m || !s || auth !== `Bearer ${s.secret}`) { res.writeHead(404).end(); return; }
    let body = '';
    req.on('data', (c) => (body += c));
    // A permission asked for, or a hook that did not even say what it is, that Fleet did not take in can be one whose dialog it will not know.
    const asks = () => m[1] === 'hook' && /^(?:PermissionRequest)?$/.test(/"hook_event_name"\s*:\s*"([^"]*)"/.exec(body)?.[1] ?? '');
    req.on('close', () => { if (!req.complete && asks()) s.hookLost(); });
    // The session hears of it before the reply leaves, and does nothing slow: a permission's dialog does not wait for the reply (above).
    req.on('end', () => {
      const answer = (o: object | null) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o ?? {})); };
      if (m[1] === 'hold') { held(m[2]).then(answer, () => answer(null)); return; }
      let j: Record<string, unknown>;
      try {
        const p: unknown = JSON.parse(body || '{}');
        if (typeof p !== 'object' || p === null || Array.isArray(p)) throw new Error('not an object');
        j = p as Record<string, unknown>;
      } catch { if (asks()) s.hookLost(); answer(null); return; }
      // Claude Code draws a paragraph only once it is answered, and never otherwise than as it was written: nothing the session does with it is waited for.
      const drawn = m[1] === 'hook' && j.hook_event_name === 'MessageDisplay';
      if (drawn) answer(null);
      try { if (m[1] === 'hook') s.handleHook(j); else s.handleStatusline(j); } catch { if (asks()) s.hookLost(); }
      if (drawn) return;
      if (m[1] === 'hook' && j.hook_event_name === 'SessionStart') told(m[2], j).then(answer, () => answer(null));
      else answer(null);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({ port, close: () => { server.close(); server.closeAllConnections(); } });
    });
  });
}
