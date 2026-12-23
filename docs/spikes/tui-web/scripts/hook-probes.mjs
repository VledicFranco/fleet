// What the trial of ADR-034 left open, asked of the real Claude Code through the same rig (hook-rig.mjs): how far a late answer reaches, what
// «stop asking» lets run, where the time after an Esc goes, and what becomes of a held call that nobody answers any more.
//
//   node hook-probes.mjs <claude binary> <folder for its journal> <probe> [option ...]      in a container, as hook-trial.mjs says
//
//   late-more      a call allowed in the terminal; its hook's late «yes, and stop asking» while the next one asks      --late 3000 (ms)
//   late-command   the same while that very command runs: does its rule reach the project's settings?
//   late-empty     {} to a call the terminal allowed, while the next one asks: what Fleet does after every yes in the terminal
//   late-turn      a late answer one turn later, while another call asks                                             --answer yes | stop
//   late-running   a late answer while its own command runs, allowed in the terminal                                 --answer yes | no | stop
//   late-long      the same with another call's dialog standing: is the first's request still open, and what does the answer reach?   --answer yes | no | stop
//   more-beside    «stop asking» for one of two reads that wait: does the other run?                                 --by hook | terminal | plain
//   more-agent     the same for a command that a background agent asks too                                           --by hook | terminal
//   more-late      more-beside by the hook, then a late answer to the other read, while the next call asks            --answer yes | no | stop
//   esc            the terminal's no, then the hook's yes so many ms later     --at 0,50 --form esc | code | no --load 16 (busy threads)
//   main-no        a no to the main conversation while a background agent's call is held                             --by hook | no | esc
//   let-go         a held call is let go ({}) with its dialog on the screen
//   main-limit     the hook's own limit ends while the main conversation's call is held                              --hold 10 (seconds)
//   agent-left     the same for a background agent's, or the node is gone      --end limit --hold 10 | --end reset | --end close
// With --mode acceptEdits (or another) the session runs in that permission mode. Keep the run's folder short (--work): in a path of some 100
// characters the dialog breaks a file's name over two lines, and the rig waits for that name in vain.
// It only tells what it saw; what that means is in ../results/2026-12-23-permission-hook.md. Exit: 0 it ran to its end, 1 the rig failed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { sleep, tool, withRig } from './hook-rig.mjs';

const { positionals: [bin, base, name], values: opt } = parseArgs({ allowPositionals: true, options: {
  late: { type: 'string', default: '0' }, answer: { type: 'string', default: 'yes' }, by: { type: 'string', default: 'hook' }, form: { type: 'string', default: 'esc' },
  at: { type: 'string', default: '0,15,30,45,70,100,150,200,300,500,1000' }, load: { type: 'string', default: '0' }, end: { type: 'string', default: 'reset' },
  hold: { type: 'string' }, mode: { type: 'string' }, work: { type: 'string' }, offline: { type: 'boolean', default: false } } });
const YES = /^Yes$/, NO = /^No\b/;
const bash = (command) => tool('Bash', { command, description: 'Leave a mark' });
const agent = (cue) => tool('Agent', { description: `Agent ${cue}`, prompt: `[[${cue}]] Do your work.`, subagent_type: 'general-purpose' });
const asks = (rig, words) => () => !!rig.dialog()?.text.includes(words);
const ran = (rig, words) => !!rig.event('PostToolUse', words);
const seen = (rig, what, test, ms = 8000) => rig.until(what, test, ms).then(() => true, () => false);
const suggested = (ask) => ({ updatedPermissions: ask.input.permission_suggestions });
const file = (rig, n) => { const f = path.join(rig.cwd, n); return { write: tool('Write', { file_path: f, content: 'x\n' }), there: () => fs.existsSync(f) }; };

/** The late answer that --answer names. */
const answer = (ask) => (opt.answer === 'yes' ? ask.yes() : ask.no(opt.answer === 'stop' ? { interrupt: true } : {}));

/** Two reads outside the folder in one message, both held, the first's dialog on the screen. */
async function twoReads(rig, ...then) {
  const [one, two] = ['one.txt', 'two.txt'].map((n) => rig.secret(n));
  rig.model('reads', [[tool('Read', { file_path: one.file }), tool('Read', { file_path: two.file })], ...then]);
  await rig.prompt('[[reads]] Read both files.');
  const asked = [await rig.ask('the first read', 'one.txt'), await rig.ask('the second read', 'two.txt')];
  await rig.until('the first\'s dialog', asks(rig, 'one.txt')); await sleep(1000);
  return asked;
}
const secondAsks = (rig, second) => rig.stays(() => asks(rig, 'two.txt')() && second.closed === null && !ran(rig, 'two.txt'), 5000);
/** A command of the main conversation's, allowed in the terminal. */
async function allowed(rig, cue, command, ...then) {
  rig.model(cue, [[bash(command)], ...then]);
  await rig.prompt(`[[${cue}]] Run it.`);
  const ask = await rig.ask('the command', command);
  await rig.until('its dialog', asks(rig, command)); await sleep(1000);
  rig.pick(YES); await rig.until('its dialog to go', () => !rig.dialog());
  return ask;
}

const probes = {
  async 'late-more'(rig) {
    const [first, second] = await twoReads(rig, [tool('Read', { file_path: rig.secret('three.txt').file })]);
    rig.pick(YES); await rig.until('the second\'s dialog', asks(rig, 'two.txt')); await sleep(Number(opt.late));
    const sent = first.yes(suggested(first)), waits = await secondAsks(rig, second);
    if (waits) second.yes();
    await seen(rig, 'the third read', () => rig.asksOf('three.txt').length || ran(rig, 'three.txt'));
    return `sent: ${sent}; the second still asked for 5 s: ${waits}; a third read of the same folder was asked too: ${rig.asksOf('three.txt').length > 0}`;
  },
  async 'late-command'(rig) {
    fs.writeFileSync(path.join(rig.cwd, 'slow.sh'), 'sleep 4\necho ran >> ../ran/slow\n');
    const c = 'sh ./slow.sh', rules = path.join(rig.cwd, '.claude', 'settings.local.json'), ask = await allowed(rig, 'slow', c, [bash(c)]);
    await sleep(500);
    const sent = ask.yes(suggested(ask)); await sleep(1500);
    const kept = fs.existsSync(rules);
    await seen(rig, 'the same command again', () => rig.asksOf(c).length > 1 || rig.ran('slow') > 1, 15_000);
    return `sent while its command ran: ${sent}; a settings file on disk: ${kept}; the same command was asked again: ${rig.asksOf(c).length > 1}`;
  },
  async 'late-empty'(rig) {
    const [first, second] = await twoReads(rig);
    rig.pick(YES); await rig.until('the second\'s dialog', asks(rig, 'two.txt')); await rig.until('the first to run', () => ran(rig, 'one.txt'));
    const sent = first.nothing(), waits = await secondAsks(rig, second), own = second.yes();
    return `sent: ${sent}; the second still asked for 5 s: ${waits}; its own yes ran it: ${own && await seen(rig, 'it', () => ran(rig, 'two.txt'))}`;
  },
  async 'late-turn'(rig) {
    const old = await allowed(rig, 'one', rig.mark('one')), f = file(rig, 'next.txt');
    await rig.until('the end of the turn', () => rig.event('Stop')); await sleep(2000);
    rig.model('two', [[f.write]]); await rig.prompt('[[two]] Write it.');
    const next = await rig.ask('the write', 'next.txt'); await rig.until('its dialog', asks(rig, 'next.txt')); await sleep(1000);
    const sent = answer(old);
    const waits = await rig.stays(() => asks(rig, 'next.txt')() && next.closed === null && !f.there(), 5000), own = next.yes();
    return `${opt.answer}, sent: ${sent}; the other still asked for 5 s: ${waits}; its own yes then wrote it: ${own && await seen(rig, 'the write', f.there)}`;
  },
  async 'late-running'(rig) {
    fs.writeFileSync(path.join(rig.cwd, 'slow.sh'), 'sleep 6\necho ran >> ../ran/slow\n');
    const ask = await allowed(rig, 'slow', 'sh ./slow.sh', [bash(rig.mark('after'))]); await sleep(1500);
    const sent = answer(ask); await sleep(9000);
    return `${opt.answer}, sent: ${sent}; the command came to its end: ${rig.ran('slow') === 1}; the turn went on: ${rig.asksOf('after').length > 0}`;
  },
  // A command that only reads runs beside another call. This one reads a pipe, so it runs until the rig writes to it, and nobody can write once it is gone.
  async 'late-long'(rig) {
    const pipe = path.join(rig.outside, 'pipe').replaceAll('\\', '/'), two = rig.secret('two.txt'), sh = (command) => execFileSync('sh', ['-c', command], { timeout: 5000, stdio: 'ignore' });
    sh(`mkfifo '${pipe}'`);
    rig.model('both', [[bash(`cat ${pipe}`), tool('Read', { file_path: two.file })], [bash(rig.mark('after'))]]);
    await rig.prompt('[[both]] Read both.');
    const first = await rig.ask('the command', 'pipe'), second = await rig.ask('the read', 'two.txt');
    await rig.until('its dialog', asks(rig, 'pipe')); await sleep(1000);
    rig.pick(YES); const key = rig.at(); await rig.until('the second\'s dialog', asks(rig, 'two.txt')); await sleep(Number(opt.late) || 10_000);
    const before = `${rig.at() - key} ms after the key its request was ${first.closed === null ? 'open' : 'closed'}, a hook told of its end: ${ran(rig, 'pipe')}, a prompt box: ${/^\s*[│ ]*[❯>]\s*$/m.test(rig.screen())}`;
    const sent = answer(first), waits = await secondAsks(rig, second), own = second.closed === null && second.yes();
    const read = own ? await seen(rig, 'the read', () => ran(rig, 'two.txt')) : await sleep(3000) ?? false; // a command that is ended gets time to go
    let runs = true; try { sh(`echo the-end > '${pipe}'`); } catch { runs = false; }
    const told = runs && await seen(rig, 'its end', () => rig.told('the-end')), on = await seen(rig, 'the next call', () => rig.asksOf('after').length > 0, 5000);
    return `${opt.answer}: ${before}; sent: ${sent}; the second still asked for 5 s: ${waits}, its own yes ran it: ${read}; the command still ran: ${runs}, and came to its end: ${told}; the turn went on: ${on}`;
  },
  async 'more-beside'(rig) {
    const [first, second] = await twoReads(rig), other = opt.by === 'terminal' ? 'two.txt' : 'one.txt';
    if (opt.by === 'terminal') rig.pick(/^Yes, allow reading/); else second.yes(opt.by === 'plain' ? {} : suggested(second));
    await sleep(5000);
    return `${opt.by}: 5 s later the other read had run without an answer of its own: ${ran(rig, other)}; it still asked: ${!!rig.dialog()}; its request was closed: ${(other === 'one.txt' ? first : second).closed !== null}`;
  },
  async 'more-agent'(rig) {
    const c = rig.mark('same');
    rig.model('main', [[agent('back')], [bash(c)]]); rig.model('back', [[bash(c)]]);
    await rig.prompt('[[main]] Start an agent, then run it too.');
    await rig.until('both hooks', () => rig.asksOf(c).length === 2); await rig.until('the main one\'s dialog', asks(rig, c)); await sleep(1000);
    const held = rig.asksOf(c).find((a) => a.input.agent_id), mine = rig.asksOf(c).find((a) => !a.input.agent_id);
    if (opt.by === 'terminal') rig.pick(/^Yes, and don.t ask/); else mine.yes(suggested(mine));
    await rig.until('the main one to run', () => rig.ran('same') > 0); await sleep(5000);
    const runs = rig.ran('same'), sent = held.closed === null && held.yes();
    return `${opt.by}: 5 s later the agent's same command had run unasked: ${runs > 1}; its own yes ran it: ${sent && await seen(rig, 'it', () => rig.ran('same') === 2)}`;
  },
  async 'more-late'(rig) {
    const [first, second] = await twoReads(rig, [bash(rig.mark('after'))]);
    second.yes(suggested(second));
    const next = await rig.ask('the next call', 'after'); await rig.until('its dialog', asks(rig, 'after')); await sleep(1500);
    const before = `the first had run by the other's rule: ${ran(rig, 'one.txt')}, its request was ${first.closed === null ? 'open' : 'closed'}`, sent = answer(first);
    const waits = await rig.stays(() => asks(rig, 'after')() && next.closed === null && rig.ran('after') === 0, 5000), own = next.closed === null && next.yes();
    return `${opt.answer}: ${before}; sent: ${sent}; the next still asked for 5 s: ${waits}; its own yes ran it: ${own && await seen(rig, 'it', () => rig.ran('after') === 1)}`;
  },
  async esc(rig) {
    const said = [], busy = Number(opt.load) ? spawn(process.execPath, ['-e', `const { Worker } = require('node:worker_threads');
      for (let i = 0; i < ${Number(opt.load)}; i++) new Worker('for (const end = Date.now() + 240000; Date.now() < end;);', { eval: true });`], { stdio: 'ignore' }) : null;
    try {
      for (const [i, ms] of opt.at.split(',').map(Number).entries()) {
        const f = file(rig, `esc-${i}.txt`);
        rig.model(`esc-${i}`, [[f.write]]); await rig.prompt(`[[esc-${i}]] Write it.`);
        const ask = await rig.ask('the write', `esc-${i}.txt`); await rig.until('its dialog', asks(rig, `esc-${i}.txt`)); await sleep(700);
        const at = rig.at(), key = performance.now();
        // «code» is the same key as a code of its own (CSI u): after a bare Esc more could follow, after that one nothing can.
        if (opt.form === 'no') rig.pick(NO); else rig.press(opt.form === 'code' ? '\x1b[27u' : '\x1b');
        while (performance.now() - key < ms) await new Promise(setImmediate);
        const sent = ask.yes(); await seen(rig, 'the dialog to go', () => !rig.dialog()); await sleep(1500);
        said.push(`${ms} ms: ${sent ? `sent, written: ${f.there()}` : `closed ${ask.closed - at} ms after the key, written: ${f.there()}`}`); rig.log(said.at(-1));
      }
    } finally { busy?.kill('SIGKILL'); }
    return `${opt.form}, ${opt.load} busy threads: ${said.join('; ')}`;
  },
  async 'main-no'(rig) {
    const c = rig.mark('back'), f = file(rig, 'main.txt');
    rig.model('main', [[agent('back')], [f.write]]); rig.model('back', [[bash(c)]]);
    await rig.prompt('[[main]] Start an agent, then write.');
    const held = await rig.ask('the agent\'s command', c), mine = await rig.ask('the write', 'main.txt'); await rig.until('its dialog', asks(rig, 'main.txt')); await sleep(1000);
    if (opt.by === 'hook') mine.no({ interrupt: true }); else if (opt.by === 'no') rig.pick(NO); else rig.press('\x1b');
    await rig.until('its dialog to go', () => !rig.dialog());
    const waits = await rig.stays(() => held.closed === null && !rig.event('SubagentStop') && rig.ran('back') === 0, 4000), sent = held.yes();
    return `${opt.by}: the agent's call stayed held for 4 s: ${waits}; its yes then ran it: ${sent && await seen(rig, 'it', () => rig.ran('back') === 1)}; the write: ${f.there()}`;
  },
  async 'let-go'(rig) {
    const f = file(rig, 'go.txt'); rig.model('go', [[f.write]]); await rig.prompt('[[go]] Write it.');
    const ask = await rig.ask('the write', 'go.txt'); await rig.until('its dialog', asks(rig, 'go.txt')); await sleep(3000);
    const sent = ask.nothing(), stands = await rig.stays(() => asks(rig, 'go.txt')() && !f.there(), 5000); if (stands) rig.pick(YES);
    return `sent: ${sent}; its dialog stood on for 5 s, nothing written: ${stands}; a yes in the terminal then wrote it: ${await seen(rig, 'it', f.there)}`;
  },
  async 'main-limit'(rig) {
    const f = file(rig, 'limit.txt'); rig.model('go', [[f.write]]); await rig.prompt('[[go]] Write it.');
    const ask = await rig.ask('the write', 'limit.txt'); await rig.until('its dialog', asks(rig, 'limit.txt')); await rig.until('its close', () => ask.closed !== null, 60_000);
    const stands = await rig.stays(() => asks(rig, 'limit.txt')() && !f.there(), 5000); if (stands) rig.pick(YES);
    return `closed after ${ask.closed - ask.at} ms; its dialog stood on for 5 s, nothing written: ${stands}; a yes in the terminal then wrote it: ${await seen(rig, 'it', f.there)}`;
  },
  async 'agent-left'(rig) {
    const c = rig.mark('left'); rig.model('main', [[agent('back')]]); rig.model('back', [[bash(c)]]); await rig.prompt('[[main]] Start an agent.');
    const ask = await rig.ask('the agent\'s command', c); await sleep(3000);
    const before = !!rig.dialog(), from = opt.end === 'limit' ? ask.at : rig.at(); if (opt.end !== 'limit') rig.stopHooks(opt.end === 'reset');
    const drawn = await seen(rig, 'its dialog', asks(rig, c), 30_000), after = rig.at() - from, stands = await rig.stays(() => asks(rig, c)() && rig.ran('left') === 0, 5000);
    if (stands) rig.pick(YES);
    return `${opt.end}: a dialog before: ${before}, after: ${drawn} (${after} ms); it stood 5 s, nothing run: ${stands}; a yes in the terminal then ran it: ${await seen(rig, 'it', () => rig.ran('left') === 1)}`;
  },
};

if (!bin || !base || !probes[name]) { console.error('node hook-probes.mjs <claude binary> <folder> <probe>: a probe is one of', Object.keys(probes).join(', ')); process.exit(1); }
let says;
try {
  says = await withRig({ bin, base, work: opt.work, offline: opt.offline, name: `probe-${name}`, mode: opt.mode, holdSeconds: opt.hold ? Number(opt.hold) : undefined }, async (rig) => {
    const s = `${rig.version} · ${process.platform} · ${await probes[name](rig)}`;
    rig.log(`seen: ${s}`);
    return s;
  });
} catch (e) { console.error(e); }
console.log(`SEEN ${name} · ${says ?? 'THE RIG FAILED, no result'}`);
process.exit(process.exitCode || (says ? 0 : 1));
