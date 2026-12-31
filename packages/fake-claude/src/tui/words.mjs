// What Claude writes, told as it is written (the MessageDisplay hook, as 2.1.358 was seen to do: docs/spikes/tui-web/results/2026-12-27-message-display.md): whole lines, a paragraph
// at a time, a code block, a list or a table in one piece, each waited for before the next is drawn; and a turn that a test writes, with words between its steps (FAKE_CLAUDE_ANSWERS).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { COLOR, cwd, sleep } from './config.mjs';
import { S } from './state.mjs';
import { fireHook } from './hooks.mjs';
import { L, render } from './render.mjs';

/** The batches of a message: its paragraphs, each with the empty line behind it. */
export function batches(text) {
  const out = [];
  let open = false;
  for (const part of text.split(/(?<=\n\n)/)) {
    if (open) out[out.length - 1] += part; else out.push(part);
    if ((part.match(/^```/gm) ?? []).length % 2) open = !open;
  }
  return out;
}

/** One message, told whole. (The last of a turn is drawn by the turn itself, as its answer.) */
export async function tell(text, turn_id) {
  const message_id = crypto.randomUUID(), parts = batches(text);
  for (const [index, delta] of parts.entries()) await fireHook('MessageDisplay', { turn_id, message_id, index, final: index === parts.length - 1, delta });
}

/**
 * A turn as a test wrote it, a step in each line:
 * `say <words>`: a message. `write <words>`: the same, not ended yet: the next `write` goes on with it, and `say` ends it.
 * `use <Tool>`: a call of it. `early <Tool> …`: calls of these made together, whose hooks come before the last words that precede them, which are told right after, as was measured.
 * `apart <Tool> …`: the same, where each but the last ends, and the next comes 0.4 s after that, as reads made together can.
 * `refuse <Tool>`: a call that is not allowed to run, which only the end of all that were made together tells (`PostToolBatch`, as was measured of a hook's refusal).
 * `cross <words>`: the answer, whose words are told after the end of the turn, as they can be.
 * `helper <words>`: once this turn is over, a helper in the background hands back these words, and a turn begins with them by itself.
 * `wait <file>`: until that file is in the working folder.
 * `print <bytes>`: written to its terminal as they are, as what a command of a worker's prints can be: a question to the terminal among them.
 * It takes no time to think: what it says of a call comes sooner than any model's.
 * Its last words are the `answer`; null: it was interrupted, which no hook tells. `late`: what is told after Stop.
 */
export async function work(steps, turn_id) {
  let answer = '', stopped = false, message = null, late = null, made = [];
  S.interrupt = () => { stopped = true; };
  const draw = (text) => { S.conv.push(L(`⏺ ${text}`)); render(); };
  const write = async (delta, final) => {
    message ??= { id: crypto.randomUUID(), index: 0, text: '' };
    const { id, index } = message;
    message.index++;
    message.text += delta;
    draw(delta.trimEnd());
    await fireHook('MessageDisplay', { turn_id, message_id: id, index, final, delta });
    answer = message.text;
    if (final) message = null;
  };
  const call = (tool_name) => ({ tool_name, tool_input: {}, tool_use_id: `toolu_${crypto.randomBytes(6).toString('hex')}` });
  const over = (calls) => fireHook('PostToolBatch', { tool_calls: calls.map((c) => ({ ...c, tool_response: '' })) });
  for (let i = 0; i < steps.length && !stopped; i++) {
    const [, verb, what] = /^(\w+) ([\s\S]*)$/.exec(steps[i]), early = verb === 'say' && /^(early|apart) (.+)$/.exec(steps[i + 1] ?? '');
    if (early) for (const c of made = early[2].split(' ').map(call)) {
      await fireHook('PreToolUse', c);
      if (early[1] === 'apart' && c !== made.at(-1)) { await fireHook('PostToolUse', c); await sleep(400); }
    }
    if (verb === 'say') await write(what, true);
    else if (verb === 'write') await write(what, false);
    else if (verb === 'use') { const c = call(what); await fireHook('PreToolUse', c); await fireHook('PostToolUse', c); await over([c]); }
    else if (verb === 'apart') { await fireHook('PostToolUse', made.at(-1)); await over(made); }
    else if (verb === 'refuse') { const c = call(what); await fireHook('PreToolUse', c); await over([c]); }
    else if (verb === 'early') { for (const c of made) await fireHook('PostToolUse', c); await over(made); }
    else if (verb === 'cross') { draw(what); answer = what; late = () => tell(what, turn_id); }
    else if (verb === 'helper') S.queue.push(`<agent-message from="a1">\n[Subagent hand-back] The report follows:\n  ${what}\n</agent-message>`);
    else if (verb === 'print') process.stdout.write(what);
    else if (verb === 'wait') while (!stopped && !fs.existsSync(path.join(cwd, what))) await sleep(20);
  }
  S.interrupt = null;
  if (stopped) S.conv.push(L('  ⎿ \u00a0Interrupted', COLOR.red));
  return { answer: stopped ? null : answer, late };
}
