// What a site looks like to a workflow (S-16), with the data left out: the controls a page offers (role, accessible
// name, where they sit), its form fields, and its endpoints with the shape of what they take and give. Two of these
// are compared as sets: no pixels, and a new invoice or another date is not a change.
import { fields } from './replica.mjs';

const CONTROLS = /^(button|link|textbox|checkbox|radio|combobox|heading|columnheader|dialog|alert)$/;
const blank = (s) => s.replace(/\d+/g, '#');
const idLike = (seg) => (/\d/.test(seg) && seg.length >= 6) || /^\d+$/.test(seg) ? ':id' : seg;

/** One page: `control <role "name">` with the landmarks above it, and `field <form action> <name> (<type>)`. */
export async function pageStructure(page) {
  const out = new Map(), path = [];
  for (const line of (await page.locator('body').ariaSnapshot()).split('\n')) {
    const m = line.match(/^(\s*)- '?([a-z]+)(?: "((?:[^"\\]|\\.)*)")?/); if (!m) continue;
    const depth = m[1].length / 2; path.length = Math.min(path.length, depth); path[depth] = m[2];
    if (CONTROLS.test(m[2])) out.set(`control ${m[2]} "${blank(m[3] ?? '')}"`, path.slice(0, depth).filter((r) => r && /banner|navigation|main|form|dialog|contentinfo/.test(r)).join('>') || 'page');
  }
  const found = await page.evaluate(() => [...document.querySelectorAll('input,select,textarea')].map((f) => `field ${f.form?.getAttribute('action') ?? f.form?.id ?? '-'} ${f.name} (${f.type})`));
  for (const f of found) out.set(f, '');
  return out;
}

const shape = (v) => (Array.isArray(v) ? `[${[...new Set(v.map(shape))].join('|')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${shape(v[k])}`).join(',')}}` : v === null ? 'null' : typeof v);

/** The endpoints of a recording: method, path with ids blanked, what was sent, the status and what came back. */
export function networkStructure(har, origin) {
  const out = new Map();
  for (const e of har.log.entries) {
    if (!e.request.url.startsWith(origin) || e.response.status <= 0) continue;
    const u = new URL(e.request.url), type = e.request.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value;
    const sent = Object.keys(fields(e.request.postData?.text, type)).sort().join(','), json = e.response.content.mimeType?.includes('json');
    let got = 'html'; if (json) try { got = shape(JSON.parse(e.response.content.text)); } catch { got = 'bad json'; }
    const q = [...u.searchParams.keys()].sort().join(',');
    out.set(`endpoint ${e.request.method} ${u.pathname.split('/').map(idLike).join('/')}${q ? `?${q}` : ''} {${sent}} -> ${e.response.status} ${got}`, '');
  }
  return out;
}

/** What changed between two structures, in words. */
export function compare(was, now) {
  const out = [];
  for (const [k, at] of was) if (!now.has(k)) out.push(`gone   ${k}`); else if (now.get(k) !== at) out.push(`moved  ${k}: ${at} -> ${now.get(k)}`);
  for (const k of now.keys()) if (!was.has(k)) out.push(`new    ${k}`);
  return out;
}
