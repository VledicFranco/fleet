// A rule in the words the owner grants (H-10), pure. They are Fleet's own, made of the act's kind, the domain's name as the owner's
// file has it and the limit: no word of Lysica's, a worker's or anybody's from outside gets in. Saying a rule in other words here makes
// every rule that stands one the owner is asked about again (`changed`), as they never read these.
import { DEFAULT_DOMAIN, type DomainBrief, type RuleKind, type RuleLimit } from '@fleet/protocol';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Which workers a domain's id stands for now, or null when the owner's file has no such domain any more. */
function whose(domain: string, domains: readonly DomainBrief[]): string | null {
  if (domain === DEFAULT_DOMAIN) return domains.length ? 'any worker that is in none of your domains' : 'any worker';
  const named = domains.find((d) => d.id === domain);
  return named ? `any worker of ${named.name}` : null;
}

/** What each kind of rule says, up to its limit in numbers of times and days, which every kind has. */
const SAYS: Record<RuleKind, (whom: string, limit: RuleLimit) => string> = {
  'session.stop': (whom, { idleHours }) => `end ${whom}, one you started too, once it has done nothing for ${count(idleHours, 'hour')}. What it left running ends with it.`,
};

/** The rule as it reads now, or null when its domain is gone. */
export function ruleWords(kind: RuleKind, domain: string, limit: RuleLimit, domains: readonly DomainBrief[]): string | null {
  const whom = whose(domain, domains);
  return whom && `Without asking you, ${SAYS[kind](whom, limit)} At most ${limit.perDay} in 24 hours, for ${count(limit.days, 'day')}.`;
}
