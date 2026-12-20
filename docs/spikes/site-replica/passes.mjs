// The same task done two ways (S-16): through the page, as a person would, and over the network API with no browser.
// Both take the site's address and their inputs as arguments, so they run unchanged on the real site or on a replica.

/** Runs each step even after one fails, so a replay shows everything that breaks and not only the first thing. */
export async function pagePass(page, url, i, onStep = async () => {}) {
  const out = [], opts = { timeout: 4000 };
  const step = async (name, fn) => {
    const t = performance.now();
    let error = null, note = null;
    try { note = (await fn()) ?? null; } catch (e) {
      const saw = await page.evaluate(() => `${location.pathname}, ${document.querySelectorAll('tbody tr').length} rows, status "${document.querySelector('[role=status]')?.textContent ?? ''}"`).catch(() => 'nothing');
      error = `${/Timeout/.test(e.message) ? 'waited 4 s' : e.message.split('\n')[0].slice(0, 60)}; the page shows ${saw}`;
    }
    out.push({ name, ok: !error, ms: Math.round(performance.now() - t), note, error });
    await onStep(name, page);
  };
  const heading = (name) => page.getByRole('heading', { name }).waitFor(opts);
  const rows = async (n) => { await page.locator('tbody tr').nth(n - 1).waitFor(opts); const c = await page.locator('tbody tr').count(); if (c !== n) throw new Error(`${c} rows, expected ${n}`); };
  await step('open', async () => { await page.goto(url + '/invoices', opts); await heading('Sign in'); });
  await step('login', async () => {
    await page.getByLabel('User').fill(i.user, opts); await page.getByLabel('Password').fill(i.password, opts);
    await page.getByRole('button', { name: 'Sign in' }).click(opts); await heading('Confirm code');
  });
  await step('code', async () => { await page.getByLabel('One-time code').fill(i.code(), opts); await page.getByRole('button', { name: 'Confirm code' }).click(opts); await heading('Invoices'); });
  await step('session cookie', async () => { if (!(await page.context().cookies()).some((c) => c.name === 'sid')) throw new Error('no sid cookie in the browser'); });
  await step('list before', () => rows(2));
  if (i.readOnly) return out;
  await step('add', async () => {
    await page.getByLabel('Client').fill(i.client, opts); await page.getByLabel('Amount').fill(String(i.amount), opts);
    await page.getByRole('button', { name: 'Add invoice' }).click(opts); await page.getByRole('status').filter({ hasText: 'Added' }).waitFor(opts);
  });
  await step('list after', async () => { await rows(3); return `total ${await page.locator('#total').textContent()}`; });
  await step('file', async () => {
    await page.getByRole('button', { name: 'File return' }).click(opts);
    const done = page.getByRole('status').filter({ hasText: 'Filed, receipt' }); await done.waitFor(opts); return (await done.textContent()).replace(/\d/g, '#');
  });
  return out;
}

/** The same task with `fetch`: it keeps its own cookies and follows the tokens by hand. Throws at the first surprise. */
export async function apiPass(url, i) {
  const jar = new Map(); let requests = 0;
  const call = async (method, path, body, type) => {
    requests++;
    const r = await fetch(url + path, { method, redirect: 'manual', body, headers: { cookie: [...jar].map((c) => c.join('=')).join('; '), ...(type ? { 'content-type': type, 'x-csrf-token': jar.get('xsrf') ?? '' } : {}) } });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar.set(k, v); }
    const text = await r.text();
    if (r.status >= 400) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 60)}`);
    return text;
  };
  const form = (o) => new URLSearchParams(o).toString(), FORM = 'application/x-www-form-urlencoded', JSON_ = 'application/json';
  const csrf = (html) => html.match(/name="_csrf" value="(\w+)"/)[1];
  await call('POST', '/login', form({ _csrf: csrf(await call('GET', '/login')), user: i.user, password: i.password }), FORM);
  await call('POST', '/code', form({ _csrf: csrf(await call('GET', '/code')), code: i.code() }), FORM);
  await call('POST', '/api/invoices', JSON.stringify({ client: i.client, amount: i.amount, nonce: crypto.randomUUID() }), JSON_);
  const list = JSON.parse(await call('GET', '/api/invoices'));
  const { job } = JSON.parse(await call('POST', '/api/filings', JSON.stringify({ period: '2026-11' }), JSON_));
  let s;
  for (let n = 0; n < 20; n++) {
    s = JSON.parse(await call('GET', `/api/filings/${job}`));
    if (s.state === 'done') return { requests, rows: list.items.length, total: list.total, receipt: s.receipt.replace(/\d/g, '#') };
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the filing never finished; its state is "${s.state}"`);
}
