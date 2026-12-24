// The stand-in for Google on the calls the calendar plugin makes: the login, the calendar server with its paging and its
// question to the owner, the secret address, and how each fails. The plugin itself is tested in its own package.
import test from 'node:test';
import assert from 'node:assert/strict';
import { google } from './google.ts';
import { world, type Answer, type Asked } from './provider.ts';

const NOW = new Date('2026-12-16T10:00:00Z'); // a Wednesday
const up = (now = NOW) => google(world(() => now));
type G = ReturnType<typeof up>;
const asked = (url: string, o: Partial<Asked> = {}): Asked => ({ url: new URL(url), method: 'POST', headers: {}, body: '', ...o });
const form = (g: G, path: string, fields: Record<string, string>) => g.answer(asked(`https://oauth2.googleapis.com${path}`, {
  body: new URLSearchParams(fields).toString(),
})) as Answer;
const client = { client_id: 'a', client_secret: 'b' };
const META = { 'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } } };
const raw = (g: G, params: object, headers: Record<string, string> = { authorization: 'Bearer any' }, method = 'tools/call') => g.answer(asked(
  'https://calendarmcp.googleapis.com/mcp/v1',
  { headers: { accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }) }
)) as Answer;
/** The message in an answer, out of a stream or not. */
const message = (a: Answer): any => (typeof a.body === 'string' ? JSON.parse(/^data: (.+)$/m.exec(a.body)![1]) : a.body);
const call = (g: G, name: string, args: object = {}, more: object = {}, token = 'any') => message(raw(
  g, { name, arguments: args, _meta: META, ...more }, { authorization: `Bearer ${token}` }
)).result;
const WEEK = { startTime: '2026-12-16T00:00:00', endTime: '2027-01-05T00:00:00', timeZone: 'UTC', orderBy: 'startTime', pageSize: 250 };
const MINE = { first: 'alex@example.com', other: 'alex.home@example.com' };
const every = (g: G, calendarId: string, token = 'any') => {
  const out: any[] = [];
  let next: string | undefined, pages = 0;
  do {
    const r = call(g, 'list_events', { ...WEEK, calendarId, ...(next ? { pageToken: next } : {}) }, {}, token).structuredContent;
    out.push(...r.events);
    next = r.nextPageToken;
    pages++;
  } while (next);
  return { events: out, pages };
};

test('a code becomes a login that lasts, of the account its text names, and a login becomes a token', () => {
  const g = up();
  const swap = (code: string) => form(g, '/token', {
    ...client, grant_type: 'authorization_code', code, code_verifier: 'v', redirect_uri: 'r',
  }).body as Record<string, string>;
  const [first, other] = [swap('abc'), swap('the-other-one')];
  assert.notEqual(first.refresh_token, other.refresh_token);
  assert.equal(first.scope.split(' ').length, 2);
  const token = form(g, '/token', { ...client, grant_type: 'refresh_token', refresh_token: other.refresh_token }).body as Record<string, string>;
  assert.equal(token.refresh_token, undefined, 'Google gives that one once');
  assert.deepEqual(call(g, 'list_calendars', {}, {}, token.access_token).structuredContent.calendars.map((c: { id: string }) => c.id), [MINE.other]);
  assert.equal(form(g, '/revoke', { token: 'x' }).status, undefined);
});

test('what is missing is refused the way Google does', () => {
  const g = up();
  const error = (a: Answer) => [a.status, (a.body as { error: string }).error];
  assert.deepEqual(error(form(g, '/token', { grant_type: 'refresh_token', refresh_token: 'x' })), [401, 'invalid_client']);
  assert.deepEqual(error(form(g, '/token', { ...client, grant_type: 'refresh_token' })), [400, 'invalid_grant']);
  assert.deepEqual(error(form(g, '/token', { ...client, grant_type: 'authorization_code', code: 'x', redirect_uri: 'r' })), [400, 'invalid_grant']);
  assert.deepEqual(error(form(g, '/revoke', {})), [400, 'invalid_token']);
  for (const headers of [{}, { authorization: 'Bearer ' }]) assert.equal(raw(g, { name: 'list_calendars' }, headers as Record<string, string>).status, 401);
  assert.equal(message(raw(g, {}, undefined, 'tools/other')).error.code, -32601);
  assert.equal(message(raw(g, { name: 'delete_event' })).error.code, -32602, 'there is nothing here to change anything with');
});

test('a call of the newest protocol says its version, method and tool in its headers too, or is refused before its login is looked at', () => {
  const g = up(), version = '2026-07-28';
  const right = { 'mcp-protocol-version': version, 'mcp-method': 'tools/call', 'mcp-name': 'list_calendars' };
  const ask = (headers: Record<string, string>, said: string | null = version) => {
    const a = raw(g, { name: 'list_calendars', _meta: said ? { ...META, 'io.modelcontextprotocol/protocolVersion': said } : META }, headers);
    return [a.status ?? 200, message(a).error?.code];
  };
  const login = { authorization: 'Bearer any' };
  assert.deepEqual(ask({ ...right, ...login }), [200, undefined]);
  assert.deepEqual(ask(right), [401, -32001]);
  for (const name of Object.keys(right)) {
    const { [name]: _, ...less } = right as Record<string, string>;
    for (const headers of [less, { ...less, ...login }, { ...right, ...login, [name]: 'another' }]) assert.deepEqual(ask(headers), [400, -32020], name);
  }
  const older = '2025-06-18', named = { ...login, 'mcp-protocol-version': older };
  for (const headers of [login, named]) assert.deepEqual(ask(headers, null), [200, undefined], 'a body that names no version needs none');
  assert.equal(ask({ ...right, ...login }, null)[0], 400, 'nor may the header name the newest alone');
  for (const headers of [login, named, { ...right, ...named }]) assert.equal(ask(headers, older)[0], 400, 'an older one named in the body is refused');
});

test('the events come in pages, what repeats as its days, in order, as JSON or as a stream', () => {
  const g = up();
  const { events, pages } = every(g, MINE.first);
  assert.ok(pages > 1);
  assert.deepEqual(
    [...events].sort((a, b) => Date.parse(a.start.dateTime ?? a.start.date) - Date.parse(b.start.dateTime ?? b.start.date)).map((e) => e.id),
    events.map((e) => e.id)
  );
  assert.equal(new Set(events.map((e) => e.id)).size, events.length);
  const daily = events.filter((e) => e.recurringEventId);
  assert.equal(daily.length, 13, 'the working days it repeats on');
  assert.match(daily[0].id, /_20261216T083000Z$/);
  assert.ok(events.some((e) => e.start.date && e.availability === 'AVAILABILITY_FREE'));
  const ask = { name: 'list_events', arguments: { ...WEEK, calendarId: MINE.first }, _meta: META };
  assert.equal(raw(g, ask).headers?.['content-type'], 'text/event-stream');
  assert.equal(typeof raw(g, ask, { authorization: 'Bearer any', accept: 'application/json' }).body, 'object');
  const short = call(g, 'list_events', { ...WEEK, calendarId: MINE.first, endTime: '2026-12-17T00:00:00' }).structuredContent.events;
  assert.ok(short.every((e: { start: { dateTime?: string } }) => e.start.dateTime?.startsWith('2026-12-16')), 'only what it was asked for');
});

test('the job and the household share one meeting and have one clash, whatever day of the week it is', () => {
  for (let day = 0; day < 7; day++) oneClash(up(new Date(NOW.getTime() + day * 86_400_000)));
});
function oneClash(g: G): void {
  const job = every(g, MINE.first).events, home = every(g, MINE.other, 'other').events;
  assert.equal(job.filter((e) => home.some((h) => h.id === e.id)).length, 1);
  const busy = (all: any[]) => all.filter((e) => e.start.dateTime && e.availability !== 'AVAILABILITY_FREE' && !e.attendees?.some(
    (a: { self?: boolean; responseStatus: string }) => a.self && a.responseStatus === 'declined'
  ));
  const both = busy(job).flatMap(
    (a) => busy(home).filter((b) => b.id !== a.id && b.start.dateTime < a.end.dateTime && a.start.dateTime < b.end.dateTime).map((b) => [a.summary, b.summary])
  );
  assert.deepEqual(both, [['Budget review', 'Dentist for Mia']]);
}

test('one calendar is only handed over once the owner says yes, to the very call that was asked about', () => {
  const g = up();
  const args = { ...WEEK, calendarId: 'partners@example.com' };
  const first = call(g, 'list_events', args);
  assert.equal(first.resultType, 'input_required');
  const { enum: values, enumNames } = first.inputRequests.approval_choice.params.requestedSchema.properties.approval_choice;
  assert.equal(values.length, enumNames.length);
  const answer = (choice: string, a: object = args) => call(g, 'list_events', a, {
    requestState: first.requestState, inputResponses: { approval_choice: { action: 'accept', content: { approval_choice: choice } } },
  });
  assert.equal(answer('ALLOW_ONCE', { ...args, endTime: '2026-12-29T00:00:00' }).resultType, 'input_required', 'another call is another question');
  assert.deepEqual([answer('DENY_ONCE').isError, answer('DENY_ONCE')._meta['google.com/error'].details[0].reason], [true, 'UserDeniedAction']);
  assert.equal(answer('ALLOW_ONCE').structuredContent.accessRole, 'reader');
  assert.equal(call(g, 'list_events', args).resultType, 'input_required', 'once is once');
  assert.ok(answer('ALLOW_TOOL_ALWAYS').structuredContent.events.length);
  assert.ok(call(g, 'list_events', args).structuredContent.events.length);
  assert.equal(message(raw(up(), { name: 'list_events', arguments: args })).error.code, -32021, 'a client that cannot ask its owner is told so');
});

test('a secret address gives the same week as a feed, and any other address nothing', () => {
  const g = up();
  const get = (path: string) => g.answer(asked(`https://calendar.google.com${path}`, { method: 'GET' })) as Answer;
  const text = String(get('/calendar/ical/alex%40example.com/private-abc/basic.ics').body);
  assert.match(text, /^BEGIN:VCALENDAR\r\n/);
  assert.match(text, /\r\nEND:VCALENDAR\r\n$/);
  assert.equal(text.match(/RRULE:FREQ=WEEKLY/g)?.length, 1);
  assert.match(text, /DTSTART;VALUE=DATE:20261221\r\nDTEND;VALUE=DATE:20261223/);
  assert.ok(text.split('\r\n').every((l) => l.length <= 75));
  assert.match(String(get('/calendar/ical/alex.home%40example.com/private-other/basic.ics').body), /Household/);
  for (const path of ['/calendar/ical/alex%40example.com/basic.ics', '/calendar/ical/a/private-/basic.ics', '/']) assert.equal(get(path).status, 404);
});

test('each failure is Google\'s own', () => {
  const g = up();
  const at = {
    token: asked('https://oauth2.googleapis.com/token'), mcp: asked('https://calendarmcp.googleapis.com/mcp/v1'),
    feed: asked('https://calendar.google.com/calendar/ical/a/private-b/basic.ics', { method: 'GET' }),
  };
  assert.deepEqual(Object.values(at).map((a) => g.fails!('auth', a)!.status), [400, 401, 404]);
  assert.deepEqual(Object.values(at).map((a) => g.fails!('slow', a)!.status), [429, 429, 429]);
  assert.deepEqual(Object.values(at).map((a) => g.fails!('down', a)!.status), [503, 503, 503]);
});
