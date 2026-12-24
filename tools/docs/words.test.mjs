// The page has words of its own for whatever the hub or a computer puts in the log (packages/web/src/kit/events.ts), and for each of Lysica's
// tools (packages/web/src/lysica/chat.ts): one without them stands there by its bare name. Read as text, for no package looks into another's files.
// Seen is a kind that stands whole in quotes where it is logged, or in a constant that is logged. Not seen, for they are put together from parts:
// `hook.*`, `release.*`, how a task ended, and of the audits `workstream.*`, most of `plugin.*` and what became of a suggestion that was not sent.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PACKAGES = fileURLToPath(new URL('../../packages/', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(PACKAGES, rel), 'utf8');
const code = (name) => fs.readdirSync(path.join(PACKAGES, name, 'src'), { recursive: true }).filter((f) => /\.ts$/.test(f) && !/\.(test|testkit)\.ts$/.test(f)).map((f) => read(path.join(name, 'src', f)));
const all = (sources, re, is = '') => sources.flatMap((text) => [...text.matchAll(re)].map((m) => is + m[1]));

/** The kinds these files put in the log, as far as they stand there whole: in what logs one, wherever in the call and whichever of two it is, in an event's `kind`, and in a constant that is one. */
function logged(sources) {
  const names = new Map(sources.flatMap((text) => [...text.matchAll(/\bconst ([A-Z_]+) = '(\w+\.[\w.-]+)'/g)].map((m) => [m[1], m[2]])));
  const said = [...all(sources, /\.(?:emit|event|announce|log|settle)\(([^;{]*)/g), ...all(sources, /\bkind: ([^;,{}]*)/g)];
  return new Set([...all(sources, /\b(?:hub|this)\.audit\([^,]+,\s*'([\w.-]+)'/g, 'audit.'), ...all(said, /'([a-z]+\.[\w.-]+)'/g), ...all(said, /\b([A-Z_]{2,})\b/g).flatMap((name) => names.get(name) ?? [])]);
}

test('a kind is seen wherever it stands whole in what logs it: first or second, one of two, and in a constant', () => {
  const hub = "hub.audit(actor, 'card.create', refs); this.hub.event({ kind: stop ? 'lysica.stop.failed' : 'lysica.wake.failed', data }); hub.event({ kind: MEMORY_READ }); export const MEMORY_READ = 'memory.read'; const OTHER = 'prompts.sent';";
  const node = "s.event('session.submit.retry', {}); this.host.emit(s, ready ? 'account.login.complete' : 'account.login.incomplete', { email }); this.settle(id, k, 'cut.resumed', {}); this.announce(t, 'task.started');";
  assert.deepEqual([...logged([hub, node])].sort(), ['account.login.complete', 'account.login.incomplete', 'audit.card.create', 'cut.resumed', 'lysica.stop.failed', 'lysica.wake.failed', 'memory.read', 'session.submit.retry', 'task.started']);
});

test('whatever the hub or a computer puts in the log has a sentence of its own on the page', () => {
  const kinds = logged([...code('hub'), ...code('node')]), words = read('web/src/kit/events.ts');
  assert.ok(kinds.size > 130, `it finds them: ${kinds.size}`);
  // What is told within the hub or a computer and never logged, and what an event from outside is, which the log has as `event.kept`.
  for (const inside of ['session.removed', 'waits.end', 'tasks.ticked', 'schedule.due', 'weather.threshold']) assert.ok(kinds.delete(inside), inside);
  // A sentence in the table, or one made of what the event says. A tone alone is none.
  const table = words.slice(words.indexOf('EVENT_TEXT'), words.indexOf('EVENT_TONE'));
  assert.deepEqual([...kinds].filter((kind) => !table.includes(`  '${kind}': '`) && !words.includes(`e.kind === '${kind}') return `)), []);
});

test('each of Lysica\'s tools has words of its own in her conversation', () => {
  const tools = all(code('mcp'), /\btool\(\s*'(\w+)'/g), words = read('web/src/lysica/chat.ts');
  assert.ok(tools.length > 40, `it finds them: ${tools.length}`);
  assert.deepEqual(tools.filter((tool) => !words.includes(`  ${tool}: [`) && !words.includes(`, ${tool}: [`)), []);
});
