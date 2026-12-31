// The /usage probe's reading (RFC §4.6, S-11), in a hidden session on the account: wait for the prompt, type /usage,
// accept the panel only once it is fully drawn (footer visible) and the same on two polls in a row, then close it with
// Esc. Reads the screen only; no tokens are spent.
import { classifyScreen, parseUsagePanel, type ParsedUsage } from '@fleet/claude';
import { KEYS } from '@fleet/protocol';
import type { ManagedSession } from '../session/index.ts';
import { sleep } from '../util.ts';

/** `refused`: Claude Code refused this account for its plan, which is then the likeliest reason for a panel without figures. */
export async function readUsagePanel(s: ManagedSession, refused = false): Promise<ParsedUsage> {
  const ready = await s.waitFor((i) => i.state === 'idle' || (i.state === 'gate' && i.gate !== 'trust') || i.state === 'exited' || !s.pty, 45_000);
  if (!s.pty) throw new Error('claude ended before its prompt was there');
  if (!ready || s.info.state !== 'idle') throw new Error(`probe could not reach the prompt (state ${s.info.state}${s.info.gate ? `/${s.info.gate}` : ''})`);
  /** (A question of Claude Code's own can come to stand over its box: nothing typed here may answer it.) */
  const free = async () => { if (classifyScreen(await s.screen()).over) throw new Error('probe met a question over the prompt box'); };
  await sleep(300);
  await free();
  s.write('/usage');
  await sleep(400);
  await free();
  s.write(KEYS.enter);
  let parsed: ParsedUsage | null = null;
  let prev = '';
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    // It ended: the account is being removed, or the node goes down. Nobody waits for a panel that cannot come.
    if (!s.pty) throw new Error('claude ended before its usage panel was read');
    const text = await s.screen();
    const cur = classifyScreen(text).usagePanel ? parseUsagePanel(text) : null;
    const key = cur ? JSON.stringify(cur) : '';
    if (cur && key === prev) { parsed = cur; break; }
    prev = key;
  }
  if (!parsed) throw new Error(refused ? 'Claude Code shows no usage for this account, whose plan it refused. A payment can take a few minutes to count: check again then' : 'usage panel did not render');
  s.write(KEYS.esc);
  return parsed;
}
