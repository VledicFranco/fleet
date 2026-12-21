// The tool in a real repository of its own: which branches count as work somebody may have begun.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { tempRepo } from '../hooks/temp-repo.testkit.mjs';
import { begunOn } from './model.mjs';
import { world } from './world.testkit.mjs';

test('live branches: unmerged or checked out elsewhere, of the last two weeks; not yours, not a deleted folder', async (t) => {
  const { dir, g, done } = tempRepo();
  t.after(done);
  fs.cpSync(path.join(import.meta.dirname, '..'), path.join(dir, 'tools'), { recursive: true });
  const copy = (file) => import(pathToFileURL(path.join(dir, 'tools/roadmap', file)).href);
  const { liveBranches } = await copy('branches.mjs');
  const commit = (ref) => g('update-ref', ref, g('commit-tree', '-p', 'main', '-m', ref, 'main^{tree}').trim());
  commit('refs/heads/h9-cards');
  assert.deepEqual(liveBranches(), ['h9-cards'], 'and with no origin/main, every recent branch is named');

  g('update-ref', 'refs/remotes/origin/main', 'main');
  commit('refs/remotes/origin/claude/n7-tree');
  commit('refs/remotes/origin/h9-cards');
  g('branch', 'a1-merged', 'main');
  g('worktree', 'add', '-q', '-b', 'a3-just-begun', path.join(dir, 'trees/a3'));
  g('worktree', 'add', '-q', '-b', 'o1-folder-gone', path.join(dir, 'trees/o1'));
  fs.rmSync(path.join(dir, 'trees/o1'), { recursive: true });
  const all = ['a3-just-begun', 'claude/n7-tree', 'h9-cards'];
  const inDays = (n) => liveBranches(Date.now() / 1000 + n * 86400).sort();
  assert.deepEqual(liveBranches().sort(), all);
  assert.deepEqual([inDays(13), inDays(15)], [all, []], 'given up after two weeks, worktree or not');
  const made = (days) => fs.utimesSync(path.join(dir, 'trees/a3/.git'), new Date(), new Date(Date.now() + days * 864e5));
  made(-20);
  assert.deepEqual(liveBranches().sort(), all, 'an old worktree with a commit of today');
  made(10);
  assert.deepEqual(inDays(15), ['a3-just-begun'], 'a worktree made lately from an old commit');
  g('switch', '-q', 'h9-cards');
  assert.deepEqual(liveBranches().sort(), all.slice(0, 2), 'the one you are on is yours');
  g('switch', '-q', '--detach');
  assert.deepEqual(liveBranches().sort(), all);

  const said = [];
  const { main } = await copy('roadmap.mjs');
  main(['ready'], { hub: world().hub, say: (l) => said.push(l) });
  assert.match(said.join('\n'), /Perhaps begun[^\n]*\n {4}#2 H-9[^\n]* on h9-cards$/m, 'the command reads the real branches unless told otherwise');

  fs.writeFileSync(path.join(dir, '.git/HEAD'), 'broken');
  assert.throws(() => liveBranches(), /cannot read this clone's branches/, 'never «nobody began it» because git failed');
  main(['list'], { hub: world().hub, say: () => {} });
});

test('a scratch repository is its own, even when git runs the tests for a clone', (t) => {
  const clone = tempRepo();
  t.after(clone.done);
  process.env.GIT_DIR = path.join(clone.dir, '.git');
  const scratch = tempRepo();
  t.after(scratch.done);
  scratch.g('branch', 'h9-cards');
  assert.equal(clone.g('branch', '--list', 'h9-cards'), '');
});

test('a branch is named after a task by its ID as a word of its own, any of the IDs its title carries', () => {
  const on = (title, ...branches) => begunOn({ title }, branches);
  assert.deepEqual(on('H-9: cards', 'h9', 'x/H-9', 'h9_page', 'a+h9.b', 'h91', 'ah9', 'h-19', 'h/9'), ['h9', 'x/H-9', 'h9_page', 'a+h9.b']);
  assert.deepEqual(on('V-6, V-7, O-9: live', 'v7-live', 'o9', 'v8'), ['v7-live', 'o9']);
  assert.deepEqual(on('no ID here', 'h9'), []);
});

test('a retry ending («-r2», «-r4-r2», «-r4-1») names a new attempt at the same work, never task R-2', () => {
  const on = (title, ...branches) => begunOn({ title }, branches);
  assert.deepEqual(on('R-2: a home', 'a17-memory-r2', 'a17-r4-r2', 'a17-r2-r1', 'r2', 'r2-home', 'x/R-2', 'r-2-r1', 'cards-r2-home'), ['r2', 'r2-home', 'x/R-2', 'r-2-r1', 'cards-r2-home']);
  assert.deepEqual(on('R-4: x', 'box-r4-1', 'box-r4-2', 'box-r1-r4-1', 'r4-x'), ['r4-x']);
  assert.deepEqual(on('H-9: cards', 'h9-cards-r2', 'h9-r4-r1', 'h9-r4-1', 'cards-r9'), ['h9-cards-r2', 'h9-r4-r1', 'h9-r4-1']);
  // The cost, written down: an R task under R-10 whose ID ends the name is read as a retry; R-10 and up never are.
  assert.deepEqual(on('R-2: a home', 'landing-r2'), []);
  assert.deepEqual(on('R-12: x', 'landing-r12', 'worktree-r12', 'landing-r12-r1', 'landing-r12-r1-2'), ['landing-r12', 'worktree-r12', 'landing-r12-r1', 'landing-r12-r1-2']);
});
