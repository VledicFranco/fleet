// What makes a small bar of glass look liquid: at its rim what is behind it bends, as through the edge of a lens. An SVG
// displacement filter drawn to the element's own size, given to glass.css as `--lens`. Only Chromium bends a backdrop:
// Safari takes such a filter and then draws no glass at all, so any other browser keeps the blur and the bright edge.
const SVG = 'http://www.w3.org/2000/svg';
/** How far in from its edge the glass bends, and by how much, in pixels. */
const RIM = 13, BEND = 46;

const bends = (): boolean => !!(navigator as { userAgentData?: { brands: Array<{ brand: string }> } }).userAgentData?.brands.some((b) => b.brand === 'Chromium');

/** The displacement as a picture: red says how far to look sideways, blue how far up or down; grey, the flat middle, not at all. */
export function lensMap(w: number, h: number, radius: number): string {
  const inner = Math.max(0, Math.min(radius, w / 2, h / 2) - RIM / 2);
  return `<svg xmlns="${SVG}" width="${w}" height="${h}"><defs><linearGradient id="x"><stop stop-color="#f00"/><stop offset="1" stop-color="#000"/></linearGradient>`
    + `<linearGradient id="y" x2="0" y2="1"><stop stop-color="#00f"/><stop offset="1" stop-color="#000"/></linearGradient><filter id="b"><feGaussianBlur stdDeviation="${RIM / 3}"/></filter></defs>`
    + `<rect width="${w}" height="${h}"/><rect width="${w}" height="${h}" fill="url(#x)"/><rect width="${w}" height="${h}" fill="url(#y)" style="mix-blend-mode:screen"/>`
    + `<rect x="${RIM}" y="${RIM}" width="${Math.max(0, w - 2 * RIM)}" height="${Math.max(0, h - 2 * RIM)}" rx="${inner}" fill="#800080" filter="url(#b)"/></svg>`;
}

let watcher: ResizeObserver | null = null;
let sheet: SVGSVGElement | null = null;
let made = 0;
const filters = new WeakMap<Element, SVGFilterElement>();

const node = <K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

function fit(el: HTMLElement): void {
  const w = el.offsetWidth, h = el.offsetHeight;
  filters.get(el)?.remove();
  filters.delete(el);
  // Gone from the page, or not shown.
  if (!w || !h) { el.style.removeProperty('--lens'); return; }
  if (!sheet) { sheet = node('svg', { width: '0', height: '0', 'aria-hidden': 'true', style: 'position:absolute' }); document.body.append(sheet); }
  // A new id each time: a browser may keep what it drew for an old one.
  const id = `lens-${++made}`;
  const filter = node('filter', { id, x: '0', y: '0', width: String(w), height: String(h), filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  filter.append(
    node('feImage', { href: `data:image/svg+xml,${encodeURIComponent(lensMap(w, h, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0))}`, x: '0', y: '0', width: String(w), height: String(h), result: 'map' }),
    node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: String(BEND), xChannelSelector: 'R', yChannelSelector: 'B' }),
  );
  sheet.append(filter);
  filters.set(el, filter);
  el.style.setProperty('--lens', `url(#${id})`);
}

/** A `ref` for a small bar of glass: its rim bends what is behind it, at whatever size it takes. */
export function lens(el: HTMLElement | null): void {
  if (!el || !bends()) return;
  watcher ??= new ResizeObserver((entries) => { for (const e of entries) fit(e.target as HTMLElement); });
  watcher.observe(el);
}
