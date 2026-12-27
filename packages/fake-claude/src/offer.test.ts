// The offer that stands over the prompt box (docs/spec.md «Screens fake-claude must reproduce»): the one menu that does not take the box's place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAIN, seed, settingsFor, sleep, start, tmp } from './pty.testkit.ts';

test('a turn told «… then offer» ends with an offer over the prompt box, which stays drawn: a prompt typed there is lost, a digit, an Enter or Esc ends it, and the conversation says which', async () => {
  const configDir = tmp('fc-offer-'), cwd = tmp('fc-offercwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('offer'))] });
  try {
    await s.waitFor(MAIN);
    for (const [keys, took] of [['2', 'Took the offer: Not now'], ['\x1b[B\x1b[B\r', "Took the offer: Don't show again"], ['\x1b', 'Left the offer']] as const) {
      await s.type('hello then offer');
      await s.type('\r');
      await s.waitFor(/ {2}❯ 1\. Yes\n {4}2\. Not now\n {4}3\. Don't show again\n\n {2}enter to confirm · esc to cancel\n─{10,}\n❯ *\n─{10,}/);
      s.p.write('\x1b[200~lost\x1b[201~'); // (draws nothing, which `type` would wait for)
      await sleep(80);
      await s.type(keys);
      await s.waitFor(new RegExp(took));
      assert.doesNotMatch(s.screen(), /lost|enter to confirm/);
    }
  } finally { await s.kill(); }
});
