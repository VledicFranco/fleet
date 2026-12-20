// The hub's end of the linked device: starts its process (src/adapter/link.ts), keeps its keys and tells the rest of the
// plugin what it says. Nothing thrown here may reach the hub: whatever goes wrong ends this device, and only it.
import type { PluginContext } from '@fleet/plugin-kit';
import { FromDevice, type Order, type ToDevice } from '../wire.ts';
import type { KeyRing } from './keep.ts';

type Told = Exclude<FromDevice, { say: 'get' | 'keep' | 'closed' }>;

export interface LinkHandlers {
  said(m: Told): void;
  /** Its process is gone, or could not be served. */
  over(): void;
}

/** Returns how to close it: it hands over what it still has, stays linked, and is gone when this resolves. The hub ends what takes too long. */
export function openLink(ctx: PluginContext<unknown, unknown>, keys: KeyRing, order: Order, on: LinkHandlers): () => Promise<void> {
  const tell = (m: ToDevice) => child.send(m);
  let over = false;
  let closed: (() => void) | null = null;
  const end = () => { if (over) return; over = true; if (closed) closed(); else on.over(); };
  const heard = (raw: unknown): void => {
    const r = FromDevice.safeParse(raw);
    // Its numbers and lists are its own; only the words in them are other people's, and those cost themselves alone.
    if (!r.success) { ctx.log('a message from the device that is not one'); return; }
    const m = r.data;
    if (m.say === 'get') { tell({ tell: 'got', n: m.n, values: keys.get(m.type, m.ids) }); return; }
    if (m.say === 'closed') { end(); return; }
    if (m.say !== 'keep') { on.said(m); return; }
    // «kept» only once it is on disk: the device then tells WhatsApp it has the message those keys open.
    try { keys.keep(m.keys, m.creds); } catch { ctx.log('its keys could not be kept'); tell({ tell: 'failed', n: m.n }); return; }
    tell({ tell: 'kept', n: m.n });
  };
  const child = ctx.child(new URL('../adapter/link.ts', import.meta.url), {
    message: (raw) => { if (over) return; try { heard(raw); } catch { end(); } },
    exit: end,
  });
  tell({ tell: 'open', creds: keys.identity(), ...order });
  return async () => {
    if (!over) await new Promise<void>((done) => { closed = done; tell({ tell: 'close' }); });
    child.kill();
  };
}
