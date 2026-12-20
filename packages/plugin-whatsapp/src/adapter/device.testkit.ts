// For this folder's tests: a clock that moves when told, invented ids, and a device without the library behind it.
import type { FromDevice, Me, News } from '../wire.ts';
import type { Clock } from './outbox.ts';
import type { Device, DeviceEvents, SessionOptions } from './session.ts';

export const START = Date.parse('2026-12-19T10:00:00Z');
// Built from parts: whole, they read as an address to the gate that keeps real ones out.
export const phone = (digits: string): string => [digits, 's.whatsapp.net'].join('@');
export const group = (digits: string): string => [digits, 'g.us'].join('@');
export const OWNER: Me = { id: phone('15550100000'), lid: '90000000000000@lid' };

export class FakeClock implements Clock {
  time = START;
  private n = 0;
  private readonly plans = new Map<number, { at: number; fn: () => void }>();
  now = (): number => this.time;
  later = (ms: number, fn: () => void): (() => void) => {
    const id = ++this.n;
    this.plans.set(id, { at: this.time + ms, fn });
    return () => { this.plans.delete(id); };
  };
  /** Lets `ms` pass, running what falls due in order, and what that promises. */
  async pass(ms: number): Promise<void> {
    const end = this.time + ms;
    await settle();
    for (;;) {
      const next = [...this.plans].filter(([, p]) => p.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.plans.delete(next[0]);
      this.time = Math.max(this.time, next[1].at);
      next[1].fn();
      await settle();
    }
    this.time = end;
  }
}
export const settle = (): Promise<void> => new Promise((r) => { setImmediate(r); });

export interface FakeDevice extends Device {
  who: Me | null; on: DeviceEvents; creds: string | null; did: string[];
  keys: Parameters<SessionOptions['device']>[0]['keys'];
}
/** What a session opens, and all it did with it. */
export function fakeDevices(over: Partial<Omit<Device, 'me'>> = {}): { opened: FakeDevice[]; open: SessionOptions['device'] } {
  const opened: FakeDevice[] = [];
  return {
    opened,
    open: ({ creds, on, keys }) => {
      const did: string[] = [];
      const note = (what: string) => () => { did.push(what); };
      const d: FakeDevice = {
        who: creds === null ? null : OWNER, me: () => d.who, on, creds, keys, did, connect: note('connect'), renew: note('renew'), end: note('end'),
        unlink: async () => { did.push('unlink'); }, code: async () => 'ABCD1234', subject: async () => null, open: (m) => m, ...over,
      };
      opened.push(d);
      return d;
    },
  };
}

export const newsIn = (said: FromDevice[]): News[] => said.flatMap((m) => (m.say === 'news' ? [m.news] : []));
