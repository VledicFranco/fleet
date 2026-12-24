// Slack's markup as plain words, and who a message names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { namesOwner, peopleIn, wordsOf, type Names } from './text.ts';

const names: Names = {
  me: 'U0ME', person: (id) => ({ U0ANA: 'Ana' })[id], channel: (id) => ({ C0PLAN: 'plan' })[id], group: (id) => ({ S0TEAM: 'team' })[id],
};
const words = (raw: string) => wordsOf(raw, names);

test('people, channels, groups, links and dates read as a person would say them', () => {
  assert.equal(words('<@U0ANA> and <@U0ME>, ask <@U0NEW> or <@U0OLD|bo>'), '@Ana and @you, ask @someone or @bo');
  assert.equal(words('<#C0PLAN> <#C0PLAN|plans> <#C0GONE>'), '#plan #plans #a channel');
  assert.equal(words('<!subteam^S0TEAM> <!subteam^S0TEAM|@the-team> <!subteam^S0X>'), '@team @the-team @a group');
  assert.equal(words('<!here> <!channel> <!everyone|everyone>'), '@here @channel @everyone');
  assert.equal(words('<https://a.example/x|the plan>, <https://a.example/y>'), 'the plan, https://a.example/y');
  assert.equal(words('<mailto:someone@example.com>'), 'someone@example.com');
  assert.equal(words('<!date^1392734382^{date} at {time}|18 February, 14:39>'), '18 February, 14:39');
});

test('marks go where Slack reads them as marks, and only there', () => {
  assert.equal(words('*bold*, _italic_ and ~gone~: *_both_* (*this*)'), 'bold, italic and gone: both (this)');
  assert.equal(words('2*3*4 and a_file_name and * this *'), '2*3*4 and a_file_name and * this *');
  assert.equal(words('run `npm *x*` or ```\nlet a = _b_;\n```'), 'run npm *x* or \nlet a = _b_;\n');
  assert.equal(words('&gt; quoted\nfine &amp; done'), '> quoted\nfine & done', 'what is a quote stays one');
});

test('what a person typed is never read as Slack\'s own', () => {
  assert.equal(words('&lt;@U0ME&gt; &lt;https://a.example|x&gt; &amp;lt;'), '<@U0ME> <https://a.example|x> &lt;');
  assert.equal(namesOwner('&lt;@U0ME&gt;', 'U0ME', new Set()), false);
});

test('a message names the owner by name or by a group they are in; calling everybody names nobody', () => {
  const groups = new Set(['S0MINE']);
  const named = (raw: string) => namesOwner(raw, 'U0ME', groups);
  for (const yes of ['hi <@U0ME>', '<@U0ME|sam>!', '<!subteam^S0MINE> help', '<!subteam^S0X> <!subteam^S0MINE|@us>']) assert.equal(named(yes), true, yes);
  for (const no of ['<!here> all', '<!channel>', '<!everyone>', '<@U0ME2>', '<!subteam^S0OTHER>', 'U0ME', '']) assert.equal(named(no), false, no);
  assert.deepEqual(peopleIn('<@U0ANA> <@U0BO|bo> <#C0X> <@not an id>'), ['U0ANA', 'U0BO']);
});

test('a text made to be slow is not: a conversation full of it would stop the whole hub', () => {
  const began = process.cpuUsage(); // what it costs, however long a busy computer makes it wait
  const made = ['.*a', '(*a', '*a.', ' *a', '`', '```', '<', '<@', ' *_~a', '~a ', '<!date^'].map((s) => s.repeat(40_000 / s.length));
  for (let i = 0; i < 20; i++) made.forEach(words);
  const { user, system } = process.cpuUsage(began);
  assert.ok((user + system) / 1000 < 1500);
});
