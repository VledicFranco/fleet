// G-STYLE: every stylesheet of the page, and of a plugin's face, takes its lines, corners and scroll bars from the web
// kit's measures (packages/web/src/kit/tokens.css; UX.md, «Surfaces and spacing»), so that one change there changes every
// screen, and no screen drifts into outlines of its own. It says what is allowed and refuses the rest. It is for who forgets,
// not for who hides: a line painted another way (a gradient, a shadow in a variable) it does not see, nor gaps and fills.
import { read } from './checkout.mjs';

const HOME = 'packages/web/src/kit/tokens.css';
const SHEET = /^packages\/[^/]+\/src\/.*\.css$/;
// A corner inside another is the outer one less the gap: `calc(var(--r-3) - 4px)`.
const CORNER = /^(0|0px|50%|100%|999px|inherit|initial|unset|var\(--(r-[1-4]|radius)\)|calc\(var\(--(r-[1-4]|radius)\) - ([\d.]+px|var\(--[\w-]+\))\))$/;
const LINE = /^(0|none|transparent|inherit|initial|unset|solid|dashed|dotted|thin|[\d.]+px|var\(--(line|line-2|box)\))$/;
const MEASURE = /^--(line|line-2|box|radius|r-[1-4])$/;
// What may have a line of a colour of its own, by its class, and why.
const OWN_LINE = {
  logo: "the mark's orbits", 'ava-rings': 'she listens', 'lys-mic': 'her moon', 'lys-mic-ring': 'she listens', 'lys-spinner': 'a spinner', 'lys-portrait': 'the ring that is her state',
  'lys-orb-dot': 'it parts the dot from her face', 'zone-tone-needs-you': "a zone's state", 'zone-tone-broken': "a zone's state", 'zone-tone-working': "a zone's state",
  'menu-items': 'a sheet that lies on glass', 'combo-list': 'a sheet that lies on glass', 'by-ai': 'words a model wrote', switch: 'its knob, pressed', arranging: 'what can be moved',
  'cal-body': "an account's hue", 'cal-open': "an account's hue", 'cal-not-known': "an account's hue", 'cal-now': 'the hour it is', 'cal-midnight': 'the next day',
};
const SPINNER = '.btn[aria-busy]::before';

/** Splits at `mark`, but not inside brackets or a string. */
function split(text, mark) {
  const parts = [''];
  let deep = 0, quote = '';
  for (const c of text) {
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(') deep++;
    else if (c === ')') deep--;
    if (!deep && !quote && mark.test(c)) parts.push('');
    else parts[parts.length - 1] += c;
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Every declaration of a sheet: its line, its selector, its name and its value. A rule inside a rule comes as `nested`. */
export function declarations(css) {
  // Without its comments and with its strings empty: what is written in one is no rule.
  const bare = css.replace(/\/\*[\s\S]*?(\*\/|$)|"(\\[\s\S]|[^"\\\n])*"|'(\\[\s\S]|[^'\\\n])*'/g, (c) => (c[0] === '/' ? c : c.slice(1, -1)).replace(/[^\n]/g, ' ').replace(/^[\s\S]*$/, (s) => (c[0] === '/' ? s : `${c[0]}${s}${c[0]}`)));
  const found = [], open = [];
  let text = '', line = 1, from = 1, deep = 0;
  const say = () => {
    const at = text.indexOf(':');
    if (at > 0 && open.length) found.push({ line: from, of: open.at(-1), name: text.slice(0, at).trim().toLowerCase(), value: text.slice(at + 1).replace(/!important/, '').trim() });
    text = '';
  };
  for (const c of bare) {
    if (c === '\n') line++;
    if (!text.trim()) from = line;
    if (c === '(') deep++;
    if (c === ')') deep--;
    if (deep || !/[{};]/.test(c)) { text += c; continue; }
    if (c === '{') {
      const of = text.trim().replace(/\s+/g, ' ');
      if (!of.startsWith('@') && open.some((o) => !o.startsWith('@'))) found.push({ line: from, of, name: 'nested', value: '' });
      open.push(of);
      text = '';
    } else { say(); if (c === '}') open.pop(); }
  }
  return found;
}

/** Pure: what is wrong with one declaration, or nothing. */
export function stray({ of, name, value }) {
  if (name === 'nested') return 'inside another rule, where this gate does not read: write it out';
  if (MEASURE.test(name)) return `a measure of the kit's again, ${name}: ${value}`;
  if (/^scrollbar-(width|color)$/.test(name) || of.includes('-scrollbar')) return 'a scroll bar of its own: the kit draws them all';
  if (/^border(-\w+)*-radius$/.test(name)) return split(value, /[\s/]/).every((v) => CORNER.test(v)) ? null : `a corner of ${value}: take --r-1 (a label), --r-2 (a field), --r-3 (a group), --r-4 (a panel) or 999px`;
  const border = /^border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?$/.test(name);
  if (!border && !/^(outline(-color)?|box-shadow)$/.test(name)) return null;
  // The ring of what has the focus is its own; every selector of the rule must be of one.
  const each = split(of, /,/);
  if (each.every((s) => /:focus|\.hearing/.test(s.replace(/:not\([^)]*\)/g, '')) || s === SPINNER || [...s.matchAll(/\.([\w-]+)/g)].some((m) => Object.hasOwn(OWN_LINE, m[1])))) return null;
  const instead = 'take --line between rows, --box around a box, --line-2 where there is no fill';
  // A shadow with no blur that is wider than its box is a line drawn another way.
  if (name === 'box-shadow') return split(value, /,/).some((s) => { const px = split(s, /\s/).filter((v) => /^-?[\d.]+(px)?$/.test(v)).map(parseFloat); return px.length === 4 && !px[2] && px[3] > 0; }) ? `a line of shadow, ${value}: ${instead}` : null;
  const parts = split(value, /\s/);
  // A width and a style alone take the colour of the words, and so does a colour that is reset.
  if (/-color$/.test(name) && parts.some((v) => /^(initial|unset)$/.test(v))) return `a line of the words' colour, ${value}: ${instead}`;
  if (parts.every((v) => LINE.test(v)) && (/-color$/.test(name) || parts.some((v) => /^(0|none|transparent|inherit|initial|unset|var)/.test(v)))) return null;
  return `a line of ${value}: ${instead}`;
}

export function gStyle(files) {
  return files.filter((f) => SHEET.test(f) && f !== HOME).flatMap((f) => declarations(read(f)).flatMap((d) => {
    const why = stray(d);
    return why ? [`${f}:${d.line} ${d.of} draws ${why}`] : [];
  }));
}

export function styleSelftest(t) {
  const found = (css) => declarations(css).filter((d) => stray(d)).length;
  for (const v of ['1px solid rgba(255, 255, 255, .2)', '1px solid white', '1px solid', '1px solid var(--text)', '1px solid currentColor', '1px solid color-mix(in srgb, red 20%, transparent)', '1px solid oklch(1 0 0)']) t(found(`.a { border: ${v}; }`) === 1, `G-STYLE refuses a line of its own: ${v}`);
  t(found('.a { border-color: #fff; } .b { border-inline: 1px solid #fff; } .c { border-inline-start-color: #fff; } .d { outline: 1px solid #fff; }') === 4, 'G-STYLE refuses a line by any name');
  t(found('.a { box-shadow: 0 0 0 1px #fff; } .b { box-shadow: 0 9px 9px #000, inset 0 0 0 1px rgba(1, 2, 3, .4); }') === 2, 'G-STYLE refuses a line drawn as a shadow');
  t(found('.logout { border: 1px solid #fff; } .a:not(:focus) { border: 1px solid #fff; } .b:focus, .c { border-color: #fff; }') === 3, 'G-STYLE reads a class whole, and each selector of a rule');
  t(found('.a { border: 1px solid #fff; &:hover { color: red; } }') === 2, 'G-STYLE reads what is before a rule inside a rule, and refuses that one');
  t(found('.a { border-radius: 13px; } .b { border-top-left-radius: 4px; }') === 2, 'G-STYLE refuses a corner that is not one of the four');
  t(found('@media (x) { .c { scrollbar-width: thin; } } .d::-webkit-scrollbar { width: 4px; }') === 2, 'G-STYLE refuses a scroll bar of its own, in a media query too');
  t(found('.a { border: 1px solid var(--box); border-radius: var(--r-2) 0 !important; border-top: 0; } .b:focus { border-color: #fff; } /* .c { border: 1px solid #fff; } */ .logo i { border: 1px solid #fff; } .d { box-shadow: 0 9px 30px -9px #000; border-radius: 0px 100%; outline: none; }') === 0, "G-STYLE accepts the kit's measures, a focus ring, a listed line, a shadow and a comment");
  t(found(`.a::before { content: '\\''; } .b { border: 1px solid #fff; } .c::before { content: '/*'; } .d { border: 1px solid #fff; }`) === 2, 'G-STYLE reads on after a quote or a comment written in a string');
  t(found(".a { background: url(it's.png); }\n.b { border: 1px solid #fff; }\n.c { content: 'x'; }") === 1, 'G-STYLE loses no more than a line to a stray quote');
  t(found('.a { border-color: unset; } .b { border-top-color: initial; }') === 2, 'G-STYLE refuses a colour that is reset to that of the words');
  t(found('.a { --box: #fff; } .b { --r-2: 13px; }') === 2, "G-STYLE refuses a measure of the kit's set again");
  t(found('.a { border-radius: calc(var(--r-3) - 4px); border: unset; } .b { border: thin dotted var(--line); }') === 0, 'G-STYLE accepts a corner less the gap, a reset and a dotted line');
  t(declarations('.a { color: red; }\n.b {\n  border: 1px solid #fff; }')[1].line === 3, 'G-STYLE names the line');
}
