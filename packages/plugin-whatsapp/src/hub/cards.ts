// The card of one WhatsApp account, pure: how to link the phone until it is linked, and then who waits, drawn by the kit as
// for every chat.
import { encode } from 'uqr';
import type { CardBlock, CardDraft } from '@fleet/protocol';
import { z, type Connection } from '@fleet/plugin-kit';
import { Chat, chatCard, EMPTY, KEEP_DAYS } from '@fleet/plugin-kit/chat';

const When = z.iso.datetime({ offset: true });
/** What the phone has to take, and until when it can. */
export const Pair = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('qr'), rows: z.array(z.string()), at: When, until: When }),
  z.object({ kind: z.literal('code'), code: z.string(), at: When, until: When }),
]);
export type Pair = z.infer<typeof Pair>;

export const Data = Chat.extend({
  /** `linking`: no phone has taken it. `reading`: linked just now, and the phone is still sending the last days. */
  phase: z.enum(['linking', 'reading', 'read']),
  pair: Pair.optional(),
});
export type Data = z.infer<typeof Data>;
export const UNLINKED: Data = { ...EMPTY, phase: 'linking' };

/** White around a code, in modules: a camera needs it, whatever the page behind it looks like. */
const QUIET = 4;
export const qrRows = (text: string): string[] => encode(text, { ecc: 'L', border: QUIET }).data.map((row) => row.map((dark) => (dark ? '1' : '0')).join(''));
/** As the phone shows its eight boxes. */
export const spaced = (code: string): string => (/^[A-Z0-9]{8}$/i.test(code) ? `${code.slice(0, 4)}-${code.slice(4)}`.toUpperCase() : code.slice(0, 40));

const WHERE = 'On the phone that has WhatsApp, open WhatsApp, then Settings (on Android, the three dots), Linked devices, Link a device.';

/** One card from the code to the chats, so whoever has it open to link the phone sees it go on. */
const frame = (c: Connection<unknown, Data>) => ({ id: 'waiting', instance: c.instance, title: c.title, icon: 'chat', size: 'm' as const });

function pairCard(c: Connection<unknown, Data>, pair: Pair | undefined, now: Date): CardDraft {
  const base = frame(c);
  if (!pair || Date.parse(pair.until) <= now.getTime()) {
    return { ...base, tone: 'working', headline: 'Asking WhatsApp for a code to link your phone', blocks: [] };
  }
  const block: CardBlock = pair.kind === 'qr'
    ? { type: 'qr', rows: pair.rows, caption: 'Scan it with the phone. A new one comes by itself.', until: pair.until }
    : { type: 'code', code: spaced(pair.code), caption: 'Type it on the phone. A new one comes when it runs out.', until: pair.until };
  const steps = pair.kind === 'qr' ? `${WHERE} Then point the camera at the code.` : `${WHERE} Then tap «Link with phone number instead» and type the code.`;
  return { ...base, tone: 'needs-you', headline: 'Link WhatsApp with your phone', blocks: [block, { type: 'text', text: steps }], at: pair.at };
}

/** What the card was drawn from, counted. */
const coverage = (d: Data): string =>
  `${d.messages.length} messages of the last ${KEEP_DAYS} days. In groups, and in chats you silenced or archived, only what names or answers you counts.`;

export function cardOf(c: Connection<unknown, Data>, now: Date): CardDraft {
  const { data } = c;
  if (!data) return { ...frame(c), tone: 'unknown', blocks: [] };
  if (data.phase === 'linking') return pairCard(c, data.pair, now);
  if (data.phase === 'reading') return { ...frame(c), tone: 'working', headline: 'Linked. Your phone is sending the last days', blocks: [] };
  return chatCard(c, { icon: 'chat', coverage: coverage(data) });
}
