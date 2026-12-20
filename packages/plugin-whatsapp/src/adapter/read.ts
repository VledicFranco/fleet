// One message as WhatsApp sends it, read into what the hub keeps, pure: its words, or a word for what is not text, and
// whether it names the owner or answers them. What nobody said (keys, receipts, votes, settings) is nothing.
import type { Me, Said } from '../wire.ts';
import { bare, isGroup, isMe } from './ids.ts';

/** A moment in seconds, as the library gives it. */
export type Seconds = number | { toNumber(): number } | null | undefined;
type Maybe<T> = T | null | undefined;
export interface Key {
  remoteJid?: Maybe<string>; fromMe?: Maybe<boolean>; id?: Maybe<string>; participant?: Maybe<string>;
  /** The other id of the same person. */
  remoteJidAlt?: Maybe<string>; participantAlt?: Maybe<string>;
  /** Seen once: WhatsApp gives it to the phone only. */
  isViewOnce?: Maybe<boolean>;
}
export interface Reaction { key?: Key | null; text?: string | null }
export interface Raw {
  key: Key; message?: Maybe<object>; messageTimestamp?: Seconds; participant?: Maybe<string>;
  /** What its writer calls themselves. */
  pushName?: Maybe<string>; verifiedBizName?: Maybe<string>;
  messageStubType?: Maybe<number>; reactions?: Maybe<Reaction[]>;
}

export const MAX_TEXT = 600;
const MAX_NAMES = 40;
/** The library's numbers for a message without content: one it could not open, and a call nobody took. */
export const STUB = { unreadable: 2, missedCall: 40, missedVideo: 41 } as const;

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v !== null && typeof v === 'object' ? (v as Bag) : {});
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
export const number = (v: Seconds): number => (typeof v === 'number' ? v : v && typeof v.toNumber === 'function' ? v.toNumber() : NaN);

/** Cut without leaving half a character. */
export const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\ud800-\udbff]$/, '');

/** Nobody said these: they carry a key, a vote or a setting, or their parts come as messages of their own. */
const SILENT = new Set([
  'protocolMessage', 'messageContextInfo', 'deviceSentMessage', 'senderKeyDistributionMessage', 'fastRatchetKeySenderKeyDistributionMessage',
  'groupRootKeyShare', 'rootSecretDistributeMessage', 'reactionMessage', 'encReactionMessage', 'pollUpdateMessage', 'pollAddOptionMessage',
  'pollResultSnapshotMessage', 'pollResultSnapshotMessageV3', 'encEventResponseMessage', 'secretEncryptedMessage', 'pinInChatMessage',
  'keepInChatMessage', 'albumMessage', 'stickerSyncRmrMessage', 'messageHistoryNotice', 'messageHistoryBundle', 'callLogMesssage', 'call', 'chat',
  'scheduledCallEditMessage', 'limitSharingMessage', 'statusNotificationMessage', 'statusLinkPreviewMetadata', 'acp2SettingMessage',
  'botInvokeMessage', 'botTaskMessage',
]);

/** What each kind shows: its own words, or the word for it. */
const KINDS: Record<string, (m: Bag) => string> = {
  extendedTextMessage: (m) => text(m.text),
  imageMessage: (m) => text(m.caption) || 'A photo',
  instantImageMessage: (m) => text(m.caption) || 'A photo',
  videoMessage: (m) => text(m.caption) || 'A video',
  instantVideoMessage: (m) => text(m.caption) || 'A video',
  ptvMessage: () => 'A video message',
  audioMessage: (m) => (m.ptt ? 'A voice message' : 'A recording'),
  documentMessage: (m) => text(m.caption) || (text(m.fileName) ? `A document: ${text(m.fileName)}` : 'A document'),
  stickerMessage: () => 'A sticker',
  lottieStickerMessage: () => 'A sticker',
  stickerPackMessage: () => 'A pack of stickers',
  locationMessage: (m) => (text(m.name) ? `A place: ${text(m.name)}` : 'A place on the map'),
  liveLocationMessage: () => 'Where they are, live',
  requestLocationMessage: () => 'Asks where you are',
  requestPhoneNumberMessage: () => 'Asks for your phone number',
  contactMessage: (m) => (text(m.displayName) ? `A contact: ${text(m.displayName)}` : 'A contact'),
  contactsArrayMessage: () => 'Some contacts',
  eventMessage: (m) => (text(m.name) ? `An event: ${text(m.name)}` : 'An event'),
  groupInviteMessage: (m) => (text(m.groupName) ? `An invitation to a group: ${text(m.groupName)}` : 'An invitation to a group'),
  productMessage: () => 'A product',
  orderMessage: () => 'An order',
  requestPaymentMessage: () => 'A request for money',
  sendPaymentMessage: () => 'A payment',
  buttonsMessage: (m) => text(m.contentText),
  templateMessage: (m) => text(bag(m.hydratedTemplate ?? m.hydratedFourRowTemplate).hydratedContentText),
  interactiveMessage: (m) => text(bag(m.body).text),
  listMessage: (m) => text(m.description) || text(m.title),
  buttonsResponseMessage: (m) => text(m.selectedDisplayText),
  templateButtonReplyMessage: (m) => text(m.selectedDisplayText),
  listResponseMessage: (m) => text(m.title),
  interactiveResponseMessage: (m) => text(bag(m.body).text),
  placeholderMessage: () => 'A message only your phone can show',
};

/** The words of a message's content, or null when there is nobody's message in it. */
export function wordsOf(content: Bag): string | null {
  if (text(content.conversation)) return text(content.conversation);
  const kind = Object.keys(content).find((k) => content[k] !== null && content[k] !== undefined && !SILENT.has(k) && typeof content[k] === 'object');
  if (!kind) return null;
  const m = bag(content[kind]);
  if (kind.startsWith('pollCreationMessage')) return text(m.name) ? `A poll: ${text(m.name)}` : 'A poll';
  return (Object.hasOwn(KINDS, kind) ? KINDS[kind](m) : '') || 'A message only your phone can show';
}

/** Whom a message names, and whose message it answers. */
function aims(content: Bag): { names: string[]; answers: string | null } {
  for (const v of Object.values(content)) {
    const c = bag(bag(v).contextInfo);
    if (!Object.keys(c).length) continue;
    const names = (Array.isArray(c.mentionedJid) ? c.mentionedJid : []).map((j) => bare(String(j))).filter((j) => j !== null);
    return { names, answers: text(c.stanzaId) ? bare(text(c.participant)) : null };
  }
  return { names: [], answers: null };
}

/** A message without content that still says something: one nobody here can open, or a call the owner missed. */
function wordsOfStub({ key, messageStubType: stub }: Raw, group: boolean): string | null {
  if (group) return null;
  if (key.isViewOnce) return 'A photo or video to see once';
  if (stub === STUB.unreadable) return 'A message only your phone can show';
  return stub === STUB.missedCall ? 'Called, and nobody answered' : stub === STUB.missedVideo ? 'Called with video, and nobody answered' : null;
}

/** Who wrote it, when not the owner: the group's member, or the other one of a direct chat. */
export const writer = (key: Key, participant?: string | null): string | null => {
  const chat = bare(key.remoteJid);
  return chat && isGroup(chat) ? bare(key.participant ?? participant) : chat;
};

/** Whether the owner's reaction is on it, as a message from the phone's history carries it. */
const reactedTo = (raw: Raw): boolean => (raw.reactions ?? []).some((r) => r.key?.fromMe && text(r.text));

/**
 * `raw` as the hub keeps it, or null: nobody said anything, or it is no chat with people. In a group, whatever neither is
 * the owner's nor names or answers them is left out: it makes nobody wait, and what is not kept cannot leak.
 */
export function read(raw: Raw, content: object | null | undefined, me: Me | null, now: number): Said | null {
  const chat = bare(raw.key.remoteJid), id = text(raw.key.id), seconds = number(raw.messageTimestamp);
  if (!chat || !id || id.length > 200 || !Number.isFinite(seconds) || seconds <= 0) return null;
  const group = isGroup(chat), mine = Boolean(raw.key.fromMe), c = bag(content);
  const words = wordsOf(c) ?? (Object.keys(c).some((k) => !SILENT.has(k)) ? null : wordsOfStub(raw, group));
  if (words === null) return null;
  const by = group && !mine ? writer(raw.key, raw.participant) : null;
  if (group && !mine && !by) return null;
  const { names, answers } = aims(c);
  const named = names.filter((n) => isMe(n, me)), toMe = !mine && (named.length > 0 || isMe(answers, me));
  // The owner first: of a hundred names not all are kept.
  const kept = [...new Set([...named, ...names])].slice(0, MAX_NAMES);
  if (group && !mine && !toMe) return null;
  return {
    chat, id, at: Math.min(Math.round(seconds * 1000), now), mine, text: cut(words, MAX_TEXT),
    ...(by ? { by } : {}), ...(kept.length ? { names: kept } : {}), ...(toMe ? { toMe } : {}), ...(reactedTo(raw) ? { reacted: true } : {}),
  };
}
