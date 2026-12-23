// What the owner may write about an account, and how one in a browser stands (E-5, ADR-031), pure. The words are held to
// what Lysica's states-only list can show whole (`asIdentifier`): refused here, while the form is open, never dropped there.
import {
  asIdentifier, CONNECTION_KINDS, CONNECTION_PURPOSE_MAX, CONNECTION_TITLE_MAX, DEFAULT_DOMAIN, withheldFor,
  type BrowserState, type ConnectionKind,
} from '@fleet/protocol';
import { HttpError } from '../errors.ts';

/** Where an account belongs and what it is for, as far as a request says so: null takes it away, absent leaves it. */
export interface Place { domain?: string | null; purpose?: string | null }

/** One line the owner wrote, whole, or 400 with what is wrong in it. */
function lineOf(v: unknown, name: string, max: number): string {
  if (typeof v !== 'string') throw new HttpError(400, `${name} is text`);
  const text = v.trim();
  if (text.length > max) throw new HttpError(400, `${name} is at most ${max} characters`);
  if (text && asIdentifier(text, max) === null) throw new HttpError(400, `${name} holds a character that Lysica is never shown (${withheldFor(text) ?? 'markup or an invisible one'}), so she would not see it at all: leave it out`);
  return text;
}

/**
 * The domain and the purpose a request asks for. A domain is one of the owner's file, or the one the account has already
 * (`was`): a form sent back whole must not fail because the file dropped it. No domain is null, '' or `default`.
 */
export function placeAsked(body: { domain?: unknown; purpose?: unknown }, domains: readonly { id: string }[], was?: string): Place {
  const out: Place = {};
  const { domain, purpose } = body;
  if (domain === null || domain === '' || domain === DEFAULT_DOMAIN) out.domain = null;
  else if (domain !== undefined) {
    if (typeof domain !== 'string' || (domain !== was && !domains.some((d) => d.id === domain))) throw new HttpError(400, noSuchDomain(domains));
    out.domain = domain;
  }
  if (purpose !== undefined) out.purpose = purpose === null ? null : lineOf(purpose, 'what it is for', CONNECTION_PURPOSE_MAX) || null;
  return out;
}

export const noSuchDomain = (domains: readonly { id: string }[]): string => `there is no such domain in the domains file: it has ${domains.map((d) => d.id).join(', ') || 'none'}`;

/** `record` with what was asked written on it; nothing else of it changes. */
export function placed<T extends { domain?: string; purpose?: string }>(record: T, { domain, purpose }: Place): T {
  const out = { ...record };
  if (domain === null) delete out.domain; else if (domain !== undefined) out.domain = domain;
  if (purpose === null) delete out.purpose; else if (purpose !== undefined) out.purpose = purpose;
  return out;
}

export function titleAsked(v: unknown): string {
  const title = lineOf(v, 'the name', CONNECTION_TITLE_MAX);
  if (!title) throw new HttpError(400, 'the name is missing');
  return title;
}

const isKind = (v: unknown): v is ConnectionKind => (CONNECTION_KINDS as readonly unknown[]).includes(v);
export function kindAsked(v: unknown): ConnectionKind {
  if (!isKind(v)) throw new HttpError(400, `kind is one of ${CONNECTION_KINDS.join(', ')}`);
  return v;
}
/** A kind as a record has it: one that a later release wrote reads as `other`, and stays in the record. */
export const kindShown = (v: string): ConnectionKind => (isKind(v) ? v : 'other');

/** The first that applies (protocol BROWSER_STATES). `used`: a session ever had that browser, which a record alone does not say. */
export function browserState(at: { node: { online: boolean } | undefined; used: boolean; agents: boolean; held: boolean }): BrowserState {
  if (!at.node) return 'gone';
  if (!at.used) return 'unused';
  if (!at.agents) return 'closed';
  if (!at.node.online) return 'away';
  return at.held ? 'busy' : 'ready';
}
