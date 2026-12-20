// WhatsApp's ids, pure: a person has one by phone number and one that hides it (`@lid`), each device of theirs adds a
// number to it, and what is neither a person nor a group (statuses, channels, bots, WhatsApp itself) is nobody who waits.
import type { Me } from '../wire.ts';

const PHONE = 's.whatsapp.net', LID = 'lid', GROUP = 'g.us';
/** Other names of the same two kinds. */
const SERVERS: Record<string, string> = { 'c.us': PHONE, hosted: PHONE, 'hosted.lid': LID };

/** The person's or the group's own id, without the device; null for anything else. */
export function bare(jid: string | null | undefined): string | null {
  const at = jid?.lastIndexOf('@') ?? -1;
  if (!jid || at < 1) return null;
  const server = SERVERS[jid.slice(at + 1)] ?? jid.slice(at + 1);
  const user = server === GROUP ? jid.slice(0, at) : jid.slice(0, at).split(/[:_]/)[0];
  // `0` is WhatsApp's own voice.
  if (!user || user === '0' || user.length > 100) return null;
  return server === PHONE || server === LID || server === GROUP ? `${user}@${server}` : null;
}

/** A list of people somebody writes to at once: each of them reads it in their own chat with the sender. */
export const isList = (jid: string | null | undefined): boolean => /^\d+@broadcast$/.test(jid ?? '');

export const isGroup = (id: string): boolean => id.endsWith(`@${GROUP}`);

export const isMe = (id: string | null, me: Me | null): boolean => id !== null && me !== null && (id === me.id || id === me.lid);

/** Two ids as one person's, or null when they are not one of each kind, or one is the owner's and the other is not. */
export function pair(a: string | null | undefined, b: string | null | undefined, me: Me | null): { lid: string; phone: string } | null {
  const x = bare(a), y = bare(b);
  if (!x || !y || isMe(x, me) !== isMe(y, me)) return null;
  const lid = [x, y].find((i) => i.endsWith(`@${LID}`)), phone = [x, y].find((i) => i.endsWith(`@${PHONE}`));
  return lid && phone ? { lid, phone } : null;
}
