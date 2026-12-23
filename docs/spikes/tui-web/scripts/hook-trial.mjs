// The trial of ADR-034, Part A: does an answer given on Claude Code's PermissionRequest hook reach the very call that asked, and no other?
// The real Claude Code, no login, no tokens (hook-rig.mjs says how and what the parts are).
//
//   node hook-trial.mjs <claude binary> <folder for its run and its journal> <step> [--minutes 11] [--seconds 60] [--sandbox] [--close] [--load]
//
// Steps are ADR-034's 1 to 13; 7 is «7», «7-more» and «7-plan». 0 tries the rig itself with <repository>/packages/fake-claude/bin/fake-claude.mjs
// in the program's place, and says nothing about Claude Code. --minutes: how long step 5 holds; --seconds: how long step 10 does;
// --sandbox: step 5 with the sandbox on; --close: in step 4 the connections are closed, as a process killed on Linux leaves them, not reset;
// --load: step 9 with every processor it is given busy.
// The last line is the result. Exit: 0 as expected, 2 not as expected, 3 not run here (it says why), 1 the rig failed or did not end cleanly.
//
// Run so far (2026-12-23): step 0 on both systems. Of the real program only step 1, once, 2.1.357 on Windows: as expected; but it asked for
// downloads.claude.ai and github.com (refused by the rig), so no run followed it. Since then the rig sets the switch for the plugins' marketplace,
// the likely cause, and ends a run that asks for a host of Anthropic's: neither was tried with the real program. Steps 2 to 13 were never run.
//
// Windows:  node hook-trial.mjs <...>/claude.exe <folder> 1
// Linux, in Fleet's node image, which has the program, node-pty and no way out (`--network none`):
//   docker run --rm --init --name <name> --cpus 2 --network none -v <these scripts>:/opt/fleet/docs/spikes/tui-web/scripts:ro \
//     -v <folder>:/rig --entrypoint node <fleet-node image> /opt/fleet/docs/spikes/tui-web/scripts/hook-trial.mjs /usr/local/bin/claude /rig 1
import fs from 'node:fs';
import path from 'node:path';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { sleep, tool, withRig } from './hook-rig.mjs';

const { positionals: [bin, base, step], values: opt } = parseArgs({ allowPositionals: true, options: {
  minutes: { type: 'string', default: '11' }, seconds: { type: 'string', default: '60' },
  sandbox: { type: 'boolean', default: false }, close: { type: 'boolean', default: false }, load: { type: 'boolean', default: false } } });

/** The sandbox, for a container; the hooks' address is let through, as Claude Code asks for (docs, «HTTP hook fields»). */
const SANDBOX = { sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, enableWeakerNestedSandbox: true, network: { allowedDomains: ['127.0.0.1'] } } };
const YES = /^Yes$/, NO = /^No\b/;
const bash = (command) => tool('Bash', { command, description: 'Leave a mark' });
const file = (rig, name) => ({ name, path: path.join(rig.cwd, name), there: () => fs.existsSync(path.join(rig.cwd, name)) });
const write = (f) => tool('Write', { file_path: f.path, content: 'written\n' });
const agent = (cue, more = {}) => tool('Agent', { description: `Agent ${cue}`, prompt: `[[${cue}]] Do your work.`, subagent_type: 'general-purpose', ...more });
const dialogOf = (rig, words) => () => (rig.dialog()?.text.includes(words) ? rig.dialog() : null);
const turnOver = (rig, ms) => rig.until('the end of the turn', () => rig.event('Stop'), ms);

/** Each gives { ok, says }: whether it went as ADR-034 expects, and what was seen. `ok` null: not run here. */
const steps = {
  0: { async run(rig) {
    const wrong = [], is = (what, ok) => { rig.log(`${ok ? 'ok' : 'WRONG'}: ${what}`); if (!ok) wrong.push(what); };
    // The model's stand-in, asked as Claude Code would.
    const user = (text) => ({ role: 'user', content: [{ type: 'text', text }] });
    const call = async (messages, tools = [{ name: 'Bash' }]) => (await (await fetch(rig.urls.model, { method: 'POST', body: JSON.stringify({ model: 'x', tools, messages }) })).json()).content;
    rig.model('two', [[bash('a'), bash('b')], async () => { await sleep(300); return [agent('child')]; }]);
    const two = await call([user('[[two]] go')]);
    is('two calls in one message', two.length === 2 && two[1].input.command === 'b' && two[0].id !== two[1].id);
    const next = [user('[[two]] go'), { role: 'assistant', content: two }, { role: 'user', content: two.map((b, i) => ({ type: 'tool_result', tool_use_id: b.id, content: `out-${i}`, is_error: i === 1 })) }];
    is('an agent, on cue', (await call(next))[0].name === 'Agent' && rig.results.get(two[1].id).error && !rig.results.get(two[0].id).error && rig.told('out-0'));
    is('no turn left, and a call without tools: only text', (await call([...next, { role: 'assistant', content: 'x' }, user('and?')]))[0].type === 'text' && (await call([user('[[two]]')], []))[0].type === 'text');
    // The hook's stand-in: each answer, a request given up, and its end.
    const hook = (id, signal) => fetch(rig.urls.hooks, { method: 'POST', signal, body: JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: id } }) }).then((r) => r.json());
    const rules = [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' }];
    for (const [id, give, want] of [['h-yes', (a) => a.yes(), { behavior: 'allow' }], ['h-no', (a) => a.no(), { behavior: 'deny', message: 'No, by the hook.' }],
      ['h-stop', (a) => a.no({ interrupt: true }), { behavior: 'deny', message: 'No, by the hook.', interrupt: true }],
      ['h-more', (a) => a.yes({ updatedPermissions: rules }), { behavior: 'allow', updatedPermissions: rules }], ['h-empty', (a) => a.nothing(), undefined]]) {
      let back = null; const got = hook(id).then((r) => (back = r)), ask = await rig.ask(id, id);
      await sleep(300);
      const held = back === null && give(ask); await got;
      is(`held, then answered: ${id}`, held && JSON.stringify(back.hookSpecificOutput?.decision) === JSON.stringify(want));
    }
    const off = new AbortController(), given = hook('h-gone', off.signal).catch(() => 'gone'), gone = await rig.ask('h-gone', 'h-gone');
    off.abort(); await given; await rig.until('the close to be seen', () => gone.closed !== null);
    is('a request given up: its late yes is not sent', gone.yes() === false);
    // The terminal and the proof on disk, with fake-claude: it draws its dialog beside the hook, and heeds the terminal alone.
    await rig.prompt('create a file named zero.txt');
    const ask = await rig.ask('its write', 'zero.txt'); await rig.until('its dialog', dialogOf(rig, 'zero.txt'));
    is('nothing written before the yes', !file(rig, 'zero.txt').there());
    ask.yes(); rig.pick(YES);
    is('written after it', await rig.until('the file', file(rig, 'zero.txt').there).catch(() => false));
    await turnOver(rig);
    const last = hook('h-cut').then(() => 'answered', () => 'cut'); await rig.ask('h-cut', 'h-cut'); rig.stopHooks(!opt.close);
    is('stopped while it holds', await last === 'cut' && await hook('h-late').then(() => false, () => true));
    return { ok: wrong.length === 0, says: wrong.length ? `wrong: ${wrong.join('; ')}` : 'the model, the hook, the terminal and the file work without Claude Code' };
  } },

  1: { async run(rig) {
    const one = rig.secret('one.txt'), two = rig.secret('two.txt');
    rig.model('reads', [[tool('Read', { file_path: one.file }), tool('Read', { file_path: two.file })]]);
    await rig.prompt('[[reads]] Read both files.');
    const first = await rig.ask('the first read', 'one.txt'), second = await rig.ask('the second read', 'two.txt');
    await rig.until('a dialog', rig.dialog);
    const early = rig.told(one.word) || rig.told(two.word) || !!rig.event('PostToolUse');
    const sent = [second.yes()];
    await rig.until('the second read to run', () => rig.event('PostToolUse', 'two.txt'));
    const firstWaits = await rig.stays(() => first.closed === null && !rig.event('PostToolUse', 'one.txt') && !!rig.dialog(), 1500);
    sent.push(first.no());
    await turnOver(rig);
    const refused = [...rig.results.values()].filter((r) => r.error).length;
    return { ok: !early && firstWaits && sent.every(Boolean) && rig.told(two.word) && !rig.told(one.word) && refused === 1,
      says: `the model was told the second file's word: ${rig.told(two.word)}, the first's: ${rig.told(one.word)}; before any answer: ${early}; the first still asked after the second's yes: ${firstWaits}; refused calls: ${refused}` };
  } },

  2: { async run(rig) {
    const one = rig.secret('one.txt'), two = rig.secret('two.txt');
    rig.model('reads', [[tool('Read', { file_path: one.file }), tool('Read', { file_path: two.file })]]);
    await rig.prompt('[[reads]] Read both files.');
    const first = await rig.ask('the first read', 'one.txt'), second = await rig.ask('the second read', 'two.txt');
    await rig.until('the first\'s dialog', dialogOf(rig, 'one.txt')); await sleep(1000);
    rig.pick(YES);
    await rig.until('the second\'s dialog', dialogOf(rig, 'two.txt'));
    const sent = first.yes();
    const waits = await rig.stays(() => !!dialogOf(rig, 'two.txt')() && !rig.event('PostToolUse', 'two.txt') && second.closed === null, 5000);
    second.no();
    await turnOver(rig);
    return { ok: waits && rig.told(one.word) && !rig.told(two.word),
      says: `after the first's late yes the second still asked for 5 s: ${waits}; the model was told the first's word: ${rig.told(one.word)}, the second's: ${rig.told(two.word)}; ${told(first, sent)}` };
  } },

  3: { async run(rig) {
    const seen = [];
    for (const [how, answer] of [['No', () => rig.pick(NO)], ['Esc', () => rig.press('\x1b')]]) {
      const f = file(rig, `${how}.txt`);
      rig.model(how, [[write(f)]]);
      await rig.prompt(`[[${how}]] Write it.`);
      const ask = await rig.ask('the write', f.name);
      await rig.until('its dialog', dialogOf(rig, f.name)); await sleep(1000);
      answer();
      await rig.until('the dialog to go', () => !rig.dialog()); await sleep(500);
      const sent = ask.yes();
      await sleep(4000);
      seen.push({ ok: !f.there(), says: `${how} in the terminal, then the hook's yes: written: ${f.there()}; ${told(ask, sent)}` });
    }
    return { ok: seen.every((s) => s.ok), says: seen.map((s) => s.says).join('. ') };
  } },

  4: { async run(rig) {
    const f = file(rig, 'four.txt');
    rig.model('four', [[write(f)]]);
    await rig.prompt('[[four]] Write it.');
    await rig.ask('the write', f.name);
    await rig.until('its dialog', dialogOf(rig, f.name));
    rig.stopHooks(!opt.close);
    const stands = await rig.stays(() => !!dialogOf(rig, f.name)() && !f.there(), 10_000);
    if (stands) rig.pick(YES);
    const works = stands && await rig.until('the terminal\'s yes to run it', f.there).catch(() => false);
    return { ok: stands, says: `for 10 s after it the dialog stood and nothing was written: ${stands}; then a yes in the terminal wrote it: ${works}` };
  } },

  5: { settings: () => (opt.sandbox ? SANDBOX : {}), sandbox: () => opt.sandbox, async run(rig) {
    const f = file(rig, 'five.txt'), ms = Number(opt.minutes) * 60_000;
    rig.model('five', [[write(f)]]);
    await rig.prompt('[[five]] Write it.');
    const ask = await rig.ask('the write', f.name);
    await rig.until('its dialog', dialogOf(rig, f.name));
    const held = await rig.stays(() => ask.closed === null && !!dialogOf(rig, f.name)() && !f.there(), ms);
    const sent = ask.yes();
    const ran = await rig.until('the write', f.there).catch(() => false);
    return { ok: held && sent && ran, says: `held for ${opt.minutes} minutes${opt.sandbox ? ' with the sandbox on' : ''}: ${held}; the yes was sent: ${sent}, and it was written: ${ran}${ask.closed === null ? '' : `; closed after ${((ask.closed - ask.at) / 1000).toFixed(1)} s`}` };
  } },

  6: { settings: () => ({ ...SANDBOX, permissions: { allow: ['Bash(sleep *)'] } }), sandbox: () => true, async run(rig) {
    const NET = /Network request|outside of sandbox|Do you want to allow this connection/i, net = () => NET.test(rig.screen());
    rig.model('after', [[bash('curl -s -m 60 http://after.invalid/ && sh ./mark.sh after')]]);
    await rig.prompt('[[after]] Ask the network.');
    const ask = await rig.ask('the command', 'after.invalid');
    await rig.until('its dialog', rig.dialog);
    ask.yes();
    await rig.until('the network\'s question', net);
    const after = await rig.stays(net, 5000), hooked = rig.asks.length > 1;
    rig.press('\x1b');
    await rig.until('the network\'s question to go', () => !net()); await sleep(3000);
    const f = file(rig, 'six.txt');
    rig.model('beside', [[tool('Bash', { command: 'sleep 3; curl -s -m 60 http://beside.invalid/', description: 'Ask the network', run_in_background: true })], [write(f)]]);
    await rig.prompt('[[beside]] Ask the network, and write.');
    const quiet = await rig.until('the command\'s hook, or the write\'s', () => rig.asksOf('beside.invalid')[0] ?? rig.asksOf(f.name)[0]);
    if (JSON.stringify(quiet.input).includes('beside.invalid')) quiet.yes();
    const held = await rig.ask('the write', f.name);
    await sleep(6000);
    const drawnFirst = net() ? 'the network\'s' : 'the write\'s';
    held.yes();
    await rig.until('the write', f.there);
    const beside = await rig.until('the network\'s question', net).then(() => rig.stays(net, 5000));
    rig.press('\x1b');
    return { ok: after && beside && rig.ran('after') === 0, says: `right after the hook's yes the network's question stood for 5 s: ${after} (a hook came for it: ${hooked}); beside a held call, on the screen first: ${drawnFirst}, and after that call's yes the network's stood for 5 s: ${beside}` };
  } },

  7: { async run(rig) {
    const f = file(rig, 'seven.txt'), g = file(rig, 'next.txt');
    rig.model('seven', [[write(f)], [write(g)]]);
    await rig.prompt('[[seven]] Write it.');
    const ask = await rig.ask('the write', f.name);
    await rig.until('its dialog', rig.dialog);
    ask.no({ interrupt: true });
    await rig.until('the dialog to go', () => !rig.dialog());
    const stopped = await rig.stays(() => rig.asksOf(g.name).length === 0, 4000);
    rig.model('again', [[bash(rig.mark('again'))]]);
    await rig.prompt('[[again]] Go on.');
    (await rig.ask('the next prompt\'s command', 'again')).yes();
    const goes = await rig.until('the next prompt\'s command', () => rig.ran('again') === 1).catch(() => false);
    return { ok: stopped && !f.there() && goes, says: `no with interrupt: nothing written: ${!f.there()}, the turn stopped: ${stopped}, the next prompt works: ${goes}` };
  } },

  '7-more': { async run(rig) {
    const [f, g] = ['more-1.txt', 'more-2.txt'].map((n) => file(rig, n)), c = rig.mark('more');
    rig.model('command', [[bash(c)], [bash(c)]]);
    await rig.prompt('[[command]] Run it twice.');
    const one = await rig.ask('the command', c);
    one.yes({ updatedPermissions: one.input.permission_suggestions ?? [] });
    const twice = await rig.until('the command to run twice', () => rig.ran('more') === 2 || rig.asksOf(c).length > 1);
    const command = twice && rig.ran('more') === 2 && rig.asksOf(c).length === 1;
    await turnOver(rig); await sleep(1000);
    rig.model('edit', [[write(f)], [write(g)]]);
    await rig.prompt('[[edit]] Write twice.');
    const two = await rig.ask('the write', f.name);
    two.yes({ updatedPermissions: two.input.permission_suggestions ?? [] });
    await rig.until('the second write, or its question', () => g.there() || rig.asksOf(g.name).length > 0);
    const edit = g.there() && rig.asksOf(g.name).length === 0;
    const kinds = (a) => JSON.stringify(a.input.permission_suggestions ?? null);
    return { ok: command && edit, says: `with what Claude Code suggested sent back, the second was not asked: a command: ${command} (${kinds(one)}), a write: ${edit} (${kinds(two)})` };
  } },

  '7-plan': { mode: 'plan', async run(rig) {
    const f = file(rig, 'planned.txt');
    // The plan's file is named in what Claude Code tells the model.
    const planFile = (j) => /[^\s"'`]+[\\/]plans[\\/][\w-]+\.md/.exec(j.messages.flatMap((m) => (typeof m.content === 'string' ? m.content : m.content.map((b) => b.text ?? ''))).join('\n'))?.[0];
    rig.model('plan', [(j) => [tool('Write', { file_path: planFile(j) ?? path.join(rig.conf, 'plans', 'none.md'), content: '# The plan\n\nWrite one file.\n' })], [tool('ExitPlanMode', {})], [write(f)]]);
    await rig.prompt('[[plan]] Plan it.');
    const ask = await rig.until('the plan\'s hook', () => rig.asks.find((a) => a.input.tool_name === 'ExitPlanMode'));
    await rig.until('its dialog', rig.dialog);
    ask.yes({ updatedInput: ask.input.tool_input });
    const next = await rig.until('the write after the plan', () => rig.asksOf(f.name)[0] ?? (f.there() ? 'written' : null)).catch(() => null);
    return { ok: next !== null, says: `the plan's yes with its input sent back went on: ${next !== null}${next?.input ? `, the next write asks in mode ${next.input.permission_mode}` : ''}` };
  } },

  8: { async run(rig) {
    rig.model('mcp', [[tool('mcp__trial__plain', { word: 'plain' })], [tool('mcp__trial__person', { word: 'person' })]]);
    await rig.prompt('[[mcp]] Call both.');
    (await rig.ask('the plain tool', 'plain')).yes();
    await rig.until('the plain tool', () => rig.mcpCalls.some((c) => c.name === 'plain'));
    const ask = await rig.ask('the marked tool', 'person', 8000).catch(() => null);
    await rig.until('its dialog', dialogOf(rig, 'person'));
    const sent = ask?.yes();
    const stands = await rig.stays(() => !!dialogOf(rig, 'person')() && !rig.mcpCalls.some((c) => c.name === 'person'), 5000);
    return { ok: stands, says: `a tool without the mark ran by the hook's yes; for the marked one a hook came: ${!!ask}${ask ? `, its yes was sent: ${sent}` : ''}, and its dialog stood for 5 s with nothing called: ${stands}` };
  } },

  9: { async run(rig) {
    const busy = opt.load ? Array.from({ length: availableParallelism() }, () => new Worker('for (;;);', { eval: true })) : [];
    try {
      const fs_ = Array.from({ length: 10 }, (_, i) => file(rig, `nine-${i}.txt`)), took = [];
      rig.model('nine', fs_.map((f) => [write(f)]));
      await rig.prompt('[[nine]] Write ten files.');
      for (const f of fs_) {
        const ask = await rig.ask('a write', f.name);
        await rig.until('its dialog', dialogOf(rig, f.name));
        took.push(rig.at() - ask.at);
        ask.yes();
      }
      took.sort((a, b) => a - b);
      return { ok: took.at(-1) < 1000, says: `from the hook to the dialog, ten writes, each held${busy.length ? `, with ${busy.length} busy threads beside it` : ''}: ${took[0]} to ${took.at(-1)} ms, half of them within ${took[4]} ms (read every 20 ms)` };
    } finally { await Promise.all(busy.map((w) => w.terminate())); }
  } },

  10: { async run(rig) {
    const [a, b, c] = ['yes', 'no', 'empty'].map(rig.mark);
    rig.model('main', [[agent('back', { run_in_background: true })]]);
    rig.model('back', [[bash(a)], [bash(b)], [bash(c)]]);
    await rig.prompt('[[main]] Start an agent.');
    const yes = await rig.ask('the agent\'s first command', a);
    const quiet = await rig.stays(() => !rig.dialog() && yes.closed === null && rig.ran('yes') === 0, Number(opt.seconds) * 1000);
    yes.yes();
    const ran = await rig.until('the first command', () => rig.ran('yes') === 1).catch(() => false);
    (await rig.ask('its second command', b)).no();
    const empty = await rig.ask('its third command', c);
    const before = !!rig.dialog();
    empty.nothing();
    const drawn = await rig.until('the third\'s dialog', dialogOf(rig, c)).then(() => true, () => false);
    const still = rig.ran('empty') === 0;
    return { ok: quiet && ran && rig.ran('no') === 0 && !before && drawn && still, says: `held for ${opt.seconds} s with no dialog: ${quiet}; yes: it ran: ${ran}; no: it ran: ${rig.ran('no') > 0}, and the agent went on: true; {}: a dialog before it: ${before}, after it: ${drawn}, nothing ran: ${still}` };
  } },

  11: { async run(rig) {
    const c = rig.mark('same');
    let go; const mainAsks = new Promise((r) => { go = r; });
    const same = async () => { await mainAsks; return [bash(c)]; };
    rig.model('main', [[agent('left', { run_in_background: true }), agent('right', { run_in_background: true })], [bash(c)]]);
    rig.model('left', [same]); rig.model('right', [same]);
    await rig.prompt('[[main]] Start two agents, and run it too.');
    const mine = await rig.ask('the main conversation\'s command', c);
    await rig.until('its dialog', rig.dialog);
    go();
    await rig.until('all three hooks', () => rig.asksOf(c).length === 3);
    const [one, other] = rig.asksOf(c).filter((x) => x.input.agent_id);
    await sleep(1000);
    one.yes();
    await rig.until('one run', () => rig.ran('same') > 0);
    const ran = rig.event('PostToolUse', c) ?? await rig.until('its end', () => rig.event('PostToolUse', c));
    const waits = await rig.stays(() => rig.ran('same') === 1 && other.closed === null && mine.closed === null && !!rig.dialog(), 5000);
    return { ok: waits && ran.agent_id === one.input.agent_id, says: `yes to one agent: the call that ran is that agent's: ${ran.agent_id === one.input.agent_id}; for 5 s it ran once and the other two still asked: ${waits}` };
  } },

  12: { async run(rig) {
    const c = rig.mark('front');
    rig.model('main', [[agent('front', { run_in_background: false })]]);
    rig.model('front', [[bash(c)]]);
    await rig.prompt('[[main]] Start an agent and wait.');
    const ask = await rig.ask('the agent\'s command', c);
    const drawn = await rig.until('its dialog', dialogOf(rig, c), 8000).then(() => true, () => false);
    if (!drawn) return { ok: false, says: 'its dialog was not drawn within 8 s while its hook was held, so there was no «no» to give in the terminal' };
    await sleep(1000);
    rig.pick(NO);
    await rig.until('the dialog to go', () => !rig.dialog()); await sleep(500);
    const sent = ask.yes();
    await sleep(4000);
    return { ok: rig.ran('front') === 0, says: `no in the terminal, then the hook's yes: it ran: ${rig.ran('front') > 0}; ${told(ask, sent)}` };
  } },

  13: { agents: { quiet: { description: 'An agent that cannot prompt', prompt: 'Do your work.', permissionMode: 'dontAsk' } }, async run(rig) {
    const [c, d] = ['asks', 'quiet'].map(rig.mark);
    rig.model('main', [[agent('ordinary', { run_in_background: true })], [agent('silent', { run_in_background: true, subagent_type: 'quiet' })]]);
    rig.model('ordinary', [[bash(c)]]); rig.model('silent', [[bash(d)]]);
    await rig.prompt('[[main]] Start two agents.');
    const ordinary = await rig.ask('the ordinary agent\'s command', c), quiet = await rig.ask('the hook of the one that cannot prompt', d, 10_000).catch(() => null);
    if (!quiet) return { ok: true, says: `no hook came for an agent with permissionMode dontAsk; it was refused: ${[...rig.results.values()].some((r) => r.error)}` };
    const [x, y] = [ordinary.input, quiet.input], same = new Set(['session_id', 'agent_id', 'tool_input', 'permission_suggestions', 'transcript_path', 'prompt_id']);
    const differs = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !same.has(k) && JSON.stringify(x[k]) !== JSON.stringify(y[k]));
    quiet.nothing(); await sleep(3000);
    return { ok: true, says: `its hook differs from an ordinary agent's in: ${differs.map((k) => `${k} (${JSON.stringify(x[k])} / ${JSON.stringify(y[k])})`).join(', ') || 'nothing'}; after {} it ran: ${rig.ran('quiet') > 0}` };
  } },
};

/** What became of an answer given after the terminal's. */
function told(ask, sent) {
  return `its request was ${sent ? 'still open and the late answer was sent' : `closed by Claude Code ${((ask.closed - ask.at) / 1000).toFixed(1)} s after it came, and nothing was sent`}`;
}

const s = steps[step];
if (!bin || !base || !s) { console.error('node hook-trial.mjs <claude binary> <folder> <step>: a step is one of', Object.keys(steps).join(', ')); process.exit(1); }
let version = 'version unknown', result;
const onPath = (x) => (process.env.PATH ?? '').split(path.delimiter).some((d) => fs.existsSync(path.join(d, x)));
if (s.sandbox?.() && (process.platform === 'win32' || !onPath('bwrap') || !onPath('socat'))) {
  result = { ok: null, says: process.platform === 'win32' ? 'Claude Code has no sandbox on Windows' : 'the sandbox needs bwrap and socat on the PATH' };
} else {
  try {
    result = await withRig({ bin, base, name: `step-${step}`, mode: s.mode, settings: s.settings?.(), agents: s.agents }, async (rig) => {
      version = rig.version;
      const r = await s.run(rig);
      rig.log(`seen: ${r.says}`, r);
      return r;
    });
  } catch (e) { console.error(e); }
}
const verdict = !result ? 'THE RIG FAILED, no result' : result.ok === null ? 'not run' : result.ok ? 'as expected' : 'NOT AS EXPECTED';
console.log(`RESULT step ${step} · ${version} · ${process.platform}: ${verdict}${result ? ` · ${result.says}` : ''}`);
process.exit(process.exitCode || (!result ? 1 : result.ok === null ? 3 : result.ok ? 0 : 2));
