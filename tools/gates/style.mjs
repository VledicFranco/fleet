// G-STYLE: every stylesheet of the page, and of a plugin's face, takes its lines, corners and scroll bars from the web
// kit's measures (packages/web/src/kit/tokens.css; UX.md, «Surfaces and spacing»), so that one change there changes every
// screen, and no screen drifts into outlines and gaps of its own.
import { read } from './checkout.mjs';

const HOME = 'packages/web/src/kit/tokens.css';
const SHEET = /^packages\/[^/]+\/src\/.*\.css$/;
const CORNER = /^(0|50%|999px|inherit|var\(--(r-[1-4]|radius)\))$/;
// Lines with a colour of their own: Lysica's rings and spinner, the mark's orbits, the hint of a state around a zone, and
// the edge of a menu that lies on glass.
const OWN_LINE = ['.ava-rings', '.lys-mic', '.lys-spinner', '.logo', '.zone-tone-', '.menu-items'];

/** Every declaration of a sheet: its selector, its name and its value. */
export function declarations(css) {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  return [...bare.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap((m) => m[2].split(/;(?![^(]*\))/).filter((d) => d.includes(':')).map((d) => ({
    line: bare.slice(0, m.index + m[0].length - m[2].length - 1).split('\n').length, of: m[1].trim(), name: d.slice(0, d.indexOf(':')).trim(), value: d.slice(d.indexOf(':') + 1).trim(),
  })));
}

/** Pure: what is wrong with one declaration, or nothing. */
export function stray({ of, name, value }) {
  if (/^scrollbar-(width|color)$/.test(name) || of.includes('-scrollbar')) return 'a scroll bar of its own: the kit draws them all';
  if (/^border(-\w+)*-radius$/.test(name)) return value.split(/\s+/).every((v) => CORNER.test(v)) ? null : `a corner of ${value}: take --r-1 (a label), --r-2 (a field), --r-3 (a group), --r-4 (a panel) or 999px`;
  if (!/^border(-(top|right|bottom|left))?(-color)?$/.test(name) || /:focus|\.hearing/.test(of) || OWN_LINE.some((s) => of.includes(s))) return null;
  return /rgba?\(|hsla?\(|#[0-9a-f]{3}/i.test(value) ? `a line of ${value}: take --line between rows, --box around a box, --line-2 where there is no fill` : null;
}

export function gStyle(files) {
  return files.filter((f) => SHEET.test(f) && f !== HOME).flatMap((f) => declarations(read(f)).flatMap((d) => {
    const why = stray(d);
    return why ? [`${f}:${d.line} ${d.of} draws ${why}`] : [];
  }));
}

export function styleSelftest(t) {
  const found = (css) => declarations(css).filter((d) => stray(d)).length;
  t(found('.a { border: 1px solid rgba(255, 255, 255, .2); }') === 1 && found('.a { border-color: #fff; }') === 1, 'G-STYLE refuses a line of a colour of its own');
  t(found('.a { border-radius: 13px; } .b { border-top-left-radius: 4px; }') === 2, 'G-STYLE refuses a corner that is not one of the four');
  t(found('@media (x) { .c { scrollbar-width: thin; } } .d::-webkit-scrollbar { width: 4px; }') === 2, 'G-STYLE refuses a scroll bar of its own, in a media query too');
  t(found('.a { border: 1px solid var(--box); border-radius: var(--r-2) 0; } .b:focus { border-color: #fff; } /* .c { border: 1px solid #fff; } */') === 0, "G-STYLE accepts the kit's measures, a focus ring and a comment");
  t(declarations('.a { color: red; }\n.b {\n  border: 1px solid #fff; }')[1].line === 2, 'G-STYLE names the line of the rule');
}
