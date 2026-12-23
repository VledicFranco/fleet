// Only the page of Claude's own login becomes a button: whole where the terminal's width broke it, and nothing that looks like it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loginLink } from './link.ts';

const screen = (address: string) => [' Browse to the following URL to sign in:', '', ` ${address}`, '', ' Paste code here if prompted > '];
const LONG = `https://claude.ai/oauth/authorize?code=true&client_id=0000&redirect_uri=https%3A%2F%2Fexample.com%2Fback&scope=a%3Ab+c%3Ad&state=${'x'.repeat(60)}`;
/** As a terminal of that width shows it, each row set in by one. */
const broken = (address: string, width: number) => [...address.match(new RegExp(`.{1,${width}}`, 'g'))!].map((row) => ` ${row}`);

test('the address of the login, on each of their hosts and as wide as the terminal is', () => {
  assert.equal(loginLink(screen('https://claude.ai/oauth/authorize?fake=1&code=true')), 'https://claude.ai/oauth/authorize?fake=1&code=true');
  for (const page of ['claude.com/cai/oauth/authorize', 'platform.claude.com/oauth/authorize']) assert.equal(loginLink(screen(`https://${page}?a=1`)), `https://${page}?a=1`);
  for (const width of [30, 42, 78, 118]) assert.equal(loginLink([' Browse to:', '', ...broken(LONG, width), '', ' Paste code here if prompted > ']), LONG, `${width} columns`);
  // Right under it words, not a piece of it.
  assert.equal(loginLink([...broken(LONG, 78), ' Paste code here']), LONG);
});

test('anything else stays text', () => {
  const named = Object.assign(new URL('https://claude.ai/oauth/authorize'), { username: 'owner', password: 'word' }).href;
  for (const address of [
    'http://claude.ai/oauth/authorize?a=1',
    'https://claude.ai.example.com/oauth/authorize', 'https://notclaude.ai/oauth/authorize', 'https://example.com/oauth/claude.ai',
    'https://claude.ai@example.com/oauth/authorize', named, 'https://claude.ai:8443/oauth/authorize',
    'https://docs.claude.com/oauth/authorize', 'https://x.claude.ai/oauth/authorize', 'https://anthropic.com/oauth/authorize',
    'https://сlaude.ai/oauth/authorize', 'https://claude.ai\\@example.com/oauth/authorize', 'https://claude.ai./oauth/authorize',
    'https://code.claude.com/docs/en/security', 'https://claude.ai/shared/oauth/authorize/page', 'javascript:https://claude.ai/oauth/authorize', 'https://claude.ai/oauth/authorize and more words', 'https://',
  ]) assert.equal(loginLink(screen(address)), null, address);
  assert.equal(loginLink([]), null);
});

test('an address whose first rows went off the top of a phone\'s terminal is still whole; one that is all above it is over', () => {
  const rows = [' Browse to:', '', ...broken(LONG, 30), '', ' Paste code here if prompted > '], last = rows.length - 3;
  assert.equal(loginLink(rows, 5), LONG);
  assert.equal(loginLink(rows, last), LONG, 'its last row alone is in sight');
  assert.equal(loginLink(rows, last + 1), null);
  const next = 'https://claude.ai/oauth/authorize?state=2';
  assert.equal(loginLink([...rows, ...screen(next)], last + 1), next, 'the one that is asked for now');
  assert.equal(loginLink([...rows, ...screen(next)], last), next, 'and not an older one whose last row is still in sight');
  // One right under the other, broken at the same width, the older one's last row full.
  const older = LONG.slice(0, 160);
  assert.equal(loginLink([...broken(older, 40), ...broken(LONG, 40)], 3), LONG);
});

test('a host is judged once the address is whole, not by its first row', () => {
  assert.equal(loginLink([' https://claude.ai', ' .example.com/oauth/authorize']), null);
});
