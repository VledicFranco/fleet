// Harness library · `capability/`: a model, as one more capability. The request and the reply name no provider: text
// in, text out, the model's id and what the call spent. A backend translates to its provider's wire (the Messages API,
// a command-line client, a script in a test), so a harness written against this runs on any of them, and a model's
// answer is evidence like any other: its root is the model, so ten statements by one model are one witness.
import { capability } from './define.ts';
import { priceOf, type Prices } from './meter.ts';

export interface ModelMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface ModelRequest {
  /** The model's id as its provider names it. */
  model: string;
  system?: string;
  messages: readonly ModelMessage[];
  maxTokens?: number;
  /** A closed word for the trace: what this call is for. */
  purpose?: string;
}

export interface ModelReply {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** What the provider charged, when it says; otherwise the price table decides. */
  usd?: number;
}

export interface ModelApi {
  complete(request: ModelRequest): Promise<ModelReply> | ModelReply;
}

/**
 * List prices per million tokens, input and output. A deployment passes its own table; this one is the default. Edit it
 * with the provider's price list; a model missing here is priced as the dearest row (`priceOf`), never as free.
 */
export const LIST_PRICES: Prices = {
  'claude-haiku-5-5': { inputPerM: 0.1, outputPerM: 0.5 },
  'claude-sonnet-5-5': { inputPerM: 2, outputPerM: 10 },
  'claude-opus-5-5': { inputPerM: 4, outputPerM: 20 },
};

const isReply = (value: unknown): value is ModelReply => typeof value === 'object' && value !== null && typeof (value as ModelReply).text === 'string';
/** More than any one call spends: a count or a cost above it is a broken backend's, and is not believed. */
const MOST = 1e9;
/**
 * A count of tokens a backend really stated: a whole number from one to what no call could reach. Zero is not one (no
 * call sends nothing, and a client that lost the usage says 0), a fraction is not a count, and a number past the
 * bound would overflow once priced.
 */
const counted = (n: unknown): number | undefined => (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MOST ? n : undefined);
/** Tokens a backend did not report, taken from the size of the text at three characters a token: an over-count for most text, never zero. */
const estimated = (value: unknown): number => Math.ceil((JSON.stringify(value) ?? '').length / 3);
/** The fewest tokens a reply of this text can have been: no tokenizer puts 24 characters of text in one token on average. */
const atLeastFor = (text: string): number => Math.ceil(text.length / 24);
/**
 * The fewest input tokens a request is charged for, whatever the backend says: one per 48 characters sent. Below what a
 * prompt read whole from a cache costs at list price (about a tenth of one token per 3.5 characters), so a cache is
 * never over-charged by it, and a backend that says «1 token» for a long prompt is.
 */
const sentAtLeast = (args: unknown): number => Math.ceil((JSON.stringify(args) ?? '').length / 48);
/**
 * The reply a call that did not answer is counted as: what it allowed (`maxTokens`), or this when it set none. A
 * provider may go on writing a reply after the call was abandoned, and bills it, so a call cut short is priced as one
 * that wrote all it could.
 */
const UNANSWERED_REPLY_TOKENS = 4096;
/** The longest reply a call that did not answer is counted as: more than any model writes in one reply. */
const MOST_REPLY_TOKENS = 128_000;
/** The reply a request allowed, as a count: a whole number from one up to the longest, or the default. */
const allowed = (args: unknown): number => {
  const asked = typeof args === 'object' && args !== null ? (args as Partial<ModelRequest>).maxTokens : undefined;
  return Math.min(counted(asked) ?? UNANSWERED_REPLY_TOKENS, MOST_REPLY_TOKENS);
};
/**
 * A cost a backend stated, when it is one: positive, finite, under the bound, and at least a hundredth of what the
 * list says the tokens cost (a provider's discounts, a cache's included, never come to 99 %). Otherwise the list prices it.
 */
const charged = (usd: unknown, listed: number): number | undefined => (typeof usd === 'number' && Number.isFinite(usd) && usd > 0 && usd <= MOST && usd >= listed / 100 ? usd : undefined);

/**
 * The model capability with a price table: a reply that states its cost is believed, one that does not is priced from
 * its tokens, and one that states no tokens either (or states zero) is priced from the size of what was sent and what
 * came back. A backend that reports nothing is therefore still stopped by a limit in dollars; a model that is really
 * free is a row of the price table, never a reply's word. A call is priced as the dearer of the model it asked for and
 * the model its reply names, so a reply cannot make a call cheaper by naming another model; an answer that is not a
 * reply at all is priced from its size at the dearest row; and a call with no answer (the broker prices one cut short
 * by whoever runs it or the deadline this way) is priced from what it sent and the whole reply it allowed (at most
 * 128,000 tokens), at the model it asked for.
 */
export const modelCapability = (prices: Prices = LIST_PRICES) =>
  capability<ModelApi>()({
    name: 'model',
    effect: 'model',
    integrity: 'model',
    rootOf: (_call, _args, result) => (isReply(result) && typeof result.model === 'string' ? `model:${result.model}` : undefined),
    spent: (_call, args, result) => {
      const reply = isReply(result) ? result : undefined;
      const text = reply ? reply.text : (JSON.stringify(result) ?? '');
      const inputTokens = Math.max(counted(reply?.inputTokens) ?? estimated(args), sentAtLeast(args));
      // no answer at all (the broker passes none for a call that did not answer): the reply it allowed
      const outputTokens = result === undefined ? allowed(args) : Math.max(counted(reply?.outputTokens) ?? estimated(text), atLeastFor(text));
      const asked = typeof args === 'object' && args !== null ? (args as Partial<ModelRequest>).model : undefined;
      // with no answer, the model asked for is the one that would have written it; an answer that is no reply, or a
      // reply, is priced at the dearer of that and what it names (none: the dearest row)
      const listed =
        result === undefined
          ? priceOf(prices, asked, inputTokens, outputTokens)
          : Math.max(priceOf(prices, asked, inputTokens, outputTokens), priceOf(prices, reply?.model, inputTokens, outputTokens));
      return { modelCalls: 1, inputTokens, outputTokens, usd: (reply ? charged(reply.usd, listed) : undefined) ?? listed };
    },
  });

/** The model capability at list prices. */
export const MODEL = modelCapability();
