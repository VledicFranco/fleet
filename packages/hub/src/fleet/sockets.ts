// Socket hygiene for every WebSocket the hub holds. Each gets an error listener (ws emits 'error' for protocol
// violations such as an oversized message; unhandled, that would crash the hub) and a ping/pong heartbeat, so a peer
// that vanished without closing (sleep, network change, a hung process) is noticed and its 'close' runs.
import type { WebSocket } from 'ws';

export function guardSocket(ws: WebSocket, label: string, heartbeatMs: number): void {
  ws.on('error', (e) => { console.error(`[fleet-hub] ${label} socket error: ${e.message}`); });
  let alive = true;
  const heard = () => { alive = true; };
  ws.on('pong', heard);
  ws.on('message', heard);
  const t = setInterval(() => {
    if (!alive) { console.error(`[fleet-hub] ${label} stopped answering; dropping it`); ws.terminate(); return; }
    alive = false;
    try { ws.ping(); } catch { /* closing */ }
  }, heartbeatMs);
  ws.on('close', () => clearInterval(t));
}
