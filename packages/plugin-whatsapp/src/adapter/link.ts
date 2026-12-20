// The linked device, in a process of its own (ADR-017 §5): Node runs this file with none of the hub's environment and leave
// to read this release's code only, and the hub's half (src/hub/link.ts) talks with it through src/wire.ts. This is the one
// file that touches the library, and what it hands on (`Device`) has no way to write to anybody, to mark a chat as read, to
// show the owner on line or to change a chat. No picture or voice message is ever fetched.
import makeWASocket, {
  BufferJSON, initAuthCreds, jidNormalizedUser, makeCacheableSignalKeyStore, normalizeMessageContent, proto,
  type AuthenticationCreds, type BaileysEventEmitter, type BaileysEventMap, type SignalKeyStore, type UserFacingSocketConfig,
} from 'baileys';
import type { FromDevice, ToDevice } from '../wire.ts';
import { isList } from './ids.ts';
import type { Raw } from './read.ts';
import { Session, type Device, type DeviceEvents, type SessionOptions } from './session.ts';

type Logger = NonNullable<UserFacingSocketConfig['logger']>;
const nothing = () => undefined;
/** It prints what it is sent, keys and messages: never. */
const silent: Logger = { level: 'silent', child: () => silent, trace: nothing, debug: nothing, info: nothing, warn: nothing, error: nothing };

/** What the phone lists under «Linked devices». */
const SHOWN_AS: [string, string, string] = ['Fleet', 'Chrome', '1.0.0'];
const statusOf = (e: unknown): number | undefined => (e as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

const codec: SessionOptions['codec'] = {
  pack: (value) => JSON.stringify(value, BufferJSON.replacer),
  unpack: (type, text) => {
    const value = JSON.parse(text, BufferJSON.reviver) as unknown;
    return type === 'app-state-sync-key' ? proto.Message.AppStateSyncKeyData.fromObject(value as object) : value;
  },
};

/**
 * Hands on what the library says. What people said is heard before the library gathers it: that takes up to half a minute, and two
 * messages with one id become one there, so that anybody in a group could change or withdraw another's. Only a chat's own
 * settings come after, since the library holds them back until it knows the chat.
 */
export function hear(ev: BaileysEventEmitter, on: Omit<DeviceEvents, 'qr' | 'opened' | 'creds' | 'ended'>): void {
  const { RECENT } = proto.HistorySync.HistorySyncType;
  /** The last part of the past is announced before it is fetched. */
  let last = false, all = false;
  const first: { [E in keyof BaileysEventMap]?: (v: BaileysEventMap[E]) => void } = {
    'messaging-history.set': (h) => { on.history({ ...h, messages: h.messages as Raw[] }); all ||= last && h.syncType === RECENT; },
    'messages.upsert': (u) => on.messages(u.messages as Raw[]),
    'messages.update': (some) => on.updates(some),
    'messages.delete': (d) => on.deleted(d),
    'messages.reaction': (some) => on.reactions(some),
    'chats.delete': (some) => on.gone(some),
    // Not «contacts.update»: the name everybody who writes in a group gives themselves. Each message kept brings its writer's.
    'contacts.upsert': (some) => on.people(some),
    'lid-mapping.update': (m) => on.same(m.lid, m.pn),
  };
  const emit = ev.emit.bind(ev);
  ev.emit = (event, data) => { first[event]?.(data); return emit(event, data); };
  ev.on('messaging-history.set', (h) => { on.chats(h.chats); if (all) { all = false; on.caughtUp(true); } });
  ev.on('messaging-history.status', (s) => { if (s.syncType !== RECENT) return; if (s.status === 'complete') last = true; else on.caughtUp(true); });
  ev.on('chats.upsert', (some) => on.chats(some));
  ev.on('chats.update', (some) => on.chats(some));
  ev.on('groups.upsert', (some) => on.groups(some));
  ev.on('groups.update', (some) => on.groups(some));
  ev.on('connection.update', (u) => { if (u.receivedPendingNotifications) on.caughtUp(false); });
}

const openDevice: SessionOptions['device'] = ({ creds: kept, url, keys, on }) => {
  const creds: AuthenticationCreds = kept === null ? initAuthCreds() : (JSON.parse(kept, BufferJSON.reviver) as AuthenticationCreds);
  const store: SignalKeyStore = { get: (type, ids) => keys.get(type, ids) as never, set: (data) => keys.set(data) };
  const sock = makeWASocket({
    auth: { creds, keys: makeCacheableSignalKeyStore(store, silent) },
    logger: silent, browser: SHOWN_AS, ...(url ? { waWebSocketUrl: url } : {}),
    // The phone rings as if nobody were looking at this device, because nobody is.
    markOnlineOnConnect: false,
    // The recent weeks the phone sends by itself, not the years before them.
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    // Statuses, channels and bots are not even opened.
    shouldIgnoreJid: (jid) => !isList(jid) && !/@(s\.whatsapp\.net|c\.us|lid|g\.us|hosted|hosted\.lid)$/.test(jid),
    autoConnect: false,
    // Only WhatsApp's own numbers count: a proxy's or a portal's 403 is not «logged out».
    reconnect: (c) => on.ended(c.initiatedBy === 'transport' ? undefined : c.statusCode),
  });
  const { ev } = sock;
  ev.on('connection.update', (u) => { if (u.qr) on.qr(u.qr); if (u.connection === 'open') on.opened(creds.me?.name); });
  // The library changes `creds` in place, before or after it says so: read once it has.
  ev.on('creds.update', () => { queueMicrotask(() => on.creds({ name: creds.me?.name, text: () => codec.pack(creds) })); });
  hear(ev, on);

  const connect = () => { sock.connect().catch(nothing); }; // how it failed was told to `reconnect`
  const device: Device = {
    // Asked for a code to type, the library writes the number down as the owner's before any phone has agreed.
    me: () => (creds.account && creds.me ? { id: jidNormalizedUser(creds.me.id), ...(creds.me.lid ? { lid: jidNormalizedUser(creds.me.lid) } : {}) } : null),
    connect,
    renew: () => { sock.disconnect().then(connect, nothing); },
    code: (phone) => sock.requestPairingCode(phone).catch((e) => { throw Object.assign(new Error('no code'), { status: statusOf(e) }); }),
    subject: async (group) => (await sock.groupMetadata(group)).subject || null,
    open: (message) => normalizeMessageContent(message as proto.IMessage | null | undefined),
    unlink: () => sock.logout(),
    end: () => { sock.end(undefined).catch(nothing); },
  };
  return device;
};

/** As the hub starts it. A test takes `hear` from here and starts nothing. */
if (process.send) {
  const say = (m: FromDevice) => { if (process.connected) process.send!(m, undefined, undefined, nothing); };
  const session = new Session({
    say, device: openDevice, codec,
    clock: { now: Date.now, later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } },
  });
  const bye = () => { session.close(); setTimeout(() => process.exit(0), 500); };
  process.on('message', (m) => session.told(m as ToDevice));
  process.on('disconnect', bye);
  process.on('SIGTERM', bye);
  // A question WhatsApp never answered is not worth the connection.
  process.on('unhandledRejection', nothing);
}
