// Harness library · `evals/`: a model that says what a test wrote. A backend for the model capability whose replies
// come from a function of the request, with token counts read off the text, so a harness driven by a model runs in a
// test with no network, costs nothing and answers the same every time. It also keeps every request it was sent: what a
// test reads to assert what a model was, and was not, shown.
import type { ModelApi, ModelReply, ModelRequest } from '../capability/index.ts';

export interface ScriptedModel extends ModelApi {
  /** Every request received, in order. */
  readonly requests: ModelRequest[];
}

const tokens = (text: string): number => Math.ceil(text.length / 4);

/** A model whose reply to each request is `reply(request, n)`, `n` counting its calls from 0. An object is sent as JSON. */
export function scriptedModel(reply: (request: ModelRequest, n: number) => string | object, opts: { usdPerCall?: number } = {}): ScriptedModel {
  const requests: ModelRequest[] = [];
  return {
    requests,
    complete(request: ModelRequest): ModelReply {
      const n = requests.length;
      requests.push(request);
      const out = reply(request, n);
      const text = typeof out === 'string' ? out : JSON.stringify(out);
      const input = tokens(`${request.system ?? ''}${request.messages.map((m) => m.text).join('')}`);
      return { text, model: request.model, inputTokens: input, outputTokens: tokens(text), ...(opts.usdPerCall !== undefined ? { usd: opts.usdPerCall } : {}) };
    },
  };
}

/** A model that gives each reply of a list in turn, and the last one from then on. */
export const replies = (list: readonly (string | object)[]): ScriptedModel => scriptedModel((_request, n) => list[Math.min(n, list.length - 1)] ?? '{}');

/** The text of a request as the model reads it: its system prompt and every turn. What a test searches for a leak. */
export const shownTo = (request: ModelRequest): string => `${request.system ?? ''}\n${request.messages.map((m) => m.text).join('\n')}`;
