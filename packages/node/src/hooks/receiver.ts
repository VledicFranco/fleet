// The loopback receiver for Claude Code's hooks and statusline: http://127.0.0.1:<port>/hook/<session> and
// /statusline/<session>, each guarded by that session's secret (Bearer). Anything else is a 404. It hands the JSON to the
// session, then answers: a permission's dialog is drawn only after that answer. A permission (or a hook that does not say
// what it is) cut off on its way, malformed, or that the session failed on is reported lost; other malformed bodies are dropped.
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

export function startHookReceiver(lookup: (sessionId: string) => HookTarget | undefined): Promise<HookReceiver> {
  const server = http.createServer((req, res) => {
    req.on('error', () => { /* the relay gave up (its own timeout): nothing to answer */ });
    const m = req.url?.match(/^\/(hook|statusline)\/([\w-]+)/);
    const s = m ? lookup(m[2]) : undefined;
    const auth = req.headers.authorization ?? '';
    if (!m || !s || auth !== `Bearer ${s.secret}`) { res.writeHead(404).end(); return; }
    let body = '';
    req.on('data', (c) => (body += c));
    // A permission asked for, or a hook that did not even say what it is, that Fleet did not take in can be one whose dialog it will not know.
    const asks = () => m[1] === 'hook' && /^(?:PermissionRequest)?$/.test(/"hook_event_name"\s*:\s*"([^"]*)"/.exec(body)?.[1] ?? '');
    req.on('close', () => { if (!req.complete && asks()) s.hookLost(); });
    // The session hears of it before the reply leaves: Claude Code draws a permission's dialog only after that reply.
    req.on('end', () => {
      try {
        const j: unknown = JSON.parse(body || '{}');
        if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('not an object');
        if (m[1] === 'hook') s.handleHook(j as Record<string, unknown>); else s.handleStatusline(j as Record<string, unknown>);
      } catch { if (asks()) s.hookLost(); }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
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
