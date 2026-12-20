// Reads every module specifier a source file depends on, with TypeScript's own parser: static imports and
// re-exports (type-only ones too: they are coupling), side-effect imports, dynamic `import()`, `require()` and
// `import.meta.resolve()`, a function made by `createRequire` under any name, and a file a module names relative to
// itself (`new URL('…', import.meta.url)`, kind 'url': a path to run or read, not an import). A dynamic import or
// resolve whose argument is not one string literal cannot be read, so it is reported as such: what it loads is
// invisible to the architecture check.
import { createRequire } from 'node:module';
import path from 'node:path';
import { ROOT } from './checkout.mjs';

const require = createRequire(path.join(ROOT, 'package.json'));
let ts;
export function typescript() {
  if (!ts) ts = require('typescript');
  return ts;
}

export const KIND = { '.ts': 'TS', '.mts': 'TS', '.cts': 'TS', '.tsx': 'TSX', '.js': 'JS', '.mjs': 'JS', '.cjs': 'JS', '.jsx': 'JSX' };

/**
 * @returns {{ imports: Array<{ spec: string, line: number, typeOnly: boolean, kind?: 'url' }>, unreadable: Array<{ line: number, what: string }> }}
 */
export function readImports(rel, text) {
  const t = typescript();
  const kind = t.ScriptKind[KIND[path.extname(rel)] ?? 'TS'];
  const sf = t.createSourceFile(rel, text, t.ScriptTarget.Latest, true, kind);
  const imports = [];
  const unreadable = [];
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const literal = (node) => node && (t.isStringLiteral(node) || t.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
  const isMetaUrl = (n) => n && t.isPropertyAccessExpression(n) && n.name.text === 'url' && t.isMetaProperty(n.expression);
  // Names bound to createRequire(...), however they are called: `const req = createRequire(…)`, `r = createRequire(…)`,
  // and createRequire imported under another name (`import { createRequire as mk } from 'node:module'`).
  const makers = new Set(['createRequire']);
  const requires = new Set(['require']);
  const isMaker = (c) => (t.isIdentifier(c) && makers.has(c.text)) || (t.isPropertyAccessExpression(c) && c.name.text === 'createRequire');
  const findMakers = (node) => {
    if (t.isImportSpecifier(node) && (node.propertyName ?? node.name).text === 'createRequire') makers.add(node.name.text);
    t.forEachChild(node, findMakers);
  };
  const findRequires = (node) => {
    if (t.isVariableDeclaration(node) && t.isIdentifier(node.name) && node.initializer && t.isCallExpression(node.initializer) && isMaker(node.initializer.expression)) requires.add(node.name.text);
    if (t.isBinaryExpression(node) && node.operatorToken.kind === t.SyntaxKind.EqualsToken && t.isIdentifier(node.left) && t.isCallExpression(node.right) && isMaker(node.right.expression)) requires.add(node.left.text);
    t.forEachChild(node, findRequires);
  };
  findMakers(sf);
  findRequires(sf);
  const isUrl = (e) => (t.isIdentifier(e) && e.text === 'URL') || (t.isPropertyAccessExpression(e) && e.name.text === 'URL');
  const visit = (node) => {
    if ((t.isImportDeclaration(node) || t.isExportDeclaration(node)) && node.moduleSpecifier) {
      const typeOnly = t.isImportDeclaration(node) ? Boolean(node.importClause?.isTypeOnly) : Boolean(node.isTypeOnly);
      imports.push({ spec: literal(node.moduleSpecifier), line: lineOf(node), typeOnly });
    } else if (t.isImportEqualsDeclaration(node) && t.isExternalModuleReference(node.moduleReference)) {
      imports.push({ spec: literal(node.moduleReference.expression), line: lineOf(node), typeOnly: node.isTypeOnly });
    } else if (t.isImportTypeNode(node)) {
      const lit = node.argument && t.isLiteralTypeNode(node.argument) ? literal(node.argument.literal) : null;
      if (lit) imports.push({ spec: lit, line: lineOf(node), typeOnly: true });
    } else if (t.isCallExpression(node)) {
      const callee = node.expression;
      const isDynamic = callee.kind === t.SyntaxKind.ImportKeyword;
      const isRequire = t.isIdentifier(callee) && requires.has(callee.text);
      const isResolve = t.isPropertyAccessExpression(callee) && callee.name.text === 'resolve' && t.isMetaProperty(callee.expression) && callee.expression.keywordToken === t.SyntaxKind.ImportKeyword;
      if (isDynamic || isRequire || isResolve) {
        const spec = literal(node.arguments[0]);
        const what = isDynamic ? 'import()' : isRequire ? 'require()' : 'import.meta.resolve()';
        if (spec === null) unreadable.push({ line: lineOf(node), what });
        else imports.push({ spec, line: lineOf(node), typeOnly: false });
      }
    }
    else if (t.isNewExpression(node) && isUrl(node.expression) && node.arguments?.length === 2 && isMetaUrl(node.arguments[1])) {
      const spec = literal(node.arguments[0]);
      // A computed one is a path the code reads (a test's fixture), not something it loads: only literals are checked.
      if (spec !== null && spec.startsWith('.')) imports.push({ spec, line: lineOf(node), typeOnly: false, kind: 'url' });
    }
    t.forEachChild(node, visit);
  };
  visit(sf);
  return { imports: imports.filter((i) => i.spec !== null), unreadable };
}

/** The leading comment of a file (after a shebang), or '' when the file does not open with one. */
export function headerComment(text) {
  const body = text.replace(/^#!.*\n/, '').replace(/^﻿/, '');
  const m = /^\s*(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(body);
  return m ? m[1] : '';
}

/** Self-tests: `t(condition, what it proves)`. */
export function importsSelftest(t) {
  const src = [
    "import type { A } from '@fleet/protocol';",
    "import x, { y } from './a.ts';",
    "export * from './b.ts';",
    "export type { C } from './c.ts';",
    "const m = await import('./d.ts');",
    "const s = `from 'nope'`; // from 'comment'",
    "/* import q from 'blocked' */",
    "const r = import.meta.resolve('@fleet/mcp/main');",
    "import './side.css';",
    "const dyn = await import(name);",
    "type T = import('./e.ts').E;",
  ].join('\n');
  const { imports, unreadable } = readImports('x.ts', src);
  const specs = imports.map((i) => i.spec);
  t(JSON.stringify(specs) === JSON.stringify(['@fleet/protocol', './a.ts', './b.ts', './c.ts', './d.ts', '@fleet/mcp/main', './side.css', './e.ts']), `imports: reads every static, dynamic, type and resolve specifier and nothing in strings or comments (got ${specs.join(',')})`);
  t(imports[0].typeOnly && !imports[1].typeOnly && imports[3].typeOnly, 'imports: marks type-only imports and re-exports');
  t(unreadable.length === 1 && unreadable[0].what === 'import()' && unreadable[0].line === 10, 'imports: reports a dynamic import whose argument is not a literal');
  const tsx = readImports('x.tsx', "import { App } from './app/index.ts';\nexport const v = <App a={'from \\'x\\''} />;\n");
  t(tsx.imports.length === 1 && tsx.imports[0].spec === './app/index.ts', 'imports: reads TSX without mistaking JSX text for imports');
  const more = readImports('y.ts', "import { createRequire } from 'node:module';\nconst req = createRequire(import.meta.url);\nconst x = req('react');\nconst bin = new URL('../bin/run.mjs', import.meta.url);\nconst page = new URL('https://example.com/a');\n");
  const aliased = readImports('z.ts', "import { createRequire as mk } from 'node:module';\nimport * as url from 'node:url';\nconst r = mk(import.meta.url);\nr('react');\nlet q;\nq = mk(import.meta.url);\nq('zod');\nconst f = new url.URL('../x/a.ts', import.meta.url);\n");
  t(['react', 'zod'].every((n) => aliased.imports.some((i) => i.spec === n)) && aliased.imports.some((i) => i.spec === '../x/a.ts' && i.kind === 'url'), 'imports: sees createRequire under another name, assigned later, and new url.URL');
  t(more.imports.some((i) => i.spec === 'react') && more.imports.some((i) => i.spec === '../bin/run.mjs' && i.kind === 'url') && !more.imports.some((i) => /example/.test(i.spec)), 'imports: reads a renamed createRequire and a file named by new URL(…, import.meta.url), not a plain URL');
  t(headerComment('#!/usr/bin/env node\n// What it is.\nimport x from "y";') === '// What it is.', 'imports: finds the header comment after a shebang');
  t(headerComment('import x from "y";\n// late') === '', 'imports: a file that opens with code has no header');
}
