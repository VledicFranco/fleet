// Google's Calendar MCP server spoken to as one stateless call at a time: a question out, and one of three answers back:
// the data, a question for the owner, or a reason why not. No session is kept and no library is needed.
import { plain, z } from '@fleet/plugin-kit';
import { asOwner, coded, refusal } from './google-login.ts';
import type { Ask, Ctx } from './model.ts';

const SERVER = 'https://calendarmcp.googleapis.com/mcp/v1';
const VERSION = '2026-07-28';
const META = {
  'io.modelcontextprotocol/protocolVersion': VERSION,
  'io.modelcontextprotocol/clientInfo': { name: 'Fleet', version: '1' },
  // Without this Google refuses what needs the owner's yes, instead of asking for it.
  'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
};

export type Args = Record<string, string | number>;
export type Reply =
  | { kind: 'data'; data: unknown }
  | { kind: 'ask'; ask: Ask; requestState: string }
  | { kind: 'no'; why: 'denied' | 'administrator' | 'other' };

const Field = z.object({ title: z.string().nullish(), enum: z.array(z.string()), enumNames: z.array(z.string()).nullish() });
const Result = z.object({
  resultType: z.string().nullish(), isError: z.boolean().nullish(), structuredContent: z.unknown().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().nullish() })).nullish(),
  requestState: z.string().nullish(),
  inputRequests: z.object({
    approval_choice: z.object({
      params: z.object({ message: z.string().nullish(), requestedSchema: z.object({ properties: z.object({ approval_choice: Field }) }) }),
    }),
  }).nullish().catch(null),
  _meta: z.object({ 'google.com/error': z.object({ details: z.array(z.object({ reason: z.string().nullish() })).nullish() }).nullish() }).nullish(),
});
type Result = z.infer<typeof Result>;
const Message = z.object({ id: z.union([z.number(), z.string()]).nullish(), result: z.unknown().optional(), error: z.object({ code: z.number() }).nullish() });

/** The messages in an answer: one JSON body, or an event stream with one in each event's `data` lines. */
export function messagesIn(type: string, body: string): unknown[] {
  if (!type.includes('text/event-stream')) return [JSON.parse(body)];
  const dataOf = (event: string) => event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
  return body.split(/\r?\n\r?\n/).map(dataOf).filter(Boolean).map((d) => JSON.parse(d) as unknown);
}

const words = (r: Result): string => (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');

function reasonOf(r: Result): 'denied' | 'administrator' | 'other' {
  const reason = r._meta?.['google.com/error']?.details?.map((d) => d.reason).find(Boolean) ?? '';
  const said = words(r);
  if (reason === 'UserDeniedAction' || /user declined/i.test(said)) return 'denied';
  if (reason === 'AdminPolicyBlock' || /administrator has blocked/i.test(said)) return 'administrator';
  return 'other';
}

/** Its bold and code marks are for a page that draws them; here it is plain text. */
const unmarked = (s: unknown, max: number) => plain(String(s ?? '').replace(/\*\*|__|`/g, ''), max, true);

function replyOf(r: Result): Reply {
  if (r.resultType === 'input_required') {
    const p = r.inputRequests?.approval_choice.params;
    // A question of another shape costs the calendar it is about, not the whole account.
    if (!p || !r.requestState) return { kind: 'no', why: 'other' };
    const f = p.requestedSchema.properties.approval_choice;
    const choices = f.enum.map((value, i) => ({ value, label: plain(f.enumNames?.[i], 40) || plain(value.replaceAll('_', ' ').toLowerCase(), 40) }));
    return { kind: 'ask', ask: { question: unmarked(f.title, 300), message: unmarked(p.message, 1500), choices }, requestState: r.requestState };
  }
  if (r.isError) return { kind: 'no', why: reasonOf(r) };
  return { kind: 'data', data: r.structuredContent ?? JSON.parse(words(r)) };
}

/** `answer`: the owner's choice, with the state Google gave. The arguments have to be the very ones it was asked about. */
export async function callTool(
  ctx: Ctx, name: 'list_calendars' | 'list_events', args: Args, answer?: { requestState: string; choice: string }
): Promise<Reply> {
  const said = answer && { approval_choice: { action: 'accept', content: { approval_choice: answer.choice } } };
  const method = 'tools/call', params = { name, arguments: args, _meta: META, ...(answer ? { requestState: answer.requestState, inputResponses: said } : {}) };
  const res = await asOwner(ctx, (token) => ctx.fetch(SERVER, {
    method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': VERSION,
      // This version wants both beside the body: without them Google refuses the call before it looks at the login.
      'mcp-method': method, 'mcp-name': name,
    },
  }));
  // An answer it does not take (it came too late, or was for other arguments) is to be asked for anew.
  if (answer && res.status === 400) return { kind: 'no', why: 'other' };
  if (!res.ok) throw await refusal(res, ctx.now());
  const message = messagesIn(res.headers.get('content-type') ?? '', await res.text())
    .map((m) => Message.parse(m)).find((m) => m.id !== undefined && m.id !== null && (m.result !== undefined || m.error));
  if (answer && message?.error) return { kind: 'no', why: 'other' };
  if (!message || message.error) throw coded('Google\'s calendar server answered with an error', `rpc${message?.error?.code ?? '-none'}`);
  return replyOf(Result.parse(message.result));
}
