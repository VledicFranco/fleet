// The signed webhook (ADR-020 §7), the first source behind the event door. A sender is a vault entry, `webhook.<origin>`,
// holding the secret it signs with: adding the entry adds the sender. The secret is read for each request and never kept,
// logged or returned; those reads are not audited, or anyone who can reach the route could fill the log.
import crypto from 'node:crypto';
import { EventOrigin, NewOutsideEvent } from '@fleet/protocol';
import type { Vault } from '@fleet/vault';
import type { EventDoor, EventOriginInfo, EventSource, Offered } from '../events/index.ts';
import { keyOf, refusal, type SignedHeaders } from './signature.ts';

const ENTRY = 'webhook.';

/** `refused`: for any reason, which the sender is not told. `unreadable`: rightly signed, and not a JSON object. */
export type Received = Offered | 'refused' | 'unreadable';

export class WebhookSource implements EventSource {
  readonly name = 'webhook';
  private door: EventDoor | null = null;
  /** What each sender was last refused for, until one of its requests is accepted. */
  private readonly lastRefused = new Map<string, string>();

  constructor(private readonly vault: Pick<Vault, 'list' | 'get'> | null, private readonly now: () => number = Date.now) {}

  start(door: EventDoor): void { this.door = door; }
  stop(): void { this.door = null; }

  origins(): EventOriginInfo[] {
    return [...this.senders()].map(([id, s]) => {
      const problem = typeof s === 'string' ? s : this.lastRefused.get(id);
      return { id, ...(problem ? { problem } : {}) };
    });
  }

  /** One request to `origin`. Every refusal does the same work, whether or not there is such a sender. */
  receive(origin: string, headers: SignedHeaders, body: Buffer): Received {
    if (!this.door) return 'standby';
    const sender = this.senders().get(origin);
    const nobody = crypto.randomBytes(32);
    const why = refusal(Buffer.isBuffer(sender) ? sender : nobody, headers, body, this.now());
    if (!Buffer.isBuffer(sender)) return 'refused';
    if (why) {
      this.lastRefused.set(origin, `the last request was refused: ${why}`);
      return 'refused';
    }
    this.lastRefused.delete(origin);
    const event = eventOf(headers.id, body);
    return event ? this.door.offer(origin, event) : 'unreadable';
  }

  /** Every sender in the vault: its key, or why it has none. */
  private senders(): Map<string, Buffer | string> {
    const out = new Map<string, Buffer | string>();
    for (const e of this.vault?.list() ?? []) {
      const origin = e.name.slice(ENTRY.length);
      if (!e.name.startsWith(ENTRY) || !EventOrigin.safeParse(origin).success) continue;
      let key: Buffer | null = null;
      try { key = keyOf(this.vault!.get(e.name) ?? ''); } catch { /* tampered: said below */ }
      out.set(origin, e.tampered ? 'its secret was changed outside Fleet: replace it on the Vault page'
        : e.agents ? 'its secret is open to agents, who may have read it and could sign as the sender: replace it on the Vault page with a new secret, closed to agents'
          : key ?? 'its secret is not whsec_ and the base64 of 24 to 64 bytes');
    }
    return out;
  }
}

/** A signed body as an event, its fields as Standard Webhooks suggests them; null when it is not a JSON object. */
export function eventOf(id: string, body: Buffer): NewOutsideEvent | null {
  let v: unknown;
  try { v = JSON.parse(body.toString('utf8')); } catch { return null; }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const b = v as Record<string, unknown>;
  const words = (x: unknown) => (typeof x === 'string' && x.trim() ? x : undefined);
  const kind = NewOutsideEvent.shape.kind.safeParse(words(b.type)?.toLowerCase());
  const at = NewOutsideEvent.shape.at.safeParse(b.timestamp);
  return {
    key: id, kind: kind.success ? kind.data : 'event', summary: words(b.summary) ?? words(b.type) ?? 'An event that does not say what it is',
    ...(at.success && at.data !== undefined ? { at: at.data } : {}), payload: b,
  };
}
