// The loopback receiver for Claude Code's hooks and statusline: http://127.0.0.1:<port>/hook/<session> and
// /statusline/<session>, each guarded by that session's secret (Bearer). Anything else is a 404. It answers at once and
// hands the JSON to the session; malformed bodies are dropped. Only a SessionStart waits for its answer: what the
// conversation that starts is told (`told`, A-17).
import http from 'node:http';

export interface HookTarget {
  readonly secret: string;
  handleHook(p: Record<string, unknown>): void;
  handleStatusline(j: Record<string, unknown>): void;
}

export interface HookReceiver { readonly port: number; close(): void }

/** What a SessionStart hook is answered with (null: nothing), asked once its session has taken it. Claude Code waits for it. */
export type StartReply = (sessionId: string, hook: Record<string, unknown>) => Promise<object | null>;

export function startHookReceiver(lookup: (sessionId: string) => HookTarget | undefined, told: StartReply = async () => null): Promise<HookReceiver> {
  const server = http.createServer((req, res) => {
    req.on('error', () => { /* the relay gave up (its own timeout): nothing to answer */ });
    const m = req.url?.match(/^\/(hook|statusline)\/([\w-]+)/);
    const s = m ? lookup(m[2]) : undefined;
    const auth = req.headers.authorization ?? '';
    if (!m || !s || auth !== `Bearer ${s.secret}`) { res.writeHead(404).end(); return; }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const answer = (o: object | null) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o ?? {})); };
      let j;
      try { j = JSON.parse(body || '{}'); } catch { answer(null); return; }
      const starts = m[1] === 'hook' && j?.hook_event_name === 'SessionStart';
      if (!starts) answer(null);
      try { if (m[1] === 'hook') s.handleHook(j); else s.handleStatusline(j); } catch { /* ignore malformed */ }
      if (starts) told(m[2], j).then(answer, () => answer(null));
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
