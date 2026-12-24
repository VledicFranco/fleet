// Google as the calendar plugin sees it: the token service, the Calendar MCP server and the secret iCal address. Two
// made-up accounts share one week around now: a job, and a household (any code or token with «other» in it). One meeting of
// the job clashes with one at home, one is in both, and one calendar of the job is only handed over once the owner says yes.
import type { Answer, Asked, Provider, World } from './provider.ts';

const DAY_MS = 86_400_000;
const SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'];
const FAR = { job: 'alex@example.com', home: 'alex.home@example.com' } as const;
type Account = keyof typeof FAR;

/** `day` counts from today, `from` and `to` are times in UTC; with `days` it is whole days, and that many. */
interface Event {
  id: string; title: string; day: number; from?: string; to?: string; days?: number;
  /** Every working day. */
  daily?: true;
  guests?: string[]; answer?: 'accepted' | 'needsAction' | 'tentative' | 'declined'; place?: string; video?: string; free?: true; type?: string;
}
interface Calendar { id: string; title: string; role: 'owner' | 'reader'; asks?: true; events: Event[] }

const meet = (code: string) => `https://meet.google.com/${code}`;
/** In both accounts, under one id. */
const SCHOOL: Event = {
  id: 'both1schoolmeeting', title: 'Parents\' evening with Mia\'s teacher', day: 2, from: '17:00', to: '17:45', guests: ['sam'], answer: 'accepted',
  place: 'School, room 12',
};

const CALENDARS: Record<Account, Calendar[]> = {
  job: [
    { id: FAR.job, title: 'Alex', role: 'owner', events: [
      {
        id: 'job1standup', title: 'Stand-up', day: 0, from: '08:30', to: '08:45', daily: true, video: meet('abc-defg-hij'), guests: ['ana', 'leo'],
        answer: 'accepted',
      },
      {
        id: 'job2plan', title: 'Plan the spring release', day: 0, from: '10:00', to: '11:00', video: meet('klm-nopq-rst'), guests: ['ana', 'noor'],
        answer: 'accepted',
      },
      { id: 'job3lunch', title: 'Lunch with Noor', day: 0, from: '12:30', to: '13:30', place: 'The corner place', answer: 'accepted', guests: ['noor'] },
      { id: 'job4focus', title: 'Focus: the report', day: 0, from: '14:00', to: '16:00', type: 'FOCUS_TIME' },
      {
        id: 'job5late', title: 'Call with the other time zone', day: 0, from: '19:30', to: '20:15', video: meet('uvw-xyza-bcd'), guests: ['kim'],
        answer: 'needsAction',
      },
      {
        id: 'job6review', title: 'Budget review', day: 1, from: '15:00', to: '16:00', video: meet('efg-hijk-lmn'), guests: ['ana', 'leo', 'kim'],
        answer: 'accepted',
      },
      { id: 'job7one', title: 'One to one with Ana', day: 1, from: '09:30', to: '10:00', guests: ['ana'], answer: 'accepted', video: meet('opq-rstu-vwx') },
      { id: 'job8night', title: 'Servers move to the new rack', day: 3, from: '22:30', to: '23:59', answer: 'tentative', guests: ['leo'] },
      { id: 'job9no', title: 'Optional: town hall', day: 1, from: '15:30', to: '16:30', answer: 'declined', guests: ['kim'] },
      { id: 'joboffsite', title: 'Team days', day: 5, days: 2, free: true },
      SCHOOL,
    ] },
    { id: 'partners@example.com', title: 'Partner projects', role: 'reader', asks: true, events: [
      { id: 'par1kick', title: 'Partners\' week', day: 4, days: 3, free: true },
      { id: 'par2call', title: 'Partners only: weekly call', day: 2, from: '13:00', to: '13:30' },
    ] },
  ],
  home: [
    { id: FAR.home, title: 'Household', role: 'owner', events: [
      { id: 'home1run', title: 'Run with Sam', day: 0, from: '06:30', to: '07:15' },
      { id: 'home2pick', title: 'Pick up Mia from training', day: 0, from: '16:30', to: '17:15', place: 'Sports hall' },
      { id: 'home3dinner', title: 'Dinner with Leo and Iris', day: 0, from: '18:00', to: '19:30' },
      { id: 'home4dentist', title: 'Dentist for Mia', day: 1, from: '15:15', to: '16:00', place: 'Station road 4' },
      { id: 'home5plumber', title: 'The plumber comes', day: 4, from: '10:30', to: '12:00' },
      { id: 'home6birthday', title: 'Iris\'s birthday', day: 1, days: 1, free: true },
      { id: 'home7bins', title: 'Paper bins out', day: 0, days: 1, free: true },
      SCHOOL,
    ] },
  ],
};

const dayText = (d: Date) => d.toISOString().slice(0, 10);
interface Instance { event: Event; start: Date; end: Date; repeated: boolean }

/** A calendar's events spread out over [from, to), as Google does. */
function spread(w: World, events: readonly Event[], from: number, to: number): Instance[] {
  return events.flatMap((event) => {
    const days = event.daily ? Array.from({ length: 22 }, (_, i) => i - 5).filter((d) => ![0, 6].includes(w.at(d, '12:00').getUTCDay())) : [event.day];
    return days.map((d) => ({
      event, repeated: event.daily === true, start: w.at(d, event.from ?? '00:00'),
      end: event.days ? w.at(d + event.days, '00:00') : w.at(d, event.to ?? event.from ?? '00:00'),
    }));
  }).filter((i) => i.end.getTime() > from && i.start.getTime() < to).sort((a, b) => a.start.getTime() - b.start.getTime());
}

const person = (name: string) => ({ email: `${name}@example.com`, displayName: name[0].toUpperCase() + name.slice(1) });

/** An event with the fields of the server's own schema. */
function shown({ event: e, start, end, repeated }: Instance, owner: string): Record<string, unknown> {
  const stamp = start.toISOString().replace(/[-:]|\.\d+/g, '');
  const at = (d: Date) => (e.days ? { date: dayText(d) } : { dateTime: d.toISOString().replace('.000', ''), timeZone: 'UTC' });
  const me = { email: owner, self: true, responseStatus: e.answer ?? 'accepted' };
  return {
    id: repeated ? `${e.id}_${stamp}` : e.id, status: e.answer === 'tentative' ? 'tentative' : 'confirmed', summary: e.title, start: at(start), end: at(end),
    availability: e.free ? 'AVAILABILITY_FREE' : 'AVAILABILITY_BUSY', eventType: e.type ?? 'DEFAULT',
    htmlLink: `https://www.google.com/calendar/event?eid=${e.id}`,
    created: '2026-01-05T09:00:00Z', updated: '2026-01-05T09:00:00Z', creator: person('ana'), organizer: person('ana'),
    ...(e.place ? { location: e.place } : {}), ...(repeated ? { recurringEventId: e.id, originalStartTime: at(start) } : {}),
    ...(e.video ? { conferenceData: { solutionName: 'Google Meet', videoEntryPoint: { uri: e.video } }, conferenceUrl: e.video } : {}),
    ...(e.guests ? { attendees: [me, ...e.guests.map((g) => ({ ...person(g), responseStatus: 'accepted' }))] } : {}),
  };
}

// ------------------------------------------------------------ the iCal feed
const folded = (l: string) => l.replace(/(.{70})(?=.)/g, '$1\r\n ');
const escaped = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`);
function feed(w: World, c: Calendar): string {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '');
  const day = (d: Date) => dayText(d).replaceAll('-', '');
  const lines = c.events.flatMap((e) => {
    // A rule's first day is a working day a few weeks back.
    const first = e.daily ? [-28, -27, -26].map((d) => w.at(d, '12:00')).findIndex((d) => ![0, 6].includes(d.getUTCDay())) - 28 : e.day;
    const said = e.answer === 'needsAction' ? 'NEEDS-ACTION' : e.answer?.toUpperCase();
    const start = w.at(first, e.from ?? '00:00'), end = e.days ? w.at(first + e.days, '00:00') : w.at(first, e.to ?? '00:00');
    return [
      'BEGIN:VEVENT', e.days ? `DTSTART;VALUE=DATE:${day(start)}` : `DTSTART:${stamp(start)}`, e.days ? `DTEND;VALUE=DATE:${day(end)}` : `DTEND:${stamp(end)}`,
      ...(e.daily ? ['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'] : []), `DTSTAMP:${stamp(w.now())}`, `UID:${e.id}@google.com`,
      ...(e.answer ? [`ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${said};CN=Alex:mailto:${c.id}`] : []),
      ...(e.video ? [`X-GOOGLE-CONFERENCE:${e.video}`] : []), 'CREATED:20260105T090000Z', 'DESCRIPTION:', 'LAST-MODIFIED:20260105T090000Z',
      ...(e.place ? [`LOCATION:${escaped(e.place)}`] : []), 'SEQUENCE:0', `STATUS:${e.answer === 'tentative' ? 'TENTATIVE' : 'CONFIRMED'}`,
      `SUMMARY:${escaped(e.title)}`, `TRANSP:${e.free ? 'TRANSPARENT' : 'OPAQUE'}`, 'END:VEVENT',
    ];
  });
  return [
    'BEGIN:VCALENDAR', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${escaped(c.title)}`, 'X-WR-TIMEZONE:UTC', ...lines, 'END:VCALENDAR', '',
  ].map(folded).join('\r\n');
}

// ------------------------------------------------------------ the services
const NOT_FOUND: Answer = {
  status: 404, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: '<!DOCTYPE html><html><title>Error 404 (Not Found)</title></html>',
};
const refused = (error: string, description: string, status = 400): Answer => ({ status, body: { error, error_description: description } });
const CHOICES = {
  ALLOW_ONCE: 'Allow once', ALLOW_OWNER_ALWAYS: 'Always allow for this owner', ALLOW_TOOL_ALWAYS: 'Always allow this tool', DENY_ONCE: 'Don\'t allow',
};
const DENIED = 'Action canceled. The user declined the confirmation request.';

interface Call {
  id?: number | string; method?: string;
  params?: {
    name?: string; arguments?: Record<string, unknown>; requestState?: string;
    inputResponses?: { approval_choice?: { action?: string; content?: { approval_choice?: string } } }; _meta?: Record<string, unknown>
  }
}

/**
 * From this version of the protocol on, a call says its version, method and tool in its headers too, and Google looks at them
 * before the login. So its server answered on 2026-12-24. Only a call whose body names no version needs none of them, and one
 * whose body names an older version is refused whatever its headers say.
 */
const HEADERS_SINCE = '2026-07-28';
function saysSo(headers: Asked['headers'], call: Call): boolean {
  const header = headers['mcp-protocol-version'], body = call.params?._meta?.['io.modelcontextprotocol/protocolVersion'];
  if (body === undefined) return header !== HEADERS_SINCE;
  return body === HEADERS_SINCE && header === body && headers['mcp-method'] === call.method && headers['mcp-name'] === call.params?.name;
}

export const google = (w: World): Provider => {
  /** The accounts whose owner said «always». */
  const always = new Set<Account>();
  const accountOf = (secret: string): Account => (secret.includes('other') ? 'home' : 'job');

  function token(form: URLSearchParams): Answer {
    if (!form.get('client_id') || !form.get('client_secret')) return refused('invalid_client', 'The OAuth client was not found.', 401);
    const grant = form.get('grant_type');
    const given = grant === 'authorization_code' ? form.get('code') : form.get('refresh_token');
    if (grant !== 'authorization_code' && grant !== 'refresh_token') return refused('unsupported_grant_type', 'Invalid grant_type');
    if (!given) return refused('invalid_grant', 'Bad Request');
    if (grant === 'authorization_code' && !form.get('code_verifier')) return refused('invalid_grant', 'Missing code verifier.');
    if (grant === 'authorization_code' && !form.get('redirect_uri')) return refused('redirect_uri_mismatch', 'Bad Request');
    const name = accountOf(given) === 'home' ? 'other' : 'first';
    return {
      headers: { 'cache-control': 'no-store' },
      body: {
        access_token: `stand-in-access-${name}`, expires_in: 3599, scope: SCOPES.join(' '), token_type: 'Bearer',
        ...(grant === 'authorization_code' ? { refresh_token: `stand-in-refresh-${name}` } : {}),
      },
    };
  }

  const ask = (args: Record<string, unknown>) => ({
    resultType: 'input_required',
    requestState: JSON.stringify({ elicitationId: 'stand-in', requestBinding: Buffer.from(JSON.stringify(args)).toString('base64') }),
    inputRequests: { approval_choice: { method: 'elicitation/create', params: {
      mode: 'form', message: '**Partner projects**  \nShared by an account outside your organization',
      requestedSchema: {
        type: 'object', required: ['approval_choice'],
        properties: {
          approval_choice: {
            type: 'string', title: 'Allow Fleet to use list_events for this owner?', enum: Object.keys(CHOICES), enumNames: Object.values(CHOICES),
          },
        },
      },
    } } },
  });

  /** Null: no such tool. */
  function tool(account: Account, p: NonNullable<Call['params']>): Record<string, unknown> | null {
    const args = p.arguments ?? {};
    const size = Math.min(Number(args.pageSize ?? 100), 8), skip = Number(args.pageToken ?? 0); // pages smaller than asked for, as it may
    const page = <T>(all: readonly T[]) => ({ of: all.slice(skip, skip + size), next: skip + size < all.length ? { nextPageToken: String(skip + size) } : {} });
    const done = (data: object) => ({ resultType: 'complete', content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
    const fails = (text: string, reason?: string) => {
      const details = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'mcp.googleapis.com' }];
      const error = { code: 400, message: text, status: 'FAILED_PRECONDITION', details };
      return { resultType: 'complete', isError: true, content: [{ type: 'text', text }], ...(reason ? { _meta: { 'google.com/error': error } } : {}) };
    };
    if (p.name === 'list_calendars') {
      const { of, next } = page(CALENDARS[account]);
      return done({ calendars: of.map((c) => ({ id: c.id, summary: c.title, timeZone: 'UTC' })), ...next });
    }
    if (p.name !== 'list_events') return null;
    const c = CALENDARS[account].find((x) => x.id === (args.calendarId ?? FAR[account]));
    if (!c) return fails('Not Found');
    if (c.asks && !always.has(account)) {
      const state = p.requestState, choice = p.inputResponses?.approval_choice;
      if (!choice || state !== ask(args).requestState) return ask(args);
      const said = choice.action === 'accept' ? choice.content?.approval_choice ?? '' : 'DENY_ONCE';
      if (!said.startsWith('ALLOW_')) return fails(DENIED, 'UserDeniedAction');
      if (said.endsWith('_ALWAYS')) always.add(account);
    }
    // A time without an offset is in `timeZone`: only UTC is asked for here.
    const at = (v: unknown, or: number) => (typeof v === 'string' ? Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(v) ? v : `${v}Z`) : or);
    const from = at(args.startTime, w.now().getTime()), to = at(args.endTime, from + 7 * DAY_MS);
    if (!(to > from)) return fails('The specified time range is empty.');
    const { of, next } = page(spread(w, c.events, from, to));
    return done({
      accessRole: c.role, defaultReminders: [], events: of.map((i) => shown(i, FAR[account])), summary: c.title, timeZone: 'UTC',
      updated: w.ago(90).toISOString(), ...next,
    });
  }

  function mcp(asked: Asked): Answer {
    let call: Call;
    try { call = JSON.parse(asked.body) as Call; } catch {
      return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } } };
    }
    if (!saysSo(asked.headers, call)) return {
      status: 400, body: { jsonrpc: '2.0', id: call.id ?? null, error: { code: -32020, message: 'Header mismatch' } },
    };
    const bearer = /^Bearer (.+)$/.exec(asked.headers.authorization ?? '')?.[1]?.trim();
    if (!bearer) return {
      status: 401, headers: { 'www-authenticate': 'Bearer realm="https://accounts.google.com/"' },
      body: { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Request is missing required authentication credential.' } },
    };
    const rpc = (rest: object): Answer => {
      const body = { jsonrpc: '2.0', id: call.id ?? null, ...rest };
      // The calendars come as JSON and the events as a stream: a client has to read both.
      if (call.params?.name !== 'list_events' || !asked.headers.accept?.includes('text/event-stream')) return { body };
      return { headers: { 'content-type': 'text/event-stream' }, body: `event: message\ndata: ${JSON.stringify(body)}\n\n` };
    };
    if (call.method !== 'tools/call' || !call.params) return rpc({ error: { code: -32601, message: 'Method not found' } });
    const result = tool(accountOf(bearer), call.params);
    if (!result) return rpc({ error: { code: -32602, message: 'Unknown tool' } });
    const can = call.params._meta?.['io.modelcontextprotocol/clientCapabilities'] as { elicitation?: object } | undefined;
    if (result.resultType === 'input_required' && !can?.elicitation) return rpc({
      error: {
        code: -32021, message: 'Action could not be completed. This action requires user confirmation, which this client does not support.',
        data: { requiredCapabilities: { elicitation: { form: {} } } },
      },
    });
    return rpc({ result });
  }

  return {
    name: 'google',
    seeds: [['Job', 'seed'], ['Home', 'seed-other']].map(([title, code]) => ({ plugin: 'calendar', title, values: { how: 'google', clientId: 'seed.apps.googleusercontent.com', clientSecret: `stand-in-${code}` }, code })),
    hosts: ['oauth2.googleapis.com', 'calendarmcp.googleapis.com', 'calendar.google.com'],
    answer(asked) {
      const { hostname, pathname } = asked.url;
      if (hostname === 'oauth2.googleapis.com' && asked.method === 'POST') {
        const form = new URLSearchParams(asked.body);
        if (pathname === '/token') return token(form);
        if (pathname === '/revoke') return form.get('token') ? { body: {} } : refused('invalid_token', 'Token expired or revoked');
      }
      if (hostname === 'calendarmcp.googleapis.com' && asked.method === 'POST' && pathname === '/mcp/v1') return mcp(asked);
      const secret = hostname === 'calendar.google.com' && asked.method === 'GET'
        ? /^\/calendar\/ical\/[^/]+\/private-([^/]+)\/basic\.ics$/.exec(pathname)?.[1] : undefined;
      if (secret) return {
        headers: { 'content-type': 'text/calendar; charset=UTF-8', 'cache-control': 'no-cache, no-store, max-age=0, must-revalidate' },
        body: feed(w, CALENDARS[accountOf(pathname)][0]),
      };
      return NOT_FOUND;
    },
    fails(mode, asked) {
      const { hostname } = asked.url;
      if (mode === 'auth') {
        // A login that was taken back; a secret address that was reset is simply gone.
        if (hostname === 'oauth2.googleapis.com') return refused('invalid_grant', 'Token has been expired or revoked.');
        if (hostname === 'calendar.google.com') return NOT_FOUND;
        return {
          status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' },
          body: { error: { code: 401, message: 'Request had invalid authentication credentials.', status: 'UNAUTHENTICATED' } },
        };
      }
      if (mode === 'slow') return {
        status: 429, headers: { 'retry-after': '30' },
        body: {
          error: { code: 429, message: 'Quota exceeded for quota metric \'Queries\' and limit \'Queries per minute per user\'.', status: 'RESOURCE_EXHAUSTED' },
        },
      };
      return { status: 503, body: { error: { code: 503, message: 'The service is currently unavailable.', status: 'UNAVAILABLE' } } };
    },
  };
};
