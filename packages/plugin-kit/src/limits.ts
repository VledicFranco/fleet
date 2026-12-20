// What Fleet refuses whatever a plugin asks of its context (ADR-017 §5): one home, so that the stand-in a plugin is tested
// with refuses what the hub does, and says it in the same words.
import { hostAllowed } from './define.ts';

const REASONS = {
  address: 'it asked for an address its manifest does not name (https, to one of `hosts`, with no port and no name in it)',
  size: 'it saved more than 4 MiB, or nothing',
  collection: 'a collection is named with a letter, then up to 40 letters, digits, - and _',
  over: 'it went on after its call was over',
  removed: 'its connection was removed',
  late: 'it took too long',
} as const;

/** Its words are Fleet's own, one of a few, never what it was given: the hub's log and the owner's page carry them. */
export class NotAllowed extends Error {
  override name = 'NotAllowed';
  readonly why: string;
  constructor(what: keyof typeof REASONS) { super(REASONS[what]); this.why = REASONS[what]; }
}

/** Where `ctx.fetch` may go. */
export function addressOf(address: string, hosts: readonly string[]): URL {
  const url = URL.parse(address);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !hostAllowed(url.hostname, hosts)) throw new NotAllowed('address');
  return url;
}

const MAX_DATA = 4 * 1024 * 1024;
/** What `ctx.save` was given, as it is kept. */
export function savedOf(data: unknown): string {
  const json = JSON.stringify(data) as string | undefined;
  if (json === undefined || json.length > MAX_DATA) throw new NotAllowed('size');
  return json;
}

/** The name of one of its collections (`ctx.state`). */
export function collectionOf(name: string): string {
  if (!/^[a-z][\w-]{0,40}$/i.test(name)) throw new NotAllowed('collection');
  return name;
}
