// What Lysica writes, as her thread sets it (chat.ts blocks, Thread.tsx Rich): the numbers of her lists, her headings, quotes,
// tables, line breaks and addresses, every one of them text nodes and elements of ours, never HTML of hers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { blocks, inline, type Inline } from './chat.ts';
import { Rich } from './Thread.tsx';

const html = (text: string) => renderToStaticMarkup(createElement(Rich, { text, manifest: null }));
const words = (parts: Inline[]) => parts.map((p) => p.v).join('');

test('a numbered list keeps its numbers, also where it goes on after something else', () => {
  const b = blocks('1. shop-api\n2. shop-site\n\nThen:\n\n3. notes\n4) trip\n- a bullet');
  assert.deepEqual(b.map((x) => (x.t === 'ol' ? [x.t, x.start, x.items.map(words)] : x.t === 'ul' ? [x.t, x.items.map(words)] : x.t)),
    [['ol', 1, ['shop-api', 'shop-site']], 'p', ['ol', 3, ['notes', 'trip']], ['ul', ['a bullet']]]);
  assert.match(html('3. notes\n4. trip'), /^<ol start="3"><li>notes<\/li><li>trip<\/li><\/ol>$/);
  assert.deepEqual(blocks('2026. What a year').map((x) => x.t), ['ol'], 'as every reader of markdown has it');
});

test('an item goes on in an indented line; one that begins at the edge is a paragraph', () => {
  const b = blocks('- merge it\n  once it is read\n- leave it\nThat is all.');
  assert.deepEqual(b.map((x) => (x.t === 'ul' ? x.items.map(words) : x.t === 'p' ? words(x.inl) : x.t)), [['merge it\nonce it is read', 'leave it'], 'That is all.']);
});

test('a heading is a line of its own that says it is one', () => {
  assert.deepEqual(blocks('Good morning.\n## Where things **stand**\nAll green.').map((x) => x.t), ['p', 'head', 'p']);
  assert.match(html('## Where things stand'), /^<p class="lys-head" role="heading" aria-level="3">Where things stand<\/p>$/);
  assert.deepEqual(blocks('#58 is done').map((x) => x.t), ['p'], 'an issue\'s number is no heading');
});

test('what she quotes stands apart from her own words', () => {
  assert.deepEqual(blocks('She wrote:\n> Hold it\n> until Friday\nI would.').map((x) => (x.t === 'p' || x.t === 'quote' ? [x.t, words(x.inl)] : x.t)),
    [['p', 'She wrote:'], ['quote', 'Hold it\nuntil Friday'], ['p', 'I would.']]);
  assert.match(html('> Hold it'), /^<blockquote>Hold it<\/blockquote>$/);
});

test('her line breaks stay', () => {
  assert.deepEqual(blocks('Mara, 9:30\nTom, 11:00\n\nThat is it.').map((x) => (x.t === 'p' ? words(x.inl) : x.t)), ['Mara, 9:30\nTom, 11:00', 'That is it.']);
});

test('an address is a link, without the marks of the sentence around it', () => {
  const link = (text: string) => inline(text).filter((p) => p.t === 'link').map((p) => p.v);
  assert.deepEqual(link('See https://example.com/a_b_c#top.'), ['https://example.com/a_b_c#top']);
  assert.deepEqual(link('(at https://example.com/x), or https://example.org/Moon_(satellite)?'), ['https://example.com/x', 'https://example.org/Moon_(satellite)']);
  assert.deepEqual(link('(as in https://example.org/Moon_(satellite)).'), ['https://example.org/Moon_(satellite)']);
  assert.deepEqual(link('no address: ftp://example.com, javascript:alert(1), example.com'), []);
  assert.deepEqual([link('https://example.org/a_(b)).)!)'), link(`https://example.org/a${')'.repeat(50_000)}`)], [['https://example.org/a_(b)'], ['https://example.org/a']], 'however many brackets close after it');
  assert.equal(inline('(at https://example.com/x), then').map((p) => p.v).join(''), '(at https://example.com/x), then', 'no letter is lost');
  // Its own words say the host; one too long to be read at a glance says it after them.
  assert.doesNotMatch(html('https://example.com/a'), /class="host"/);
  assert.match(html(`https://example.com/${'a-long-way/'.repeat(8)}`), /<small class="host"[^>]*>example\.com<\/small>/);
  assert.match(html('https://example.com/a'), /^<p><a href="https:\/\/example\.com\/a" target="_blank" rel="noopener noreferrer">/);
});

test('code, a link and leaning words inside bold words are set as such, and no mark of theirs is left', () => {
  assert.equal(html('**Done: `npm test` passes.** Next'), '<p><b>Done: <code>npm test</code> passes.</b> Next</p>');
  assert.match(html('**[the notes](https://example.com/n)**'), /^<p><b><a href="https:\/\/example\.com\/n"[^>]*>the notes<.*<\/a><\/b><\/p>$/);
  assert.equal(html('**it is _done_** and *`x` too*'), '<p><b>it is <em>done</em></b> and <em><code>x</code> too</em></p>');
  assert.equal(words(inline('**Done: `npm test` passes** at **[the notes](https://example.com/n)**')), 'Done: npm test passes at the notes', 'over her line too');
  assert.deepEqual(inline('**my_config_file.ts** `**as it is**`'), [{ t: 'b', v: 'my_config_file.ts' }, { t: 'text', v: ' ' }, { t: 'code', v: '**as it is**' }], 'what is no mark stays');
  assert.doesNotMatch(html('**<img src=x onerror=alert(1)> `<b>`**'), /<img|<code><b>/);
});

test('a table has its head and its rows, and each cell carries its column\'s name for a narrow panel', () => {
  const said = 'Now:\n| Worker | State |\n|---|:-:|\n| shop-api | **waits** |\n| a \\| b | `x` |\nThat is all.';
  assert.deepEqual(blocks(said).map((x) => (x.t === 'table' ? [x.head.map(words), x.rows.map((r) => r.map(words))] : x.t)), ['p', [['Worker', 'State'], [['shop-api', 'waits'], ['a | b', 'x']]], 'p']);
  assert.match(html(said), /<th>Worker<\/th><th>State<\/th>.*<td data-label="Worker: ">shop-api<\/td><td data-label="State: "><b>waits<\/b><\/td>/);
  assert.deepEqual(blocks('| not a table |\nbut a line').map((x) => x.t), ['p']);
});

test('nothing she writes becomes HTML', () => {
  const evil = '<img src=x onerror=alert(1)>';
  for (const said of [evil, `# ${evil}`, `> ${evil}`, `1. ${evil}`, `| ${evil} |\n|---|\n| ${evil} |`, `https://example.com/${evil}`]) assert.doesNotMatch(html(said), /<img/, said);
});
