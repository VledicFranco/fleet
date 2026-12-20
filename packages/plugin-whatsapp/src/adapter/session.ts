// The life of one linked device: a code until a phone takes it, then what is new, through every lost connection, until it
// is told to stop or can go on no longer. It sees the library only as the narrow `Device` below, in which there is no way
// to write, to mark as read or to appear on line.
import type { FromDevice, Me, ToDevice } from '../wire.ts';
import { Ear, type Heard } from './ear.ts';
import { Keys, type Codec } from './keys.ts';
import { Outbox, type Clock } from './outbox.ts';
import { number } from './read.ts';
import { afterEnd } from './rejoin.ts';

/** All that can be done with a device: it reads, names a group, takes itself off the phone, and ends. */
export interface Device {
  /** Whose it is, once a phone has accepted it. */
  me(): Me | null;
  connect(): void;
  /** Closes the connection and opens it again, with the same keys. */
  renew(): void;
  /** Asks for a code to type on the phone with this number. Refused: an error with WhatsApp's `status`. */
  code(phone: string): Promise<string>;
  subject(group: string): Promise<string | null>;
  open(message: object | null | undefined): object | null | undefined;
  /** Takes this device off the phone's list. */
  unlink(): Promise<void>;
  /** Closes it, still linked. */
  end(): void;
}

export interface DeviceEvents extends Heard {
  qr(text: string): void;
  /** On line, having told WhatsApp this name of the owner's, if it knew one. */
  opened(name: string | undefined): void;
  /** What waited at WhatsApp's while this device was away is in; `history`: so is the phone's, after linking. */
  caughtUp(history: boolean): void;
  /** The connection ended, and WhatsApp's number for it when it gave one: in how many milliseconds to try again, or false to stop. */
  ended(status: number | undefined): number | false;
  /** Its identity changed. */
  creds(c: { name: string | undefined; text(): string }): void;
}

export interface SessionOptions {
  say(m: FromDevice): void;
  device(o: { creds: string | null; url?: string; keys: Keys; on: DeviceEvents }): Device;
  clock: Clock;
  codec: Codec;
  chance?: () => number;
}

/** How long WhatsApp takes a code: the first to scan, each later one, and one to type (as long as the connection shows any). */
const FIRST_QR_MS = 60_000, QR_MS = 20_000, CODE_MS = 160_000;
/** A connection that held this long was a good one. */
const GOOD_MS = 60_000;
/** Said to be up to date at the latest so long after it opened, or after the phone last sent some of the past. */
const CAUGHT_UP_MS = 60_000, HISTORY_MS = 4 * 60_000;
/** WhatsApp says «that was all» while the last of it is still being opened, message by message: all is in when no more comes for this long. */
const SETTLE_MS = 2000;
/** Written this long ago, a message that comes now was waiting for this device. */
const OLD_MS = 60_000;
const RENEW_MS = 30_000;
const UNLINK_MS = 20_000;
/** The numbers of a connection that broke, among those of a refusal. */
const BROKE = new Set([408, 428]);
type Timer = 'all-in' | 'settled' | 'renew' | 'fresh' | 'unlink';

export class Session {
  private order: Extract<ToDevice, { tell: 'open' }> | null = null;
  private device: Device | null = null;
  /** Counts the devices opened, each with keys of its own. */
  private round = 0;
  /** Whose it was said to be. */
  private owner = '';
  /** What the phone sends of the past, once, after linking, is still to come. */
  private isNew = false;
  private shown = false;
  private fails = 0;
  /** Codes nobody took. */
  private unused = 0;
  private openedAt: number | null = null;
  private name: string | undefined;
  /** This connection began before the owner's name was known. */
  private nameless = false;
  private credsText: string | null = null;
  private over = false;
  private readonly timers = new Map<Timer, () => void>();
  private readonly keys: Keys;
  private readonly out: Outbox;
  private readonly ear: Ear;

  private readonly o: SessionOptions;
  constructor(o: SessionOptions) {
    this.o = o;
    this.keys = new Keys((m) => o.say(m), o.codec);
    this.out = new Outbox(o.clock, (news) => o.say({ say: 'news', news }));
    const subject = async (g: string) => (await this.device?.subject(g)) ?? null;
    this.ear = new Ear(this.out, { clock: o.clock, me: () => this.device?.me() ?? null, open: (m) => this.device?.open(m), subject });
  }

  told(m: ToDevice): void {
    // WhatsApp sends nothing twice: what was heard and not handed over yet would be lost.
    if (m.tell === 'close') { if (!this.over) this.out.flush(); this.close(); this.o.say({ say: 'closed' }); return; }
    if (m.tell !== 'open') { this.keys.heard(m); return; }
    if (this.order) return;
    this.order = m;
    if (m.order === 'unlink') {
      if (m.creds === null) { this.stop('unlinked'); return; }
      this.later('unlink', UNLINK_MS, () => this.stop('unreachable'));
    } else this.isNew = !m.whole;
    this.start(m.creds);
  }

  /** The hub went away, or ends it: closed, and still linked. */
  close(): void { this.over = true; this.still(); this.device?.end(); }

  private start(creds: string | null): void {
    this.shown = false;
    this.credsText = creds;
    const on: DeviceEvents = this.events();
    this.device = this.o.device({ creds, url: this.order?.url, keys: this.keys, on });
    this.identify();
    this.device.connect();
  }

  /** Says whose it is, when that is new. Its keys are kept by then. */
  private identify(): void {
    const me = this.device?.me();
    if (!me || this.order?.order !== 'read' || JSON.stringify(me) === this.owner) return;
    this.owner = JSON.stringify(me);
    this.o.say({ say: 'linked', me });
  }

  /** Only the device in use is listened to: what one that was given up still says is nobody's. */
  private events(): DeviceEvents {
    const { ear } = this;
    const round = ++this.round;
    const current = () => !this.over && round === this.round;
    const reading = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => { if (current() && this.order?.order === 'read') f(...a); };
    return {
      history: reading((h) => { ear.history(h); if (this.timers.has('all-in')) this.wait(); }), updates: reading((u) => ear.updates(u)),
      deleted: reading((d) => ear.deleted(d)), reactions: reading((r) => ear.reactions(r)), chats: reading((c) => ear.chats(c)),
      gone: reading((c) => ear.gone(c)), people: reading((p) => ear.people(p)), same: reading((a, b) => ear.same(a, b)), groups: reading((g) => ear.groups(g)),
      messages: reading((m) => {
        ear.messages(m);
        if (this.timers.has('settled')) this.settle();
        // What was said while this was away is still coming in: that takes as long as it takes.
        if (this.timers.has('all-in') && m.some((x) => number(x.messageTimestamp) * 1000 < this.o.clock.now() - OLD_MS)) this.wait();
      }),
      caughtUp: reading((history) => { if (history) this.allIn(); else if (!this.isNew) this.settle(); }),
      qr: (text) => { if (current()) this.code(text); },
      opened: (name) => { if (current()) this.opened(name); },
      creds: (c) => { if (current()) this.creds(c); },
      ended: (status) => (current() ? this.ended(status) : false),
    };
  }

  private code(text: string): void {
    const { order } = this;
    if (order?.order !== 'read') return;
    const first = !this.shown;
    this.shown = true;
    const now = this.o.clock.now();
    if (order.how === 'qr') { this.o.say({ say: 'qr', text, until: now + (first ? FIRST_QR_MS : QR_MS) }); return; }
    // One code to type for as long as this connection lasts: a new one would undo what the owner is typing.
    const { device } = this;
    if (!first || !device) return;
    device.code(order.phone ?? '').then(
      (code) => { if (!this.over && this.device === device) this.o.say({ say: 'code', code, until: now + CODE_MS }); },
      // WhatsApp's own no. A connection that broke meanwhile says so by itself.
      ({ status = 0 }: { status?: number }) => { if (this.device === device && status >= 400 && status < 500 && !BROKE.has(status)) this.stop('refused'); },
    );
  }

  private opened(name: string | undefined): void {
    this.openedAt = this.o.clock.now();
    this.name = name;
    this.unused = 0;
    if (this.order?.order === 'unlink') { this.device?.unlink().then(() => this.stop('unlinked'), () => this.stop('unreachable')); return; }
    this.wait();
  }

  private wait(): void { this.later('all-in', this.isNew ? HISTORY_MS : CAUGHT_UP_MS, () => this.allIn()); }
  private settle(): void { this.later('settled', SETTLE_MS, () => this.allIn()); }
  private allIn(): void { this.cancel('all-in'); this.cancel('settled'); this.isNew = false; this.out.allIn(); this.renew(); }

  /**
   * On line for the first time, the library did not know the owner's name, so WhatsApp was never told that nobody looks at
   * this device: it would keep the phone from ringing. With a name, opening the connection again says so. Not while the
   * phone still sends the past: that would cut it short.
   */
  private renew(): void { if (this.nameless && !this.isNew) this.later('renew', RENEW_MS, () => { this.nameless = false; this.device?.renew(); }); }

  private creds(c: Parameters<DeviceEvents['creds']>[0]): void {
    // Before a phone accepts it, it is nobody: kept, it would be taken for a device that is linked.
    if (!this.device?.me()) return;
    if (c.name && c.name !== this.name && this.openedAt !== null) { this.nameless = true; this.renew(); }
    this.name = c.name ?? this.name;
    const text = c.text();
    if (text === this.credsText) return;
    this.credsText = text;
    this.keys.creds(text).then(() => this.identify(), () => this.stop('unkept'));
  }

  private ended(status: number | undefined): number | false {
    for (const t of ['all-in', 'settled', 'renew'] as const) this.cancel(t);
    this.nameless = false;
    const { clock } = this.o, linked = Boolean(this.device?.me());
    if (this.openedAt !== null && clock.now() - this.openedAt >= GOOD_MS) this.fails = 0;
    this.openedAt = null;
    this.fails++;
    if (this.shown) this.unused++;
    const next = afterEnd({ status, linked, shown: this.shown, fails: this.fails, rounds: this.unused }, (this.o.chance ?? Math.random)());
    // On the way out, gone already is as good.
    if ('stop' in next) { this.stop(this.order?.order === 'unlink' && next.stop === 'logged-out' ? 'unlinked' : next.stop); return false; }
    if ('fresh' in next) {
      const old = this.device;
      this.later('fresh', next.fresh, () => { old?.end(); this.start(null); });
      return false;
    }
    if (next.again > 0) this.o.say({ say: 'lost' });
    return next.again;
  }

  private stop(why: Extract<FromDevice, { say: 'ended' }>['why']): void {
    if (this.over) return;
    this.out.flush();
    this.close();
    this.o.say({ say: 'ended', why });
  }

  private still(): void { for (const off of this.timers.values()) off(); this.timers.clear(); this.out.close(); }
  private cancel(name: Timer): void { this.timers.get(name)?.(); this.timers.delete(name); }
  private later(name: Timer, ms: number, fn: () => void): void {
    this.cancel(name);
    this.timers.set(name, this.o.clock.later(ms, () => { this.timers.delete(name); if (!this.over) fn(); }));
  }
}
