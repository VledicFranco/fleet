// The thin stateful layer over a recording (S-16): a local HTTP server that answers from a HAR file. Its whole state is
// how many writes it has answered: a read gets what the site said after that many writes, a write must be the next one
// recorded, and what was not recorded is refused (501). A read recorded only before the last write gets that older
// answer and is listed in `guessed`. `scrub` makes the recording safe to keep.
import http from 'node:http';
import { createHash } from 'node:crypto';

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const DROP = new Set(['content-length', 'transfer-encoding', 'content-encoding', 'connection', 'keep-alive', 'date', 'strict-transport-security']);
const bodyOf = (e) => Buffer.from(e.response.content.text ?? '', e.response.content.encoding === 'base64' ? 'base64' : 'utf8');
const cookiesOf = (h) => Object.fromEntries((h ?? '').split('; ').filter(Boolean).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
const header = (e, n) => e.request.headers.find((h) => h.name.toLowerCase() === n)?.value;

/** A request body as flat fields: a form's names, or a JSON object's keys. */
export function fields(text, type = '') {
  if (!text) return {};
  if (type.includes('json')) { const o = JSON.parse(text); return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])); }
  return type.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(text)) : { body: text };
}

/**
 * `inputs` are the values this run sends (name -> value) and `recorded` the ones the recording was made with.
 * `generated`: fields the site's own page makes up each time (a nonce). With `learn`, the first replay finds them.
 * `cookies`: a request must carry the cookies the recording had at that point, by 'names' or also by their 'values'.
 * `echo`: answer a changed input by putting the new value where the recording held the old one (JSON only).
 */
export async function startReplica(har, { origin, recorded = {}, inputs = recorded, generated = [], learn = false, echo = false, delays = false, cookies = 'names' } = {}) {
  const gen = new Set(generated), refused = [], guessed = [];
  // A HAR dates a request to the millisecond: the page after a redirect can seem to start before the redirect ended.
  const ROUNDING_MS = 2;
  const all = har.log.entries.filter((e) => e.request.url.startsWith(origin) && e.response.status > 0)
    .map((e) => ({ e, at: Date.parse(e.startedDateTime), end: Date.parse(e.startedDateTime) + Math.max(0, (e.time ?? 0) - ROUNDING_MS), method: e.request.method, url: new URL(e.request.url), used: 0 }))
    .sort((a, b) => a.at - b.at);
  const writes = all.filter((r) => WRITES.has(r.method));
  for (const r of all) r.state = WRITES.has(r.method) ? writes.indexOf(r) : writes.filter((w) => w.end <= r.at).length;
  // A value the site gave earlier (a CSRF token) must come back as given: the replica serves the recorded one.
  let state = 0, base = '';
  const same = (r, key, was, now) => {
    if (was === now || gen.has(key)) return true;
    const name = Object.keys(recorded).find((n) => String(recorded[n]) === was);
    if (name !== undefined) return echo && String(inputs[name]) === now;
    const given = was.length >= 8 && all.some((x) => x.at < r.at && (bodyOf(x.e).includes(was) || x.e.response.headers.some((h) => h.value.includes(was))));
    if (given || !learn) return false;
    gen.add(key); return true;
  };
  const differs = (r, req, raw) => {
    const was = fields(r.e.request.postData?.text, header(r.e, 'content-type')), now = fields(raw, req.headers['content-type']);
    if (Object.keys(was).sort().join() !== Object.keys(now).sort().join()) return `fields ${Object.keys(now)} instead of ${Object.keys(was)}`;
    for (const k of Object.keys(was)) if (!same(r, `${r.url.pathname} ${k}`, was[k], now[k])) return `${k} is not what was recorded`;
    const c0 = cookiesOf(header(r.e, 'cookie')), c1 = cookiesOf(req.headers.cookie);
    for (const k of Object.keys(c0)) if (!(k in c1) || (cookies === 'values' && c0[k] !== c1[k])) return `cookie ${k} is not the one it gave`;
    for (const h of r.e.request.headers) if (/^x-.*(csrf|xsrf|token)/i.test(h.name) && req.headers[h.name.toLowerCase()] !== h.value) return `header ${h.name} is not the one it gave`;
    return null;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, base);
    let raw = ''; for await (const c of req) raw += c;
    const refuse = (why) => { refused.push(`${req.method} ${url.pathname} after ${state} writes: ${why}`); res.writeHead(501, { 'content-type': 'text/plain' }); res.end(`replica: ${why}`); };
    const fits = (r) => r.method === req.method && r.url.pathname === url.pathname && [...r.url.searchParams.keys()].join() === [...url.searchParams.keys()].join();
    let r;
    if (WRITES.has(req.method)) {
      r = writes[state];
      if (!r || !fits(r)) return refuse('this write was not recorded at this point');
      const why = differs(r, req, raw); if (why) return refuse(why);
    } else {
      const known = all.filter((x) => fits(x) && x.state <= state), last = Math.max(...known.map((x) => x.state));
      const now = known.filter((x) => x.state === last);
      if (!now.length) return refuse('this page was not recorded at this point');
      r = now.find((x) => !x.used) ?? now.at(-1);
      const why = differs(r, req, ''); if (why) return refuse(why);
      r.used++; if (last < state) guessed.push(`${url.pathname} from state ${last} in state ${state}`);
    }
    if (delays && r.e.time > 0) await new Promise((k) => setTimeout(k, r.e.time));
    const type = r.e.response.content.mimeType ?? '', headers = {};
    for (const h of r.e.response.headers) {
      const n = h.name.toLowerCase(); if (DROP.has(n)) continue;
      const v = n === 'set-cookie' ? h.value.replace(/;\s*domain=[^;]*/i, '') : h.value.replaceAll(origin, base);
      headers[n] = n === 'set-cookie' ? [...(headers[n] ?? []), v] : v;
    }
    let body = bodyOf(r.e);
    if (/html|json|javascript|css/.test(type)) body = body.toString().replaceAll(origin, base);
    if (echo && type.includes('json') && body) body = JSON.stringify(JSON.parse(body), (_, v) => { const n = Object.keys(recorded).find((k) => recorded[k] === v); return n === undefined ? v : inputs[n]; });
    if (WRITES.has(req.method)) state++;
    res.writeHead(r.e.response.status, headers); res.end(body);
  });
  await new Promise((k) => server.listen(0, '127.0.0.1', k));
  base = `http://127.0.0.1:${server.address().port}`;
  return { url: base, refused, guessed, startedAt: all[0]?.at, generated: () => [...gen], stop: () => new Promise((k) => { server.closeAllConnections(); server.close(k); }) };
}

/** A value of the same form (length, digits, letters, hex) that says nothing about the real one. */
export function fake(value, salt) {
  const hex = /^[0-9a-f]+$/.test(value); let i = 0, pool = Buffer.alloc(0);
  const byte = () => { while (i >= pool.length) pool = Buffer.concat([pool, createHash('sha256').update(`${salt}:${value}:${pool.length}`).digest()]); return pool[i++]; };
  const pick = (s) => s[byte() % s.length];
  return value.replace(/[0-9a-zA-Z]/g, (c) => (/\d/.test(c) ? pick(hex ? '0123456789abcdef' : '123456789') : hex ? pick('0123456789abcdef') : /[a-z]/.test(c) ? pick('abcdefghijkmnpqrstuvwxyz') : pick('ABCDEFGHJKLMNPQRSTUVWXYZ')));
}

/** Every way one value is written in a recording: as it is, in a URL or form, inside JSON, in base64. */
export const spellings = (v) => [v, encodeURIComponent(v), new URLSearchParams({ v }).toString().slice(2), JSON.stringify(v).slice(1, -1), Buffer.from(v).toString('base64').replace(/=+$/, '')];

/**
 * The recording with each cookie, each token and each named private value replaced, everywhere, by one fake. `texts`
 * also fakes the texts the site's JSON answers hold, which nobody named: 'all' of them, or only the 'telling' ones (a
 * capital, a digit or a space: a name, an id, a date; a word such as "pending" stays, because the page acts on it).
 */
export function scrub(har, secrets, salt, texts = 'none') {
  const tokens = new Set(), leaves = new Set();
  if (texts !== 'none') for (const e of har.log.entries) if (e.response.content.mimeType?.includes('json') && e.response.content.text) JSON.parse(e.response.content.text, (_, v) => { if (typeof v === 'string' && v.length >= 4 && (texts === 'all' || /[A-Z\d ]/.test(v))) leaves.add(v); return v; });
  for (const e of har.log.entries) {
    for (const h of e.response.headers) if (h.name.toLowerCase() === 'set-cookie') tokens.add(h.value.split(';')[0].replace(/^[^=]*=/, ''));
    for (const h of e.request.headers) if (/^(authorization|x-.*(token|key|csrf|xsrf).*)$/i.test(h.name)) tokens.add(h.value);
    for (const [k, v] of Object.entries(fields(e.request.postData?.text, header(e, 'content-type')))) if (/csrf|xsrf|token|nonce/i.test(k)) tokens.add(v);
  }
  const pairs = [...Object.values(secrets).map((v) => [v, fake(v, salt)]), ...[...[...tokens].filter((t) => t.length >= 6), ...leaves].map((t) => [t, fake(t, salt)])].sort((a, b) => b[0].length - a[0].length);
  const swap = (part) => {
    let text = JSON.stringify(part);
    for (const [was, now] of pairs) { const to = spellings(now), from = spellings(was); from.forEach((s, n) => { text = text.replaceAll(JSON.stringify(s).slice(1, -1), JSON.stringify(to[n]).slice(1, -1)); }); }
    return JSON.parse(text);
  };
  // Only what was sent and received, and the page titles: the file's own dates put the requests in order, and a date
  // inside an answer can be one of them to the millisecond.
  const log = { ...har.log, pages: har.log.pages?.map((p) => ({ ...p, title: swap(p.title) })), entries: har.log.entries.map((e) => ({ ...e, request: swap(e.request), response: swap(e.response) })) };
  // What a test must send now: the fake of a value that was replaced, else the value itself.
  return { har: { log }, input: (v) => pairs.find(([was]) => was === v)?.[1] ?? v };
}
