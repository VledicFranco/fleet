// WhatsApp's stand-in: the linked device's process (packages/plugin-whatsapp/src/adapter/link.ts) as its plugin sees it,
// with a made-up household behind it. Not linked, it shows codes and then takes one itself, so a test fleet shows both
// states; given keys it has kept, it is linked at once. The messages' shapes are packages/plugin-whatsapp/src/wire.ts's.
import { createHash } from 'node:crypto';
import type { ChildProvider, Mode, World } from './provider.ts';

/** What the plugin tells it: only what it reads of it. */
interface Told { tell?: string; n?: number; creds?: string | null; order?: string; how?: string; phone?: string }
interface Line { chat: string; text: string; ago: number; by?: string; mine?: boolean; names?: string[]; toMe?: boolean; reacted?: boolean }
interface Home {
  me: { id: string; lid: string };
  people: Array<{ id: string; saved?: string; own?: string }>;
  chats: Array<{ id: string; name?: string; mutedUntil?: number }>;
  same: Array<{ lid: string; phone: string }>;
  /** What was said before it was linked, and what comes after, round and round. */
  said: Line[]; next: Line[];
}

const QR_MS = 20_000, CODE_MS = 160_000;
const LINKS_AFTER_MS = 4000;
const NEWS_MS = 45_000;
const LOOK_MS = 1000;
const FOREVER = 8.64e15;

/** An id as WhatsApp writes it: put together here, since whole it reads as somebody's address. */
const jid = (user: string, server: 's.whatsapp.net' | 'g.us' | 'lid'): string => [user, server].join('@');
const number = (n: number): string => `1555010${String(n).padStart(4, '0')}`;
const phone = (n: number): string => jid(number(n), 's.whatsapp.net');
const hidden = (n: number): string => jid(`8${String(n).padStart(14, '0')}`, 'lid');
const groupId = (n: number): string => jid(`12036300000000${String(n).padStart(4, '0')}`, 'g.us');
const invented = (what: string): string => createHash('sha256').update(`stand-in ${what}`).digest('base64');
const idOf = (what: string): string => `3EB0${createHash('sha256').update(`stand-in ${what}`).digest('hex').slice(0, 18).toUpperCase()}`;

const HOUR = 60, DAY = 24 * HOUR;

function household(): Home {
  const me = { id: phone(100), lid: hidden(100) };
  const marta = hidden(1), dad = hidden(2), ines = hidden(3), nadia = hidden(5), joel = hidden(6), rosa = hidden(7);
  // Not in the owner's address book: WhatsApp gives only the number and the name he chose.
  const tom = phone(4);
  const football = groupId(1), parents = groupId(2), flats = groupId(3);
  return {
    me,
    people: [
      { id: marta, saved: 'Marta', own: 'Marta' }, { id: dad, saved: 'Dad', own: 'Henk' }, { id: ines, saved: 'Ines', own: 'ines' }, { id: tom, own: 'Tom' },
      { id: nadia, saved: 'Nadia', own: 'Nadia' }, { id: joel, saved: 'Joel', own: 'Joel' }, { id: rosa, own: 'Rosa' },
    ],
    chats: [
      { id: football, name: 'Saturday football' }, { id: parents, name: 'Parents of class 3' }, { id: flats, name: 'The four flats', mutedUntil: FOREVER },
      { id: ines, mutedUntil: FOREVER },
    ],
    same: [[marta, 1], [dad, 2], [ines, 3], [nadia, 5], [joel, 6], [rosa, 7]].map(([lid, n]) => ({ lid: lid as string, phone: phone(n as number) })),
    said: [
      { chat: marta, text: 'The dentist moved us to Thursday, is that fine with you?', ago: 2 * DAY },
      { chat: marta, text: 'Yes, I put it in the calendar', ago: 2 * DAY - 10, mine: true },
      { chat: marta, text: 'We are out of milk again', ago: 35 },
      { chat: marta, text: 'Can you pick up the kids at five? My meeting runs late', ago: 33 },
      { chat: tom, text: 'Good morning, this is Tom about the boiler', ago: 3 * HOUR },
      { chat: tom, text: 'I can come on Thursday between nine and twelve. Does that work? I have to order the part today', ago: 2 * HOUR + 50 },
      { chat: dad, text: 'A voice message', ago: 26 * HOUR },
      { chat: nadia, text: 'Dinner on Friday? Joel can bring the dessert', ago: DAY + 5 * HOUR },
      { chat: nadia, text: 'With pleasure, we will be there at eight', ago: DAY + 4 * HOUR, mine: true },
      { chat: nadia, text: 'Lovely, see you then', ago: DAY + 4 * HOUR - 6, reacted: true },
      { chat: joel, text: 'Got the tickets, I will send you yours', ago: 3 * DAY, mine: true },
      { chat: ines, text: 'A video', ago: 5 * HOUR },
      { chat: football, text: `@${me.lid.split('@')[0]} are you in on Saturday? We have no goalkeeper`, ago: 5 * HOUR, by: joel, toMe: true, names: [me.lid] },
      { chat: parents, text: 'I can bring the cups and the juice', ago: DAY + 2 * HOUR, mine: true },
      { chat: parents, text: 'Great, then only the cake is missing. Could you ask at the bakery?', ago: DAY + HOUR, by: rosa, toMe: true },
      { chat: parents, text: 'Done, it is ordered', ago: 20 * HOUR, mine: true },
    ],
    next: [
      { chat: nadia, text: 'Do you eat fish, the two of you?', ago: 0 },
      { chat: marta, text: 'On my way, and I will get the milk', ago: 0, mine: true },
      { chat: rosa, text: 'Hello, I am Rosa from class 3. Is Wednesday after school good for the kids to play?', ago: 0 },
      { chat: football, text: `@${me.lid.split('@')[0]} we start at ten now, not at eleven`, ago: 0, by: joel, toMe: true, names: [me.lid] },
      { chat: dad, text: 'Call me when you have a minute, nothing bad', ago: 0 },
      { chat: football, text: 'I will be there', ago: 0, mine: true },
      { chat: ines, text: 'A photo', ago: 0 },
    ],
  };
}

/** A second number: a small shop's, with two customers. */
function shop(): Home {
  const me = { id: phone(200), lid: hidden(200) }, mei = phone(21), otto = phone(22);
  return {
    me, people: [{ id: mei, own: 'Mei' }, { id: otto, saved: 'Otto', own: 'Otto' }], chats: [], same: [],
    said: [
      { chat: mei, text: 'Hi! Is the blue lamp still for sale?', ago: 50 },
      { chat: otto, text: 'Your parcel is ready', ago: 6 * HOUR, mine: true },
      { chat: otto, text: 'Thank you, I will pass by tomorrow', ago: 5 * HOUR, reacted: true },
    ],
    next: [{ chat: mei, text: 'I could collect it on Saturday', ago: 0 }, { chat: mei, text: 'Yes, it is. Saturday is fine', ago: 0, mine: true }],
  };
}

const homes = { first: household, other: shop };
type Which = keyof typeof homes;
/** The second number is linked by typing a code with a phone number that ends in 2. */
const whichOf = (t: Told): Which => (t.creds ? (t.creds.includes('"other"') ? 'other' : 'first') : t.phone?.endsWith('2') ? 'other' : 'first');

class Device {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private order: Told | null = null;
  private home: Home | null = null;
  private linked = false;
  private away = false;
  private over = false;
  private codes = 0;
  private news = 0;

  constructor(private readonly w: World, private readonly tell: (m: unknown) => void, private readonly mode: () => Mode) {}

  said(m: unknown): void {
    const t = m as Told;
    if (t.tell === 'close') { this.tell({ say: 'closed' }); this.close(); return; }
    if (this.over) return;
    if (t.tell === 'kept' && !this.linked) { this.linkedNow(); this.history(); return; }
    if (t.tell !== 'open' || this.order) return;
    this.order = t;
    if (t.order === 'unlink') { this.end('unlinked'); return; }
    this.home = homes[whichOf(t)]();
    this.every(LOOK_MS, () => this.look());
    const mode = this.mode();
    // Whose it is, it knows from its keys, before WhatsApp answers.
    if (t.creds) { this.linkedNow(); this.look(); if (mode === 'ok') this.batch({ whole: true }); return; }
    if (mode === 'slow' || mode === 'down') { this.end('unreachable'); return; }
    this.code();
    this.after(LINKS_AFTER_MS, () => this.link());
  }

  close(): void { this.over = true; for (const t of this.timers) clearTimeout(t); this.timers.clear(); }

  private after(ms: number, fn: () => void): void {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.over) fn(); }, ms);
    this.timers.add(t);
  }
  private every(ms: number, fn: () => void): void { this.after(ms, () => { fn(); if (!this.over) this.every(ms, fn); }); }

  /** A code to scan, and a new one when it runs out; or one to type, which stays. */
  private code(): void {
    if (this.linked) return;
    const now = this.w.now().getTime();
    this.codes++;
    if (this.order?.how === 'code') { this.tell({ say: 'code', code: 'K7RWM2XD', until: now + CODE_MS }); return; }
    const parts = [['2', invented(`ref ${this.codes}`)].join('@'), invented('noise'), invented('identity'), invented('secret'), '1'];
    this.tell({ say: 'qr', text: `https://wa.me/settings/linked_devices#${parts.join(',')}`, until: now + QR_MS });
    this.after(QR_MS, () => this.code());
  }

  /** As if the owner had scanned it: first the keys to keep, then, once they are, it is linked. */
  private link(): void {
    // While its logins are broken no phone takes a code.
    if (this.mode() !== 'ok') { this.after(LOOK_MS, () => this.link()); return; }
    const value = JSON.stringify('invented'), keys = [{ type: 'session', id: `${number(1)}.0`, value }, { type: 'pre-key', id: '1', value }];
    this.tell({ say: 'keep', n: 1, creds: JSON.stringify({ standIn: whichOf(this.order!) }), keys });
  }

  private linkedNow(): void {
    this.linked = true;
    this.tell({ say: 'linked', me: this.home!.me });
    if (this.w.news) this.every(NEWS_MS, () => this.more());
  }

  /** What the phone sends once, after linking. */
  private history(): void {
    const { people, chats, same, said } = this.home!;
    this.after(1000, () => {
      this.batch({ people, chats, same });
      this.after(1000, () => this.batch({ messages: said.map((l) => this.line(l, l.text)), whole: true }));
    });
  }

  /** Something new, round and round: some of it waits for the owner, some of it is the owner's answer. */
  private more(): void {
    if (this.away) return;
    const { next } = this.home!;
    const l = next[this.news++ % next.length];
    this.batch({ messages: [this.line(l, `${l.text} ${this.w.now().getTime()}`)] });
  }

  private line({ ago, ...l }: Line, what: string): unknown {
    return { ...l, mine: l.mine ?? false, id: idOf(`${l.chat} ${what}`), at: this.w.ago(ago).getTime() };
  }
  private batch(news: object): void {
    this.tell({ say: 'news', news: { cleared: [], chats: [], people: [], same: [], messages: [], reactions: [], changes: [], ...news } });
  }

  /** Broken on purpose, or mended, while it runs. */
  private look(): void {
    const mode = this.mode();
    if (!this.linked) return;
    if (mode === 'auth') { this.end('logged-out'); return; }
    if (this.away === (mode !== 'ok')) return;
    this.away = !this.away;
    if (this.away) this.tell({ say: 'lost' }); else this.batch({ whole: true });
  }

  private end(why: string): void { this.tell({ say: 'ended', why }); this.close(); }
}

export const whatsapp = (w: World): ChildProvider => ({
  name: 'whatsapp', entry: 'plugin-whatsapp/src/adapter/link.ts',
  seeds: [{ plugin: 'whatsapp', title: 'WhatsApp', values: { accept: true, how: 'qr' } }],
  open: (say, mode) => { const d = new Device(w, say, mode); return { said: (m) => d.said(m), close: () => d.close() }; },
});
