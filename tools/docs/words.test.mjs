// The page has words of its own for whatever the hub or a computer puts in the log (packages/web/src/kit/events.ts), and for each of Lysica's
// tools (packages/web/src/lysica/chat.ts): one without them stands there by its bare name. Read as text, for no package looks into another's files.
// A kind that is put together from parts is not seen here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PACKAGES = fileURLToPath(new URL('../../packages/', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(PACKAGES, rel), 'utf8');
const code = (name) => fs.readdirSync(path.join(PACKAGES, name, 'src'), { recursive: true }).filter((f) => /\.ts$/.test(f) && !/\.(test|testkit)\.ts$/.test(f)).map((f) => read(path.join(name, 'src', f)));
const all = (sources, re, is = '') => sources.flatMap((text) => [...text.matchAll(re)].map((m) => is + m[1]));

test('whatever the hub or a computer puts in the log has a sentence of its own on the page', () => {
  const sources = [...code('hub'), ...code('node')], words = read('web/src/kit/events.ts');
  const kinds = new Set([...all(sources, /\bhub\.audit\([^,]+,\s*'([\w.-]+)'/g, 'audit.'), ...all(sources, /\bhost\.(?:emit|event)\([^,]+,\s*'([\w.-]+)'/g), ...all(sources, /\bkind: '(\w+\.[\w.-]+)'/g)]);
  assert.ok(kinds.size > 100, `it finds them: ${kinds.size}`);
  // What an event from outside is; the log has it as `event.kept`.
  for (const outside of ['schedule.due', 'weather.threshold']) assert.ok(kinds.delete(outside), outside);
  assert.deepEqual([...kinds].filter((kind) => !words.includes(`'${kind}'`)), []);
});

test('each of Lysica\'s tools has words of its own in her conversation', () => {
  const tools = all(code('mcp'), /\btool\(\s*'(\w+)'/g), words = read('web/src/lysica/chat.ts');
  assert.ok(tools.length > 40, `it finds them: ${tools.length}`);
  assert.deepEqual(tools.filter((tool) => !words.includes(`  ${tool}: [`) && !words.includes(`, ${tool}: [`)), []);
});
