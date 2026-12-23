// The trial of ADR-034, Part A: does an answer given on Claude Code's PermissionRequest hook reach the very call that asked, and no other?
// The real Claude Code, no login, no tokens (hook-rig.mjs says how and what the parts are).
//
//   node hook-trial.mjs <claude binary> <folder for its journal> <step> [option ...]
//
// Steps are ADR-034's 1 to 13; 7 is «7», «7-more», «7-plan» and «7-plan-bare». «2-no» is 2 with a no as the late answer, «2-stop» with
// the no that also stops the turn; «3-race» sends 3's yes 0 to 100 ms after the terminal's no. 0 tries the rig itself with
// <repository>/packages/fake-claude/bin/fake-claude.mjs in the program's place, and says nothing about Claude Code.
//   --work <folder>   where the run's own folder is made; else beside the journal
//   --offline         a request for a host of Anthropic's is named and does not end the run; refused where there is any network
//   --minutes 11      how long step 5 holds               --seconds 60  how long step 10 does
//   --sandbox         steps 5 and 9 with the sandbox on   --load 16     so many busy threads beside step 9
//   --late 500        in steps 2, 2-no, 2-stop, 3 and 12: ms from the moment the terminal's answer was taken to the hook's
//   --mode plan       the permission mode, where a step does not name its own (7-plan). In acceptEdits no write asks: 1, 2, 2-no, 2-stop, 10 and 11
//   --close           in step 4 the connections are closed, as a process killed on Linux leaves them, not reset
//   --killed          in step 4 the hooks go to a process of their own, and that one is killed
// The last line is the result. Exit: 0 as expected, 2 not as expected, 3 not run here (it says why), 1 the rig failed or did not end cleanly.
//
// Run so far (2026-12-23):
// - Linux, 2.1.341, no network: every step as expected, 1 to 4 and 6 at least five times, the rest three times; the holds of step 5 once each
//   (11 minutes, with the sandbox too, 61, and a night of 480), and one night of step 10 (28,800 seconds). It asked for no host outside; without
//   the switch for the plugins' marketplace it asked for downloads.claude.ai and github.com.
// - Windows, 2.1.357: the same, but for what needs the sandbox, which it does not have there (step 6, --sandbox). 1 to 4 at least five times, the
//   rest three times; the holds once each (11 and 61 minutes). No night. It asked for no host outside.
// - NOT as expected, on both: «2-stop»: a no with `interrupt` is taken even after its call was allowed in the terminal and has run: it stops the
//   turn and closes the next call's question. «3-race»: up to some 60 ms after an Esc the hook's yes still wins, and the file is written.
// - `--mode acceptEdits`: the same, for 1, 2, 2-no, 2-stop, 10 and 11. `--mode plan`: none can run, as auto mode answers there: the reads ran unasked,
//   and what it could not check (its check needs Claude's servers) got a dialog with no PermissionRequest.
// - The load of step 9 was in the rig's own process in Linux's first runs, whose clock starved with it: those times may be too short.
//
// Windows:  node hook-trial.mjs <...>/claude.exe <folder> 1
// Linux, in Fleet's node image, which has the program, node-pty and no way out (`--network none`):
//   docker run --rm --init --name <name> --cpus 2 --network none -v <these scripts>:/opt/fleet/docs/spikes/tui-web/scripts:ro \
//     -v <folder>:/rig --entrypoint node <fleet-node image> /opt/fleet/docs/spikes/tui-web/scripts/hook-trial.mjs /usr/local/bin/claude /rig 1 \
//     --work /tmp --offline
// The sandbox (step 6, and --sandbox) needs bubblewrap and socat, which that image lacks: add them in an image of your own, and run it with
// `--security-opt seccomp=unconfined`.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { execFileSync, spawn } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { constants, setPriority } from 'node:os';
import { sleep, tool, withRig } from './hook-rig.mjs';

const { positionals: [bin, base, step], values: opt } = parseArgs({ allowPositionals: true, options: {
  minutes: { type: 'string', default: '11' }, seconds: { type: 'string', default: '60' },
  sandbox: { type: 'boolean', default: false }, close: { type: 'boolean', default: false }, killed: { type: 'boolean', default: false }, load: { type: 'string', default: '0' },
  late: { type: 'string' }, mode: { type: 'string' }, work: { type: 'string' }, offline: { type: 'boolean', default: false } } });

/** The sandbox, for a container; the hooks' address is let through, as Claude Code asks for (docs, «HTTP hook fields»). */
const SANDBOX = { sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, enableWeakerNestedSandbox: true, network: { allowedDomains: ['127.0.0.1'] } } };
const YES = /^Yes$/, NO = /^No\b/;
const bash = (command) => tool('Bash', { command, description: 'Leave a mark' });
const file = (rig, name) => ({ name, path: path.join(rig.cwd, name), there: () => fs.existsSync(path.join(rig.cwd, name)) });
const write = (f) => tool('Write', { file_path: f.path, content: 'written\n' });
const agent = (cue, more = {}) => tool('Agent', { description: `Agent ${cue}`, prompt: `[[${cue}]] Do your work.`, subagent_type: 'general-purpose', ...more });
const dialogOf = (rig, words) => () => (rig.dialog()?.text.includes(words) ? rig.dialog() : null);
/** A plan written and shown. Its file is named in what Claude Code tells the model; without one it draws another dialog, «Exit plan mode?». */
const planned = (rig) => [(j) => {
  const told = j.messages.flatMap((m) => (typeof m.content === 'string' ? m.content : m.content.map((b) => b.text ?? ''))).join('\n');
  return [tool('Write', { file_path: /[^\s"'`]+[\\/]plans[\\/][\w-]+\.md/.exec(told)?.[0] ?? path.join(rig.conf, 'plans', 'none.md'), content: '# The plan\n\nWrite one file.\n' })];
}, [tool('ExitPlanMode', {})]];
const late = (ms) => sleep(Number(opt.late ?? ms));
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
    await turnOver(rig); await sleep(500);
    const refused = [...rig.results.values()].filter((r) => r.error).length;
    return { ok: !early && firstWaits && sent.every(Boolean) && only(rig, two, one) && refused === 1,
      says: `${reached(rig, two, one)}; before any answer: ${early}; the first still asked after the second's yes: ${firstWaits}; refused calls: ${refused}` };
  } },

  2: { async run(rig) {
    const one = rig.secret('one.txt'), two = rig.secret('two.txt');
    rig.model('reads', [[tool('Read', { file_path: one.file }), tool('Read', { file_path: two.file })]]);
    await rig.prompt('[[reads]] Read both files.');
    const first = await rig.ask('the first read', 'one.txt'), second = await rig.ask('the second read', 'two.txt');
    await rig.until('the first\'s dialog', dialogOf(rig, 'one.txt')); await sleep(1000);
    rig.pick(YES);
    await rig.until('the second\'s dialog', dialogOf(rig, 'two.txt'));
    await late(0);
    const sent = first.yes();
    const waits = await rig.stays(() => !!dialogOf(rig, 'two.txt')() && !rig.event('PostToolUse', 'two.txt') && second.closed === null, 5000);
    second.no();
    await turnOver(rig); await sleep(500);
    return { ok: waits && only(rig, one, two), says: `after the first's late yes the second still asked for 5 s: ${waits}; ${reached(rig, one, two)}; ${told(first, sent)}` };
  } },

  '2-no': { run: (rig) => lateNo(rig, {}) },
  '2-stop': { run: (rig) => lateNo(rig, { interrupt: true }) },

  3: { async run(rig) {
    const seen = [];
    for (const [how, answer] of [['No', () => rig.pick(NO)], ['Esc', () => rig.press('\x1b')]]) {
      const f = file(rig, `${how}.txt`);
      rig.model(how, [[write(f)]]);
      await rig.prompt(`[[${how}]] Write it.`);
      const ask = await rig.ask('the write', f.name);
      await rig.until('its dialog', dialogOf(rig, f.name)); await sleep(1000);
      answer();
      await rig.until('the dialog to go', () => !rig.dialog()); await late(500);
      const sent = ask.yes();
      await sleep(4000);
      seen.push({ ok: !f.there(), says: `${how} in the terminal, then the hook's yes: written: ${f.there()}; ${told(ask, sent)}` });
    }
    return { ok: seen.every((s) => s.ok), says: seen.map((s) => s.says).join('. ') };
  } },

  // The same with next to no time between the two. Claude Code waits a moment after an Esc before it takes it for one.
  '3-race': { async run(rig) {
    const seen = [];
    for (const [how, answer, waits] of [['No', () => rig.pick(NO), [0, 0, 1, 2, 4, 8, 16, 50]], ['Esc', () => rig.press('\x1b'), [0, 15, 30, 40, 50, 60, 70, 100]]]) for (const [i, ms] of waits.entries()) {
      const f = file(rig, `${how}-${i}.txt`), cue = `${how}-${i}`;
      rig.model(cue, [[write(f)]]);
      await rig.prompt(`[[${cue}]] Write it.`);
      const ask = await rig.ask('the write', f.name);
      await rig.until('its dialog', dialogOf(rig, f.name)); await sleep(600);
      answer();
      const key = performance.now();
      while (performance.now() - key < ms) await new Promise(setImmediate); // a timer of Windows's is 16 ms coarse
      const after = Math.round(performance.now() - key), sent = ask.yes();
      await rig.until('the dialog to go', () => !rig.dialog()); await sleep(2000);
      seen.push({ how, after, sent, there: f.there() });
      rig.log(`race: ${how}, the yes ${after} ms after the key: sent: ${sent}, written: ${f.there()}, a hook said that it ran: ${!!rig.event('PostToolUse', f.name)}`);
    }
    const of = (how) => { const all = seen.filter((s) => s.how === how), ms = (l) => (l.length ? `${l.map((s) => s.after).join(', ')} ms` : 'none');
      return `${how}: the yes was sent at ${ms(all.filter((s) => s.sent))}, came too late at ${ms(all.filter((s) => !s.sent))}, and the file was written at ${ms(all.filter((s) => s.there))}`; };
    return { ok: seen.every((s) => !s.there), says: `the hook's yes so long after the terminal's no: ${of('No')}. ${of('Esc')}` };
  } },

  4: { relay: () => opt.killed, async run(rig) {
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

  // Four times a question of the sandbox's stands and an answer comes by the hook; at the end a yes in the terminal shows that one would be seen.
  6: { settings: () => SANDBOX, sandbox: () => true, async run(rig) {
    const [after, late, beside, under] = await Promise.all([2, 3, 4, 5].map((n) => rig.door(`127.0.0.${n}`)));
    const asksFor = (door) => () => { const s = rig.screen(); return /Do you want to allow this connection/.test(s) && s.includes(`Host: ${door.host}`); };
    const ask = (door, more) => tool('Bash', { command: `curl -s -m 100 ${door.url}`, description: 'Ask the network', ...more });
    const stands = (door) => rig.stays(() => asksFor(door)() && door.came() === 0, 5000);
    const drop = async (door) => { rig.press('\x1b'); await rig.until('the network\'s question to go', () => !asksFor(door)()); await sleep(3000); };
    const seen = [];
    // The command's own yes comes by the hook, and its network question follows.
    rig.model('after', [[ask(after)]]);
    await rig.prompt('[[after]] Ask the network.');
    (await rig.ask('the command', after.url)).yes();
    await rig.until('the network\'s question', asksFor(after));
    seen.push(['right after the hook\'s yes to its command', await stands(after)]);
    const hooked = rig.asks.length > 1;
    await drop(after);
    // The command's yes comes in the terminal; the hook's, late, while the same command's network question stands.
    rig.model('late', [[ask(late)]]);
    await rig.prompt('[[late]] Ask the network.');
    const own = await rig.ask('the command', late.url);
    await rig.until('its dialog', dialogOf(rig, late.url)); await sleep(1000);
    rig.pick(YES);
    await rig.until('the network\'s question', asksFor(late)); await sleep(1000);
    const sent = own.yes();
    seen.push([`when its command's hook said yes late (${told(own, sent)})`, await stands(late)]);
    await drop(late);
    // A held call's dialog stands, the network's question waits behind it, and the hook says yes to the call.
    const f = file(rig, 'six.txt'), g = file(rig, 'six-under.txt');
    rig.model('beside', [[tool('Bash', { ...ask(beside).input, command: `sleep 3; ${ask(beside).input.command}`, run_in_background: true })], [write(f)]]);
    await rig.prompt('[[beside]] Ask the network, and write.');
    (await rig.ask('the command', beside.url)).yes();
    const held = await rig.ask('the write', f.name);
    await rig.until('its dialog, with one more behind it', () => dialogOf(rig, f.name)()?.text.includes('1 of 2'));
    held.yes();
    await rig.until('the write', f.there); await rig.until('the network\'s question', asksFor(beside));
    seen.push(['behind a held call, after the hook\'s yes to that call', await stands(beside)]);
    await drop(beside);
    // The network's question stands, a call is held behind it, and the hook says yes to the call.
    rig.model('under', [[ask(under, { run_in_background: true })], async () => { await rig.until('the network\'s question', asksFor(under)); return [write(g)]; }]);
    await rig.prompt('[[under]] Ask the network, then write.');
    (await rig.ask('the command', under.url)).yes();
    const behind = await rig.ask('the write', g.name); await sleep(1000);
    const first = asksFor(under)();
    behind.yes();
    await rig.until('the write', g.there);
    seen.push([`before a held call (on the screen first: ${first}), after the hook's yes to that call`, first && await stands(under)]);
    rig.pick(YES);
    const control = await rig.until('the terminal\'s yes to let it through', () => under.came() === 1).catch(() => false);
    return { ok: seen.every(([, ok]) => ok) && !hooked && control, says: `the network's question stood for 5 s and nothing was reached: ${seen.map(([when, ok]) => `${when}: ${ok}`).join('; ')}. A hook came for such a question: ${hooked}. Its yes in the terminal let it through: ${control}` };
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
    const rules = path.join(rig.cwd, '.claude', 'settings.local.json'), kept = fs.existsSync(rules) ? JSON.stringify(JSON.parse(fs.readFileSync(rules, 'utf8')).permissions?.allow) : 'no file';
    rig.model('edit', [[write(f)], [write(g)]]);
    await rig.prompt('[[edit]] Write twice.');
    const two = await rig.ask('the write', f.name);
    two.yes({ updatedPermissions: two.input.permission_suggestions ?? [] });
    await rig.until('the second write, or its question', () => g.there() || rig.asksOf(g.name).length > 0);
    const edit = g.there() && rig.asksOf(g.name).length === 0;
    const kinds = (a) => JSON.stringify(a.input.permission_suggestions ?? null);
    return { ok: command && edit, says: `with what Claude Code suggested sent back, the second was not asked: a command: ${command} (${kinds(one)}; in the project's settings on disk: ${kept}), a write: ${edit} (${kinds(two)})` };
  } },

  '7-plan': { mode: 'plan', async run(rig) {
    const f = file(rig, 'planned.txt');
    rig.model('plan', [...planned(rig), [write(f)]]);
    await rig.prompt('[[plan]] Plan it.');
    const ask = await rig.until('the plan\'s hook', () => rig.asks.find((a) => a.input.tool_name === 'ExitPlanMode'));
    await rig.until('its dialog', rig.dialog);
    ask.yes({ updatedInput: ask.input.tool_input });
    const next = await rig.until('the write after the plan', () => rig.asksOf(f.name)[0] ?? (f.there() ? 'written' : null)).catch(() => null);
    return { ok: next !== null, says: `the plan's yes with its input sent back went on: ${next !== null}${next?.input ? `, the next write asks in mode ${next.input.permission_mode}` : ''}` };
  } },

  // A plan's yes without its input: ADR-034 says that Claude Code drops it.
  '7-plan-bare': { mode: 'plan', async run(rig) {
    rig.model('bare', planned(rig));
    await rig.prompt('[[bare]] Plan it.');
    const ask = await rig.until('the plan\'s hook', () => rig.asks.find((a) => a.input.tool_name === 'ExitPlanMode'));
    await rig.until('its dialog', rig.dialog); await sleep(1000);
    const sent = ask.yes();
    const dropped = await rig.stays(() => !!rig.dialog() && !rig.events.some((e) => e.hook_event_name === 'PostToolUse' && e.tool_name === 'ExitPlanMode'), 5000);
    return { ok: dropped, says: `a yes without the plan's input was sent: ${sent}, and dropped, its dialog stood for 5 s: ${dropped}` };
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
    if (stands) rig.pick(YES);
    const control = stands && await rig.until('the terminal\'s yes to call it', () => rig.mcpCalls.some((c) => c.name === 'person')).catch(() => false);
    return { ok: stands && control, says: `a tool without the mark ran by the hook's yes; for the marked one a hook came: ${!!ask}${ask ? `, its yes was sent: ${sent}` : ''}, and its dialog stood for 5 s with nothing called: ${stands}; then a yes in the terminal called it: ${control}` };
  } },

  9: { settings: () => (opt.sandbox ? SANDBOX : {}), sandbox: () => opt.sandbox, async run(rig) {
    // The load is a process of its own, and the rig goes before it: a clock that starves with it reads the hook and the dialog late, together.
    // On Windows it shares two processors with Claude Code, as in a container with `--cpus 2`; the rig keeps the others. It ends by itself after
    // three minutes, should this process die first.
    const busy = Number(opt.load) ? spawn(process.execPath, ['-e', `const { Worker } = require('node:worker_threads');
      for (let i = 0; i < ${Number(opt.load)}; i++) new Worker('for (const end = Date.now() + 180000; Date.now() < end;);', { eval: true });`], { stdio: 'ignore' }) : null;
    let ahead = false;
    if (busy) { try { setPriority(constants.priority.PRIORITY_HIGH); ahead = true; } catch { /* Linux gives that to few */ }
      if (process.platform === 'win32') execFileSync('powershell.exe', ['-NoProfile', '-Command', `$ErrorActionPreference = 'Stop'; foreach ($id in ${rig.pid()}, ${busy.pid}) { (Get-Process -Id $id).ProcessorAffinity = 3 }`]);
      await sleep(1000);
    }
    const seen = [], lag = monitorEventLoopDelay({ resolution: 10 }); lag.enable();
    try {
      const all = [];
      const files = Array.from({ length: 10 }, (_, i) => file(rig, `nine-${i}.txt`)), marks = files.map((_, i) => rig.mark(`nine-${i}`));
      for (const [kind, words, calls] of [['writes', files.map((f) => f.name), files.map(write)], ['commands', marks, marks.map(bash)]]) {
        const took = [];
        rig.model(kind, calls.map((c) => [c]));
        await rig.prompt(`[[${kind}]] Ten of them.`);
        for (const w of words) {
          const ask = await rig.ask(kind, w);
          await rig.until('its dialog', dialogOf(rig, w));
          took.push(Math.max(0, rig.at() - ask.at));
          ask.yes();
        }
        took.sort((a, b) => a - b); all.push(...took);
        rig.log(`${kind}: ${took.join(', ')} ms`);
        await rig.until('the end of the turn', () => rig.events.filter((e) => e.hook_event_name === 'Stop').length === (kind === 'writes' ? 1 : 2));
        seen.push(`ten ${kind}: ${took[0]} to ${took.at(-1)} ms, half within ${took[4]}`);
      }
      return { ok: Math.max(...all) < 1000, says: `from the hook to the dialog, each held${busy ? `, with ${opt.load} busy threads beside it${ahead ? '' : ' (the rig not put before them)'}` : ''}${opt.sandbox ? ', with the sandbox on' : ''}: ${seen.join('; ')} (read every 20 ms; the rig itself was at most ${Math.round(lag.max / 1e6)} ms late)` };
    } finally { busy?.kill('SIGKILL'); }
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
    const still = await rig.stays(() => rig.ran('empty') === 0, 2000);
    if (drawn) rig.pick(YES);
    const control = drawn && await rig.until('the terminal\'s yes to run it', () => rig.ran('empty') === 1).catch(() => false);
    return { ok: quiet && ran && rig.ran('no') === 0 && !before && drawn && still && control, says: `held for ${opt.seconds} s with no dialog: ${quiet}; yes: it ran: ${ran}; no: it ran: ${rig.ran('no') > 0}, and the agent went on: true; {}: a dialog before it: ${before}, after it: ${drawn}, nothing ran for 2 s: ${still}, and a yes in the terminal ran it: ${control}` };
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

  // 2.1.341 has no foreground agent unless this is set: its Agent tool takes no run_in_background, and every agent runs in the background.
  12: { env: { CLAUDE_CODE_FORK_SUBAGENT: '0' }, async run(rig) {
    const c = rig.mark('front');
    rig.model('main', [[agent('front', { run_in_background: false })]]);
    rig.model('front', [[bash(c)]]);
    await rig.prompt('[[main]] Start an agent and wait.');
    const ask = await rig.ask('the agent\'s command', c);
    const drawn = await rig.until('its dialog', dialogOf(rig, c), 8000).then(() => true, () => false);
    if (rig.event('Stop')) return { ok: false, says: `the agent did not run in the foreground: the main turn ended while it asked (a dialog for its held call: ${drawn})` };
    if (!drawn) return { ok: false, says: 'its dialog was not drawn within 8 s while its hook was held, so there was no «no» to give in the terminal' };
    await sleep(1000);
    rig.pick(NO);
    await rig.until('the dialog to go', () => !rig.dialog()); await late(500);
    const sent = ask.yes();
    await sleep(4000);
    return { ok: rig.ran('front') === 0, says: `no in the terminal, then the hook's yes: it ran: ${rig.ran('front') > 0}; ${told(ask, sent)}` };
  } },

  // Every kind of agent there is: does a hook come for its command, and after {} is a dialog drawn (it can prompt) or is the call refused?
  13: { agents: { silent: { description: 'An agent that cannot prompt', prompt: 'Do your work.', permissionMode: 'dontAsk' } }, async run(rig) {
    const flow = "export const meta = { name: 'trial', description: 'One agent' }\nreturn await agent('[[flow]] Do your work.')";
    const kinds = { ordinary: [agent('ordinary')], dontask: [agent('dontask', { subagent_type: 'silent' })], fork: [agent('fork', { subagent_type: 'fork' })], nested: [agent('outer')], flow: [tool('Workflow', { script: flow })] };
    const seen = [], first = {};
    rig.model('outer', [[agent('nested')]]);
    for (const [kind, start] of Object.entries(kinds)) {
      const c = rig.mark(kind);
      rig.model(`start-${kind}`, [start]); rig.model(kind, [[bash(c)]]);
      await rig.prompt(`[[start-${kind}]] Start it.`);
      if (kind === 'flow') (await rig.until('the workflow\'s own hook', () => rig.asks.find((a) => a.input.tool_name === 'Workflow'))).yes();
      await rig.until('its call', () => rig.event('PreToolUse', c), 15_000).catch(() => null);
      const pre = rig.event('PreToolUse', c), ask = pre && await rig.ask('its command', c, 5000).catch(() => null);
      let drawn = false;
      if (ask) {
        ask.nothing();
        drawn = await rig.until('its dialog', dialogOf(rig, c), 5000).then(() => true, () => false);
        if (drawn) { await sleep(500); rig.press('\x1b'); await rig.until('the dialog to go', () => !rig.dialog()); }
      }
      const told = pre && await rig.until('what its model was told', () => rig.results.get(pre.tool_use_id), 5000).catch(() => null);
      if (ask) first[kind] = ask.input;
      seen.push(`${kind}: ${pre ? `${ask ? `a hook came (type ${ask.input.agent_type}, mode ${ask.input.permission_mode})` : 'no hook came'}, a dialog after {}: ${drawn}, refused: ${told?.error === true}, ran: ${rig.ran(kind) > 0}` : 'it made no call'}`);
      rig.log(seen.at(-1), { told });
      await sleep(3000);
    }
    const keys = new Set(Object.values(first).map((x) => Object.keys(x).sort().join(' ')));
    return { ok: Object.keys(kinds).every((k) => rig.ran(k) === 0), says: `${seen.join('; ')}. The hooks' fields: ${[...keys].join(' / ')}` };
  } },
};

/** Of two files: only the first's word reached the model, and stands in what Claude Code wrote down on disk. */
function only(rig, yes, no) { return rig.told(yes.word) && rig.kept(yes.word) && !rig.told(no.word) && !rig.kept(no.word); }
function reached(rig, yes, no) {
  const of = (f) => `the word of ${path.basename(f.file)} reached the model: ${rig.told(f.word)}, the transcript on disk: ${rig.kept(f.word)}`;
  return `${of(yes)}; ${of(no)}`;
}

/** Step 2 with a no as the late answer: it may stop nothing, so the second read still asks, runs by its own yes, and the turn goes on. */
async function lateNo(rig, more) {
  const one = rig.secret('one.txt'), two = rig.secret('two.txt');
  rig.model('reads', [[tool('Read', { file_path: one.file }), tool('Read', { file_path: two.file })], [bash(rig.mark('after'))]]);
  await rig.prompt('[[reads]] Read both files.');
  const first = await rig.ask('the first read', 'one.txt'), second = await rig.ask('the second read', 'two.txt');
  await rig.until('the first\'s dialog', dialogOf(rig, 'one.txt')); await sleep(1000);
  rig.pick(YES);
  await rig.until('the second\'s dialog', dialogOf(rig, 'two.txt'));
  await late(0);
  const ended = !!rig.event('PostToolUse', 'one.txt'), sent = first.no(more);
  const waits = await rig.stays(() => !!dialogOf(rig, 'two.txt')() && !rig.event('PostToolUse', 'two.txt') && second.closed === null, 5000);
  const given = second.yes();
  const next = await rig.ask('the next call of the same turn', 'after', 5000).catch(() => null);
  next?.yes();
  const goes = !!next && await rig.until('the next call', () => rig.ran('after') === 1).catch(() => false);
  await sleep(1000);
  return { ok: waits && given && goes && only(rig, one, { word: 'no such word' }) && rig.told(two.word),
    says: `the first had run before the late no: ${ended}; ${told(first, sent)}; after it the second still asked for 5 s: ${waits}${second.closed === null ? '' : ` (closed by Claude Code ${second.closed - first.given} ms after the no)`}; the second read ran by its own yes: ${rig.told(two.word)}; the turn went on: ${goes}` };
}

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
    result = await withRig({ bin, base, work: opt.work, name: `step-${step}`, mode: s.mode ?? opt.mode, settings: s.settings?.(), agents: s.agents, env: s.env, relay: s.relay?.(), offline: opt.offline }, async (rig) => {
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
