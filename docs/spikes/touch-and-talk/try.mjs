// S-19 (#331) AC-2: which vibration a web page can make on a phone, felt by whoever holds it. On the computer, from the root:
// `node docs/spikes/touch-and-talk/try.mjs --host <this computer's address in the VPN>`, then open the address it prints on the phone.
// Each answer is one line of `tmp/touch-and-talk.jsonl`, which git ignores. It ends by itself after 15 minutes, or with Ctrl-C.
// While it runs, any device in the VPN reaches it, and what it writes is copied into a public page: so it takes the known
// words and nothing else, from no other site (`application/json` and its own `Host`), and it never listens on every address.
import fs from 'node:fs';
import http from 'node:http';
import { isIPv4 } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const STEPS = { Android: ['pulse-10', 'pulse-20', 'pulse-twice', 'pulse-late'], iPhone: ['switch-native', 'switch-ours', 'switch-by-script'] };
const KEYS = ['system', 'version', 'browser', 'browserVersion', 'hasVibrate', 'felt'];
const VERSION = /^\d{1,3}(\.\d{1,3}){0,2}$/;
const MAX_BYTES = 4096, MAX_ANSWERS = 20, MINUTES = 15;

/** The answer, or null for anything that is not exactly one: other keys, other words, a version that is none. */
function accept(b) {
  const plain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
  if (!plain(b) || Object.keys(b).length !== KEYS.length || !KEYS.every((k) => Object.hasOwn(b, k)) || !plain(b.felt)) return null;
  if (!Object.hasOwn(STEPS, b.system) || !['Safari', 'Chrome', 'Firefox', 'other'].includes(b.browser) || typeof b.hasVibrate !== 'boolean') return null;
  if (![b.version, b.browserVersion].every((v) => typeof v === 'string' && VERSION.test(v))) return null;
  const felt = Object.entries(b.felt);
  return felt.length && felt.every(([step, how]) => STEPS[b.system].includes(step) && ['yes', 'no', 'buzzy'].includes(how)) ? b : null;
}

const { values } = parseArgs({ options: { host: { type: 'string', default: '127.0.0.1' }, port: { type: 'string', default: '7780' } } });
if (!isIPv4(values.host) || values.host.startsWith('0.')) { console.error('--host takes one IPv4 address of this computer, and never all of them'); process.exit(2); }
const page = fs.readFileSync(new URL('./try.html', import.meta.url));
const file = fileURLToPath(new URL('../../../tmp/touch-and-talk.jsonl', import.meta.url));
let kept = 0, own = '';

const server = http.createServer(async (req, res) => {
  const say = (status, text, headers = {}) => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(text); };
  try {
    if (req.headers.host !== own) return say(421, 'Not this address');
    if (req.method === 'GET' && req.url === '/') return say(200, page, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" });
    if (req.method !== 'POST' || req.url !== '/tried') return say(404, 'Nothing here');
    if (req.headers['content-type'] !== 'application/json') return say(415, 'JSON only');
    if (kept >= MAX_ANSWERS) return say(429, 'Enough');
    let raw = '';
    for await (const part of req.setEncoding('utf8')) if ((raw += part).length > MAX_BYTES) return say(413, 'Too long', { connection: 'close' });
    let body = null;
    try { body = accept(JSON.parse(raw)); } catch { /* no JSON: refused below */ }
    if (!body) return say(400, 'Not an answer');
    kept++;
    // The day is this computer's: a phone's clock is a word of the phone's.
    const line = JSON.stringify({ day: new Date().toISOString().slice(0, 10), ...body });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${line}\n`);
    console.log(line);
    say(200, 'Kept');
  } catch { if (!res.headersSent) say(400, 'Not an answer'); }
});
server.listen(Number(values.port), values.host, () => {
  own = `${values.host}:${server.address().port}`;
  console.log(`Open http://${own}/ on the phone. It ends in ${MINUTES} minutes; Ctrl-C ends it now.`);
  setTimeout(() => { server.close(); server.closeAllConnections(); }, MINUTES * 60_000);
});
