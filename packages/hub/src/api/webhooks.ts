// The one route a sender with no Fleet credential can use (ADR-020 §7, docs/spec.md «Outside events»): its signature is
// the credential, and all it gets is that its event is kept. Every request it does not accept gets the same answer, so the
// route says nothing about which senders exist.
import type http from 'node:http';
import { EVENT_LIMITS } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { WebhookSource } from '../webhook/index.ts';
import { readRaw } from './http.ts';
import type { Router } from './router.ts';

/** When a sender turned away may come back: the queue empties as Lysica decides, not by itself. */
const RETRY_AFTER_SEC = 600;

const NOT_NOW = 'this hub takes no events now';

const header = (req: http.IncomingMessage, name: string): string => { const v = req.headers[name]; return typeof v === 'string' ? v : ''; };

export function webhookRoutes(r: Router, hub: Hub, webhooks: WebhookSource | null): void {
  r.route('POST', '/api/webhooks/:origin', async (c) => {
    const body = await readRaw(c.req, EVENT_LIMITS.payload);
    if (hub.handingOver || !webhooks) throw new HttpError(503, NOT_NOW);
    const got = webhooks.receive(c.params[0], { id: header(c.req, 'webhook-id'), timestamp: header(c.req, 'webhook-timestamp'), signature: header(c.req, 'webhook-signature') }, body);
    switch (got) {
      case 'kept': case 'seen': return { ok: true };
      case 'standby': throw new HttpError(503, NOT_NOW);
      case 'unreadable': throw new HttpError(400, 'the body is not a JSON object');
      case 'full': c.res.setHeader('retry-after', String(RETRY_AFTER_SEC)); throw new HttpError(429, 'too many events wait: try again later');
      default: throw new HttpError(401, 'not accepted');
    }
  }, false, 'signature');
}
