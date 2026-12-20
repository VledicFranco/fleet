// What a source file reaches for without importing it, read with TypeScript's own parser: the runtime's names it uses
// (`fetch`, `process.env`, `window.open`), the attributes and properties it writes (`href=`, `{ src: x }`,
// `el.innerHTML += x`, `el.setAttribute('src', x)`), the methods it calls and the text of its strings. A comment, a type,
// and a name the file declares itself are none of these.
import path from 'node:path';
import { KIND, typescript } from './imports.mjs';

/** The runtime's object under its other names: `window.fetch` is `fetch`, and a page that is in no frame is its own `top`. */
const ITSELF = new Set(['globalThis', 'global', 'window', 'self', 'top', 'parent', 'frames']);

/**
 * `of` holds the names to look for: `fetch`, `document.cookie` for one thing of a name, `globalThis` for the runtime's
 * object handed on whole, when nobody can read what of it is used. A write in a tag says which (`on`).
 * @returns {{ names: Array<{ name: string, line: number }>, writes: Array<{ name: string, on?: string, line: number }>, calls: Array<{ name: string, line: number }>, strings: Array<{ text: string, line: number }> }}
 */
export function readUses(rel, text, of) {
  const t = typescript();
  const sf = t.createSourceFile(rel, text, t.ScriptTarget.Latest, true, t.ScriptKind[KIND[path.extname(rel)] ?? 'TS']);
  const roots = new Set([...ITSELF, ...[...of].map((n) => n.split('.')[0])]);
  const out = { names: [], writes: [], calls: [], strings: [] };
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const literal = (n) => (n && t.isStringLiteralLike(n) ? n.text : null);
  const named = (n) => (!n ? null : t.isIdentifier(n) ? n.text : t.isJsxNamespacedName(n) ? n.name.text : t.isComputedPropertyName(n) ? literal(n.expression) : literal(n));

  // Only a file that uses one of the names needs its scopes worked out.
  let checker = null;
  const declared = (id) => {
    checker ??= t.createProgram([rel], { noLib: true, noResolve: true, allowJs: true, jsx: t.JsxEmit.Preserve }, {
      getSourceFile: (f) => (f === rel ? sf : undefined), getDefaultLibFileName: () => '', writeFile: () => undefined, getCurrentDirectory: () => '',
      getCanonicalFileName: (f) => f, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n', fileExists: (f) => f === rel, readFile: () => undefined,
    }).getTypeChecker();
    const symbol = t.isShorthandPropertyAssignment(id.parent) ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id);
    // `declare const fetch` says what the runtime has; it makes nothing.
    return Boolean(symbol?.declarations?.some((d) => !(t.getCombinedModifierFlags(d) & t.ModifierFlags.Ambient)));
  };
  /** Is it the value of that name, and not what something else is called? */
  const isValue = (id) => {
    const p = id.parent;
    return t.isShorthandPropertyAssignment(p) ? p.name === id : p.name !== id && p.propertyName !== id && p.label !== id;
  };
  const compares = new Set(['InKeyword', 'EqualsEqualsToken', 'EqualsEqualsEqualsToken', 'ExclamationEqualsToken', 'ExclamationEqualsEqualsToken'].map((k) => t.SyntaxKind[k]));
  /** The names after it: `a.b?.c`, `a['b']`, `(a as X).b` and `const { b } = a`, as far as they can be read; none: it is handed on. */
  const after = (node) => {
    let n = node;
    while (t.isParenthesizedExpression(n.parent) || t.isNonNullExpression(n.parent) || t.isAssertionExpression(n.parent) || t.isSatisfiesExpression(n.parent)) n = n.parent;
    const p = n.parent;
    const next = t.isPropertyAccessExpression(p) ? p.name.text : t.isElementAccessExpression(p) && p.expression === n ? literal(p.argumentExpression) : null;
    if (next !== null) return after(p).map((rest) => [next, ...rest]);
    if (t.isVariableDeclaration(p) && p.initializer === n && t.isObjectBindingPattern(p.name)) return p.name.elements.map((e) => (e.dotDotDotToken ? [] : [named(e.propertyName ?? e.name)].filter(Boolean)));
    if (t.isTypeOfExpression(p) || (t.isBinaryExpression(p) && compares.has(p.operatorToken.kind))) return [['(asked about)']];
    return [[]];
  };

  const visit = (node) => {
    if (t.isPartOfTypeNode(node)) return;
    if (t.isIdentifier(node) && roots.has(node.text) && isValue(node) && !declared(node)) {
      for (const rest of after(node)) {
        const all = [node.text, ...rest];
        while (all.length > 1 && ITSELF.has(all[0])) all.shift();
        const name = [ITSELF.has(all[0]) ? 'globalThis' : all[0], all.slice(0, 2).join('.')].find((n) => of.has(n));
        if (name) out.names.push({ name, line: lineOf(node) });
      }
    }
    const write = (name, on) => { if (name) out.writes.push({ name, ...(on ? { on } : {}), line: lineOf(node) }); };
    if (t.isJsxAttribute(node)) write(named(node.name), node.parent.parent.tagName.getText(sf));
    if (t.isPropertyAssignment(node) || t.isShorthandPropertyAssignment(node)) write(named(node.name));
    if (t.isBinaryExpression(node) && t.isAssignmentOperator(node.operatorToken.kind)) {
      if (t.isPropertyAccessExpression(node.left)) write(node.left.name.text);
      if (t.isElementAccessExpression(node.left)) write(literal(node.left.argumentExpression));
    }
    if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      out.calls.push({ name, line: lineOf(node) });
      // The name may come after a namespace's address, and with its short name: setAttributeNS(space, 'xlink:href', x).
      if (name === 'setAttribute' || name === 'setAttributeNS') write(literal(node.arguments[name === 'setAttribute' ? 0 : 1])?.split(':').pop());
    }
    if (t.isStringLiteralLike(node) || t.isTemplateHead(node) || t.isTemplateMiddleOrTemplateTail(node)) out.strings.push({ text: node.text, line: lineOf(node) });
    t.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

export function usesSelftest(t) {
  const of = new Set(['fetch', 'open', 'process', 'document.cookie', 'globalThis']);
  const names = (code, rel = 'x.ts') => readUses(rel, code, of).names.map((n) => `${n.name}:${n.line}`).join(' ');
  t(names('export const a = 1;\nvoid fetch("x"); const f = fetch; const o = { fetch };') === 'fetch:2 fetch:2 fetch:2', 'uses: sees a name of the runtime called, passed on and put in an object');
  t(names('window.open(u); globalThis.fetch(u); (globalThis as any).fetch(u); (<any>global).fetch(u); window["open"](u); self.window?.open(u); window.parent.open(u); frames.open(u);') === 'open:1 fetch:1 fetch:1 fetch:1 open:1 open:1 open:1 open:1', 'uses: sees it through each name of the runtime\'s object, a cast or a quoted name');
  t(names('const w = window; f(globalThis); globalThis[name](); ({ fetch: f } = globalThis); const { open, ...rest } = window;') === 'globalThis:1 globalThis:1 globalThis:1 globalThis:1 open:1 globalThis:1', 'uses: sees the runtime\'s object handed on whole');
  t(names("if (typeof window === 'undefined' || 'x' in window || e.source === window) f(window.innerWidth);") === '', 'uses: asking about it is not handing it on');
  t(names('const { cookie } = document; const { open: go } = window; document.title = "x";') === 'document.cookie:1 open:1', 'uses: sees one taken out of its object, and only the part it was asked for');
  t(names('const v = `${process.env.A}`;') === 'process:1', 'uses: reads inside a template');
  t(names('// fetch(x)\nconst s = "fetch(x)"; ctx.fetch(x); type F = typeof fetch; interface A { open: string } const q = /\'/; ') === '', 'uses: a comment, a string, a type and another object\'s property are not uses');
  t(names('export function a(fetch) { fetch(1); const [open] = use(); open(); }\nexport const b = () => fetch(2);') === 'fetch:2', 'uses: a name the file declares is its own, where it declares it and only there');
  t(names('interface A extends process {} class B implements process {} open: for (;;) break open;') === '' && names('class A extends process {}') === 'process:1', 'uses: what a type extends is a type, what a class extends is used, and a label is neither');
  t(names('declare const fetch: (u: string) => void;\nfetch(u);') === 'fetch:2', 'uses: one it only declares to exist is the runtime\'s');
  t(names("const s = x.replace(/'/g, ''); fetch(s);") === 'fetch:1', 'uses: a quote inside a pattern hides nothing after it');
  t(names("export const A = () => <p>Don't <b>{fetch(1)}</b></p>;", 'x.tsx') === 'fetch:1', 'uses: an apostrophe in a page\'s words hides nothing after it');
  const w = readUses('x.tsx', 'const a = <a href={x} xlink:href="u" title={t.href}>{`https://${h}/y`}</a>; e.innerHTML = q; f({ src: 1, "srcDoc": 2, poster }); if (z.src === 1) z.src; e.alt += q; e["id"] ??= q;', of);
  t('a.href a.href a.title innerHTML src srcDoc poster alt id' === w.writes.map((x) => [x.on, x.name].filter(Boolean).join('.')).join(' '), `uses: lists what is written and in which tag, and not what is read (got ${w.writes.map((x) => x.name)})`);
  const c = readUses('x.ts', "e.setAttribute('src', q); e.setAttributeNS(n, 'xlink:href', q); e.append(q);", of);
  t(c.writes.map((x) => x.name).join() === 'src,href' && c.calls.map((x) => x.name).join() === 'setAttribute,setAttributeNS,append', 'uses: lists the methods called, and the attribute one of them writes');
  t(w.strings.map((s) => s.text).join('|') === 'u|https://|/y|srcDoc|id', `uses: lists the text of strings and templates (got ${w.strings.map((s) => s.text).join('|')})`);
}
