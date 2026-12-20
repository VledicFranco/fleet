// Google in a few lines, for this package's tests: a token service and a calendar server that answer as the plugin needs,
// and can be told to ask first or to fail. The believable week is in @fleet/fake-providers.
import { fakeHost, json, type FakeHost, type FakeHostOptions, type Upstream } from '@fleet/plugin-kit/testing';
import { manifest } from '../index.ts';
import { Config, type Data } from './model.ts';

export const SCOPES = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly';
export const NOW = new Date('2026-12-19T10:00:00Z');
export const google = Config.parse({ how: 'google', clientId: 'a-client' });
export const secrets = { clientSecret: 'a-client-secret', refreshToken: 'a-refresh-token' };

export interface Sent {
  name: string; arguments: Record<string, unknown>; requestState?: string;
  inputResponses?: { approval_choice: { action: string; content?: { approval_choice: string } } }; _meta: Record<string, unknown>
}
export type Raw = Record<string, unknown>;

export const result = (data: object) => ({ resultType: 'complete', structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] });
export const event = (id: string, title: string, start: string, end: string, over: Raw = {}): Raw => ({
  id, summary: title, status: 'confirmed', start: { dateTime: start }, end: { dateTime: end }, ...over,
});
export const whole = (id: string, title: string, start: string, after: string, over: Raw = {}): Raw => ({
  id, summary: title, start: { date: start }, end: { date: after }, availability: 'AVAILABILITY_FREE', ...over,
});
export const ask = (state = 'state-1', values = ['ALLOW_ONCE', 'ALLOW_OWNER_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE']) => ({
  resultType: 'input_required', requestState: state,
  inputRequests: { approval_choice: { method: 'elicitation/create', params: {
    mode: 'form', message: '**Partner days** shared from outside',
    requestedSchema: { type: 'object', required: ['approval_choice'], properties: { approval_choice: {
      type: 'string', title: 'Allow Fleet to use list_events?', enum: values, enumNames: values.map((v) => v.replaceAll('_', ' ').toLowerCase()),
    } } },
  } } },
});
export const denied = {
  resultType: 'complete', isError: true, content: [{ type: 'text', text: 'Action canceled. The user declined the confirmation request.' }],
};

/** `events`: by calendar, its events, or what the server says to a call about it instead. */
export function googleUp(
  events: Record<string, Raw[] | ((sent: Sent) => object)>, o: { token?: () => Response; role?: string; names?: Record<string, string>; sse?: boolean } = {}
): Upstream {
  return (url, init) => {
    const token = { access_token: 'an-access-token', expires_in: 3600, scope: SCOPES, token_type: 'Bearer' };
    if (url.hostname === 'oauth2.googleapis.com') return o.token?.() ?? json(token);
    const call = JSON.parse(init.body ?? '{}') as { id: number; params: Sent };
    const reply = (r: object) => {
      const body = { jsonrpc: '2.0', id: call.id, result: r };
      return o.sse ? new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : json(body);
    };
    if (call.params.name === 'list_calendars') return reply(result({
      calendars: Object.keys(events).map((id) => ({ id, summary: o.names?.[id] ?? id, timeZone: 'Etc/UTC' })),
    }));
    const of = events[String(call.params.arguments.calendarId)];
    return reply(typeof of === 'function' ? of(call.params) : result({ accessRole: o.role ?? 'owner', timeZone: 'Etc/UTC', events: of }));
  };
}

export const host = (o: Partial<FakeHostOptions<Config, Data>> = {}): FakeHost<Config, Data> => fakeHost<Config, Data>({
  config: google, secrets: { ...secrets }, hosts: manifest.hosts, now: NOW, zone: 'Etc/UTC', ...o,
});

/** The calls it made to the calendar server, as they were sent. */
export const sent = (h: FakeHost<Config, Data>): Sent[] => h.calls.filter((c) => c.url.includes('calendarmcp')).map(
  (c) => (JSON.parse(c.body!) as { params: Sent }).params
);
export const form = (h: FakeHost<Config, Data>, n: number): Record<string, string> => Object.fromEntries(new URLSearchParams(
  h.calls.filter((c) => c.url.includes('oauth2'))[n].body!
));
