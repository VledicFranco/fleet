// The linked device as the hub runs it: a process of its own under Node's permission model, with Node's own reading of
// TypeScript and nothing of the environment. It is pointed at a port of this computer where nobody listens, and never at
// WhatsApp. And what its one file that holds the library may never do.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BufferJSON, initAuthCreds, makeEventBuffer, normalizeMessageContent, proto, WAMessageStubType, type BaileysEventEmitter, type BaileysEventMap,
} from 'baileys';
import { FromDevice, type ToDevice } from '../wire.ts';
import { FakeClock, group, newsIn, OWNER, phone, START } from './device.testkit.ts';
import { Ear } from './ear.ts';
import { hear } from './link.ts';
import { Outbox } from './outbox.ts';
import { STUB } from './read.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');

/** The flags the hub gives it (packages/hub/src/plugins/child.ts, childFlags), which a plugin may not import. */
const FLAGS = [
  '--permission', ...['packages', 'node_modules', 'package.json'].map((p) => `--allow-fs-read=${path.join(root, p)}`),
  ...(process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : []), '--disable-warning=ExperimentalWarning',
  '--disable-warning=SecurityWarning',
];
const BARE = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|TEMP|TMP|TMPDIR)$/i.test(k)));

/** A port of this computer that was free a moment ago. */
async function closedPort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => { s.listen(0, '127.0.0.1', r); });
  const { port } = s.address() as net.AddressInfo;
  await new Promise((r) => { s.close(r); });
  return port;
}

/** Runs the device until it ends by itself or `enough`, and answers for the hub. */
async function run(open: ToDevice, enough: (said: FromDevice[]) => boolean): Promise<{ said: FromDevice[]; printed: string; code: number | null }> {
  const c = fork(fs.realpathSync(path.join(here, 'link.ts')), [], { execArgv: FLAGS, env: BARE, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], cwd: root });
  const said: FromDevice[] = [];
  let printed = '';
  for (const s of [c.stdout!, c.stderr!]) s.on('data', (d: Buffer) => { printed += d; });
  const gone = new Promise<number | null>((r) => { c.once('exit', (code) => r(code)); });
  const cut = setTimeout(() => c.kill('SIGKILL'), 60_000);
  const heard = new Promise<void>((done) => {
    c.on('message', (raw) => {
      const m = FromDevice.parse(raw);
      said.push(m);
      if (m.say === 'get') c.send({ tell: 'got', n: m.n, values: {} } satisfies ToDevice);
      if (m.say === 'keep') c.send({ tell: 'kept', n: m.n } satisfies ToDevice);
      if (enough(said)) done();
    });
  });
  c.send(open);
  await Promise.race([heard, gone]);
  // As when the hub goes away: it closes by itself.
  if (c.connected) c.disconnect();
  const code = await gone;
  clearTimeout(cut);
  return { said, printed, code };
}

test('it loads and runs with leave to read this release and nothing else, and says WhatsApp is out of reach', { timeout: 90_000 }, async () => {
  const url = `ws://127.0.0.1:${await closedPort()}/ws/chat`;
  const r = await run({ tell: 'open', order: 'read', how: 'qr', whole: false, creds: null, url }, (said) => said.some((m) => m.say === 'ended'));
  assert.deepEqual(r.said, [{ say: 'ended', why: 'unreachable' }], r.printed);
  assert.equal(r.printed, '', 'it prints nothing');
  assert.equal(r.code, 0, 'it ends by itself when the hub lets go');
});

test('a proxy or a portal in between that says 403 does not end the link', { timeout: 90_000 }, async () => {
  const creds = JSON.stringify({ ...initAuthCreds(), me: { id: OWNER.id, lid: OWNER.lid }, account: {} }, BufferJSON.replacer);
  const portal = http.createServer();
  portal.on('upgrade', (_, socket) => { socket.end('HTTP/1.1 403 No\r\nConnection: close\r\n\r\n'); });
  await new Promise<void>((r) => { portal.listen(0, '127.0.0.1', r); });
  const url = `ws://127.0.0.1:${(portal.address() as net.AddressInfo).port}/ws/chat`;
  const r = await run({ tell: 'open', order: 'read', how: 'qr', whole: true, creds, url }, (said) => said.some((m) => m.say === 'lost' || m.say === 'ended'));
  portal.close();
  assert.deepEqual(r.said, [{ say: 'linked', me: OWNER }, { say: 'lost' }], r.printed);
});

/** The library's own buffer, heard as the device hears it. */
function heard() {
  const quiet = { level: 'silent', child: () => quiet, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
  const clock = new FakeClock(), said: FromDevice[] = [], out = new Outbox(clock, (news) => said.push({ say: 'news', news }));
  const ev = makeEventBuffer(quiet);
  const ear = new Ear(out, { clock, me: () => OWNER, open: normalizeMessageContent as never, subject: async () => null });
  hear(ev as BaileysEventEmitter, Object.assign(Object.create(ear) as Ear, { caughtUp: (history: boolean) => { if (history) out.allIn(); } }));
  return { ev, news: async () => { await clock.pass(5000); return newsIn(said); } };
}
const ANA = '80000000000001@lid', BEN = '80000000000002@lid', TEAM = group('120363000000000001');
const message = (key: object, content: object): BaileysEventMap['messages.upsert']['messages'][number] =>
  ({ key: { fromMe: false, ...key }, message: content, messageTimestamp: START / 1000 - 60 }) as never;

test('nobody changes or withdraws another\'s message by its id while the library gathers what it hears', async () => {
  const withdrawn = { message: null, messageStubType: WAMessageStubType.REVOKE };
  const changed = { message: { editedMessage: { message: { conversation: 'never mind' } } } };
  for (const update of [withdrawn, changed]) {
    const { ev, news } = heard();
    ev.buffer();
    ev.emit('messages.upsert', { type: 'append', messages: [message({ remoteJid: TEAM, id: 'A1', participant: ANA },
      { extendedTextMessage: { text: 'can you pick me up?', contextInfo: { mentionedJid: [OWNER.lid] } } })] });
    ev.emit('messages.update', [{ key: { remoteJid: TEAM, id: 'A1', participant: BEN, fromMe: false }, update }]);
    ev.flush();
    const [n] = await news();
    assert.deepEqual(n.messages.map((m) => [m.by, m.text]), [[ANA, 'can you pick me up?']]);
    assert.deepEqual(n.changes.map((c) => c.by), [BEN], 'the hub is told whose change it is');
  }
});

test('the past is whole when its last part has come, not when WhatsApp announces it', async () => {
  const { ev, news } = heard(), { RECENT } = proto.HistorySync.HistorySyncType;
  ev.buffer();
  ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [], syncType: RECENT, progress: 60 });
  ev.emit('messaging-history.status', { syncType: RECENT, status: 'complete', explicit: true });
  assert.deepEqual(await news(), []);
  ev.emit('messaging-history.set', { chats: [{ id: phone('15550100001'), archived: true }], contacts: [], syncType: RECENT, progress: 100,
    messages: [message({ remoteJid: phone('15550100001'), id: 'h' }, { conversation: 'hello?' })] });
  ev.flush();
  assert.deepEqual((await news()).map((n) => [n.messages.length, n.chats.length, n.whole]), [[1, 1, true]]);
});

test('a chat the owner deleted is gone, and what came after it is not', async () => {
  const { ev, news } = heard(), chat = phone('15550100001');
  ev.buffer();
  ev.emit('messages.upsert', { type: 'notify', messages: [message({ remoteJid: chat, id: '1' }, { conversation: 'old' })] });
  ev.emit('chats.delete', [chat]);
  ev.emit('messages.upsert', { type: 'notify', messages: [message({ remoteJid: chat, id: '2' }, { conversation: 'new' })] });
  ev.flush();
  assert.deepEqual((await news()).map((n) => [n.cleared, n.messages.map((m) => m.text)]), [[[chat], ['new']]]);
});

const source = (): Array<{ file: string; text: string }> => fs.readdirSync(here).filter((f) => f.endsWith('.ts') && !/\.(test|testkit)\.ts$/.test(f))
  .map((file) => ({ file, text: fs.readFileSync(path.join(here, file), 'utf8') }));

test('nothing in the adapter calls what writes, marks as read, shows the owner on line or changes a chat', () => {
  const names = ['sendMessage', 'readMessages', 'sendReceipts?', 'sendPresenceUpdate', 'chatModify', 'relayMessage', 'presenceSubscribe', 'sendNode', 'query',
    'updateMediaMessage', 'downloadMediaMessage', 'downloadContentFromMessage', 'profilePictureUrl'];
  const never = new RegExp(`\\b(${names.join('|')})\\b`);
  assert.ok(never.test('await sock.sendMessage(x)') && never.test('const { readMessages } = sock') && !never.test('sock.groupMetadata(x)'));
  for (const { file, text } of source()) assert.doesNotMatch(text, never, file);
});

test('one file holds the library, and uses no more of its socket than this', () => {
  assert.deepEqual(source().filter((s) => /from 'baileys'/.test(s.text)).map((s) => s.file), ['link.ts']);
  const { text } = source().find((s) => s.file === 'link.ts')!;
  assert.deepEqual([...new Set([...text.matchAll(/\bsock\.(\w+)/g)].map((m) => m[1]))].sort(),
    ['connect', 'disconnect', 'end', 'groupMetadata', 'logout', 'requestPairingCode']);
  assert.deepEqual([...text.matchAll(/(?<![.\w])sock(?!\.\w)\b/g)].length, 2, 'the socket itself is handed to nobody: it is made, and its events are taken');
  assert.match(text, /markOnlineOnConnect: false/);
  assert.match(text, /syncFullHistory: false/);
});

test('the numbers it knows messages by are the library\'s', () => {
  assert.deepEqual([STUB.unreadable, STUB.missedCall, STUB.missedVideo],
    [WAMessageStubType.CIPHERTEXT, WAMessageStubType.CALL_MISSED_VOICE, WAMessageStubType.CALL_MISSED_VIDEO]);
});
