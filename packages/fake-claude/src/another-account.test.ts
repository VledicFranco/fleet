// «This session belongs to another account» (tui/account.mjs): what Claude Code asks where a conversation begun under one login is resumed under another, and
// what each answer does; and that it is not asked where that is turned off, as every session of Fleet's is started (ADR-036). Driven through a real PTY as the node does (pty.testkit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hooksFor, MAIN, seed, settingsFor, start, tmp, waitHook } from './pty.testkit.ts';

const FIRST = 'first@example.com', SECOND = 'second@example.com', ID = 'c0ffee00-0000-4000-8000-0000000000aa';
const ASKS = /enter to confirm · esc to exit/;

/** A conversation begun as FIRST in which «hello» was said, in a folder that is logged in as SECOND since. */
async function moved(tag: string) {
  const configDir = tmp('fc-whose-'), cwd = tmp('fc-whose-cwd-');
  seed(configDir, cwd);
  const login = (email: string, asks?: boolean) => fs.writeFileSync(path.join(configDir, '.fake-credentials.json'), JSON.stringify({ email, asks }));
  /** `off`: the variable that turns the question off; never the one of the session these tests run in, which can be Fleet's. */
  const run = (flag: string, id = ID, hooks = tag, off = '') => start({ cwd, configDir, env: { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: off }, args: [flag, id, '--settings', JSON.stringify(settingsFor(hooks))] });
  const says = async (s: ReturnType<typeof start>, words: string) => { await s.type(words); await s.type('\r'); await s.waitFor(new RegExp(`⏺ Echo: ${words}[^]*for shortcuts`)); };
  login(FIRST);
  const s = run('--session-id', ID, `${tag}-first`);
  try { await s.waitFor(MAIN); await says(s, 'hello'); } finally { await s.kill(); }
  login(SECOND);
  const folder = path.join(configDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  const lines = (id: string) => fs.readFileSync(path.join(folder, `${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { configDir, login, run, says, folder, lines };
}

test('a conversation begun under another login asks whose it is, its first option marked: that one and Esc end the program, and under its own login it asks nothing', async () => {
  const m = await moved('whose');
  for (const [i, key] of ['\r', '\x1b'].entries()) {
    const s = m.run('--resume');
    try {
      await s.waitFor(ASKS);
      assert.equal(s.screen().trim(), ['▔'.repeat(110), '  This session belongs to another account', '', `  Started as    ${FIRST}`, `  Logged in as  ${SECOND}`, '',
        '  ❯ Exit Claude Code', '    Change login', `    Copy to ${SECOND} and continue`, `    Continue, and don't ask again for ${FIRST} → ${SECOND}`, '', '  enter to confirm · esc to exit'].join('\n'));
      await waitHook('whose', 'SessionStart', i + 1);
      await s.type(key);
      assert.equal((await s.waitExit())?.exitCode, 0);
    } finally { await s.kill(); }
  }
  assert.deepEqual(hooksFor('whose', 'SessionStart').map((h) => [h.body.source, h.body.session_id]), [['resume', ID], ['resume', ID]], 'the hooks of the resume, of the conversation it was given');
  m.login(FIRST);
  const own = m.run('--resume');
  try { await own.waitFor(MAIN); assert.match(own.screen(), /⏺ Echo: hello/); } finally { await own.kill(); }
});

test('«Copy to … and continue» goes on in a copy with an id and a file of its own, told by a SessionStart hook with source fork; the conversation it was given stays as it was', async () => {
  const m = await moved('copy'), before = m.lines(ID);
  const s = m.run('--resume');
  let copy = '';
  try {
    await s.waitFor(ASKS);
    for (const key of ['\x1b[B', '\x1b[B', '\r']) await s.type(key);
    await s.waitFor(MAIN);
    assert.match(s.screen(), /⏺ Echo: hello/);
    const [, fork] = await waitHook('copy', 'SessionStart', 2);
    copy = fork.body.session_id;
    assert.deepEqual([fork.body.source, fork.body.transcript_path], ['fork', path.join(m.folder, `${copy}.jsonl`)]);
    assert.notEqual(copy, ID);
    await m.says(s, 'more');
  } finally { await s.kill(); }
  assert.deepEqual(m.lines(ID), before);
  assert.deepEqual(m.lines(copy).map((l) => [l.sessionId, l.account, l.message.content]), ['hello', 'Echo: hello', 'more', 'Echo: more'].map((said) => [copy, SECOND, said]));
  const again = m.run('--resume', copy);
  try { await again.waitFor(MAIN); assert.match(again.screen(), /⏺ Echo: more/); } finally { await again.kill(); }
});

test('«Continue, and don\'t ask again» goes on in the conversation itself, and asks no more for these two logins; «Change login» leads to the login', async () => {
  const m = await moved('on');
  const login = m.run('--resume');
  try { await login.waitFor(ASKS); await login.type('\x1b[B'); await login.type('\r'); await login.waitFor(/Select login method:/); } finally { await login.kill(); }
  const s = m.run('--resume');
  try { await s.waitFor(ASKS); for (const key of ['\x1b[B', '\x1b[B', '\x1b[B', '\r']) await s.type(key); await s.waitFor(MAIN); await m.says(s, 'on'); } finally { await s.kill(); }
  assert.equal(m.lines(ID).at(-1).message.content, 'Echo: on');
  const again = m.run('--resume');
  try { await again.waitFor(MAIN); assert.match(again.screen(), /⏺ Echo: on/); } finally { await again.kill(); }
});

test('turned off, it is not asked: the conversation itself goes on under the login that is there, with no copy and nothing kept for next time; a login that `asks` has it asked all the same', async () => {
  const m = await moved('off'), off = () => m.run('--resume', ID, 'off', '1');
  const s = off();
  try {
    await s.waitFor(MAIN);
    assert.match(s.screen(), /⏺ Echo: hello/);
    await m.says(s, 'more');
    assert.doesNotMatch(s.raw(), /belongs to another account/);
  } finally { await s.kill(); }
  assert.deepEqual(hooksFor('off', 'SessionStart').map((h) => [h.body.source, h.body.session_id]), [['resume', ID]]);
  assert.deepEqual(m.lines(ID).map((l) => [l.sessionId, l.account, l.message.content]), [[ID, FIRST, 'hello'], [ID, FIRST, 'Echo: hello'], [ID, SECOND, 'more'], [ID, SECOND, 'Echo: more']]);
  assert.deepEqual([fs.readdirSync(m.folder), fs.existsSync(path.join(m.configDir, '.fake-goes-on.json'))], [[`${ID}.jsonl`], false]);
  m.login(SECOND, true);
  const asked = off();
  try { await asked.waitFor(ASKS); } finally { await asked.kill(); }
});
