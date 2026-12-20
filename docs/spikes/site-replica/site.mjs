// The spike's own "real" site (S-16): a login, a CSRF token that changes, a session cookie, a one-time code, a list
// that changes after a POST, a job that takes time, a timestamp and a session that expires. Everything is in memory.
// `variant` changes the site the way a real one changes: 'renamed' field, 'moved' button, a new 'step'.
import http from 'node:http';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';

export const USER = 'ada';
export const PASSWORD = 'Corr3ct-h0rse&battery';
export const OWNER = { name: 'Ada Example', taxId: 'AEX-010101-XX1' };
const JOB_MS = 900, TTL_MS = 15 * 60_000;
const rnd = () => randomBytes(12).toString('hex');

export async function startSite({ port = 0, variant = 'base' } = {}) {
  const logins = new Map(), sessions = new Map(), jobs = new Map(), hits = [];
  const invoices = [{ client: 'Client One', amount: 100 }, { client: 'Client Two', amount: 250 }];
  let code = null, lastSession = null;
  const amountKey = variant === 'renamed' ? 'total_amount' : 'amount';
  const layout = (nav, main, js = '') => `<!doctype html><title>Books</title><header><nav><a href="/invoices">Invoices</a>${nav}</nav></header><main>${main}</main><script>${js}</script>`;
  const form = (title, action, csrf, fields, error) => layout('', `<h1>${title}</h1>${error ? `<p role="alert">${error}</p>` : ''}<form method="post" action="${action}"><input type="hidden" name="_csrf" value="${csrf}">${fields}<button>${title}</button></form>`);
  const loginPage = (error) => { const t = rnd(); logins.set(t, 'login'); return form('Sign in', '/login', t, '<label>User <input name="user"></label><label>Password <input name="password" type="password"></label>', error); };
  const codePage = (error) => { const t = rnd(); logins.set(t, 'code'); return form('Confirm code', '/code', t, '<label>One-time code <input name="code"></label>', error); };
  const fileButton = '<button id="file" type="button">File return</button>';
  const listPage = () => layout(variant === 'moved' ? fileButton : '', `<h1>Invoices</h1><p>As of <time>${new Date().toISOString()}</time></p><p>${OWNER.name}, ${OWNER.taxId}</p>
<table><thead><tr><th>Client</th><th>Amount</th></tr></thead><tbody></tbody></table><p>Total: <b id="total"></b></p>
<form id="add"><label>Client <input name="client"></label><label>Amount <input name="${amountKey}"></label><button>Add invoice</button></form>${variant === 'moved' ? '' : fileButton}<div id="extra"></div><p role="status"></p>`, `
const $ = (s) => document.querySelector(s), cookie = () => (document.cookie.match(/xsrf=(\\w+)/) || [])[1] || '';
const expires = ${Date.now() + TTL_MS}; setInterval(() => { if (Date.now() > expires) location = '/login'; }, 200);
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': cookie() }, body: JSON.stringify(body) });
const load = async () => { const d = await (await fetch('/api/invoices')).json(); $('tbody').innerHTML = d.items.map((i) => '<tr><td>' + i.client + '</td><td>' + i.amount + '</td></tr>').join(''); $('#total').textContent = d.total; };
$('#add').onsubmit = async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const r = await post('/api/invoices', { client: f.client, ${amountKey}: Number(f.${amountKey}), nonce: crypto.randomUUID() }); $('[role=status]').textContent = r.ok ? 'Added' : 'Refused ' + r.status; if (r.ok) load(); };
const send = async () => { $('[role=status]').textContent = 'Filing'; const r = await post('/api/filings', { period: '2026-11' }); if (!r.ok) { $('[role=status]').textContent = 'Refused ' + r.status; return; } const { job } = await r.json();
  for (;;) { const s = await (await fetch('/api/filings/' + job)).json(); if (s.state === 'done') { $('[role=status]').textContent = 'Filed, receipt ' + s.receipt; return; } await new Promise((k) => setTimeout(k, 200)); } };
$('#file').onclick = async () => { ${variant === 'step' ? `$('#extra').innerHTML = '<div role="dialog" aria-label="Declaration"><label><input type="checkbox" name="sworn"> The data is correct</label><button id="go" type="button">Continue</button></div>'; $('#go').onclick = async () => { await post('/api/declarations', { sworn: $('[name=sworn]').checked }); send(); };` : 'send();'} };
setInterval(() => fetch('/api/ping?_=' + Date.now()).catch(() => {}), 400); load();`);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), key = `${req.method} ${url.pathname}`;
    hits.push(key);
    let raw = ''; for await (const c of req) raw += c;
    const cookies = Object.fromEntries((req.headers.cookie ?? '').split('; ').filter(Boolean).map((c) => c.split('=')));
    const s = sessions.get(cookies.sid);
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json', 'cache-control': 'no-store', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    const go = (to, headers) => send(303, '', { location: to, ...headers });
    const newToken = () => { s.csrf = rnd(); return { 'set-cookie': `xsrf=${s.csrf}; Path=/` }; };
    if (key === 'GET /favicon.ico') return send(404, '');
    if (key === 'GET /login') return send(200, loginPage());
    if (key === 'POST /login' || key === 'POST /code') {
      const f = new URLSearchParams(raw), want = url.pathname.slice(1);
      if (logins.get(f.get('_csrf')) !== want) return send(403, 'Bad token');
      logins.delete(f.get('_csrf'));
      if (want === 'login') {
        if (f.get('user') !== USER || f.get('password') !== PASSWORD) return send(401, loginPage('Wrong user or password'));
        const sid = rnd(); sessions.set(sid, { csrf: rnd(), full: false }); lastSession = sid; code = String(randomInt(100000, 999999));
        return go('/code', { 'set-cookie': `sid=${sid}; Path=/; HttpOnly` });
      }
      if (!s || f.get('code') !== code) return send(401, codePage('Wrong code'));
      code = null; s.full = true;
      return go('/invoices', newToken());
    }
    if (key === 'GET /code' && s) return send(200, codePage());
    if (!s?.full) return url.pathname.startsWith('/api/') ? send(401, { error: 'login' }) : go('/login');
    if (key === 'GET /invoices' || key === 'GET /') return send(200, listPage());
    if (key === 'GET /api/ping') return send(200, { n: hits.length });
    if (key === 'GET /api/invoices') return send(200, { items: invoices, total: invoices.reduce((a, i) => a + i.amount, 0), at: new Date().toISOString() });
    if (key.startsWith('GET /api/filings/')) { const j = jobs.get(url.pathname.split('/').pop()); return j ? send(200, Date.now() < j.ready ? { state: 'pending' } : { state: 'done', receipt: j.receipt }) : send(404, { error: 'no such job' }); }
    if (req.headers['x-csrf-token'] !== s.csrf) return send(403, { error: 'csrf' });
    const b = JSON.parse(raw || '{}');
    if (key === 'POST /api/invoices') {
      if (!b.client || typeof b[amountKey] !== 'number') return send(422, { error: 'fields' });
      invoices.push({ client: b.client, amount: b[amountKey] }); return send(201, { ok: true }, newToken());
    }
    if (key === 'POST /api/declarations') { s.sworn = b.sworn === true; return send(201, { ok: s.sworn }, newToken()); }
    if (key === 'POST /api/filings') {
      if (variant === 'step' && !s.sworn) return send(409, { error: 'declaration needed' });
      const job = randomUUID(); jobs.set(job, { ready: Date.now() + JOB_MS, receipt: `R-${randomInt(1e6, 9e6)}` }); return send(202, { job }, newToken());
    }
    return send(404, { error: 'not found' });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`, hits, invoices,
    /** The code as the owner's phone would show it, and the session cookie: what must never be in a recording. */
    sms: () => code, sid: () => lastSession,
    stop: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}
