// Unit tests for what is taken out of a removed session's worktree: only what its browser server named by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OWN_DIR, ownFile, removeOwnFiles } from './own-files.ts';

const PAGE = 'page-2026-01-02T03-04-05-678Z.yml', CONSOLE = 'console-2026-01-02T03-04-05-678Z.log';
const folder = (files: Record<string, string>) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-own-'));
  fs.mkdirSync(path.join(cwd, OWN_DIR));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, OWN_DIR, name), text);
  return cwd;
};

test('ADR-040: the pages and console lines a session\'s browser server wrote by itself go with its worktree, and the folder with them; nothing else of the working folder is touched', () => {
  const cwd = folder({ '.gitignore': '*\n', [PAGE]: '- text: a page', [CONSOLE]: 'a line' });
  fs.writeFileSync(path.join(cwd, 'notes.md'), 'kept');
  try {
    removeOwnFiles(cwd);
    assert.deepEqual(fs.readdirSync(cwd), ['notes.md']);
    removeOwnFiles(cwd); // again, and where there is none: nothing
    assert.deepEqual(fs.readdirSync(cwd), ['notes.md']);
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test('ADR-040: a download, a screenshot or a file the agent named stays where it is, with the folder and its .gitignore: the worktree is then kept for it, as for any file git ignores', () => {
  for (const kept of ['statement.pdf', 'page-2026-01-02T03-04-05-678Z.png', 'page-1.yml', 'console.log', 'download-2026-01-02T03-04-05-678Z.bin']) {
    assert.equal(ownFile(kept), false, kept);
    const cwd = folder({ '.gitignore': '*\n', [PAGE]: '- text: a page', [kept]: 'the owner asked for this' });
    try {
      removeOwnFiles(cwd);
      assert.deepEqual(fs.readdirSync(path.join(cwd, OWN_DIR)).sort(), ['.gitignore', kept].sort(), kept);
      assert.equal(fs.readFileSync(path.join(cwd, OWN_DIR, kept), 'utf8'), 'the owner asked for this');
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  }
  assert.ok(ownFile(PAGE) && ownFile(CONSOLE));
  assert.equal(ownFile(PAGE.toUpperCase()), false, 'spelled as the server spells it');
});

test('ADR-040: a .gitignore that is not the server\'s own, a folder under one of its names, and a link in place of its folder are left alone', () => {
  const theirs = folder({ '.gitignore': 'secrets\n', [PAGE]: 'x' });
  const nested = folder({ '.gitignore': '*\n' });
  fs.mkdirSync(path.join(nested, OWN_DIR, PAGE));
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-own-target-'));
  fs.writeFileSync(path.join(target, PAGE), 'not in this working folder');
  const linked = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-own-link-'));
  try {
    removeOwnFiles(theirs);
    assert.deepEqual(fs.readdirSync(path.join(theirs, OWN_DIR)), ['.gitignore'], 'the page goes, somebody\'s .gitignore and its folder stay');
    removeOwnFiles(nested);
    assert.deepEqual(fs.readdirSync(path.join(nested, OWN_DIR)).sort(), ['.gitignore', PAGE].sort());
    fs.symlinkSync(target, path.join(linked, OWN_DIR), 'junction');
    removeOwnFiles(linked);
    assert.deepEqual(fs.readdirSync(target), [PAGE], 'nothing is deleted through a link');
  } finally { for (const d of [theirs, nested, linked, target]) fs.rmSync(d, { recursive: true, force: true }); }
});
