// A session's domain as the page shows it (A-14, ADR-021): which of the owner's lives a worker works for, by the name the
// owner gave it in their file, where the owner reads who a session is (its card, its row, its panel). The hub decides it
// (`SessionInfo.domain`); the page only says it. A fleet without domains shows nothing of them, as before there were any.
// A task and an objective say theirs in the same words (H-13). Also what the pointer shows over a session's card or row, which may cut its names.
import type { DEFAULT_DOMAIN, DomainBrief, SessionInfo } from '@fleet/protocol';
import { Icon } from './icons.tsx';
import { TAKES_ABOUT } from './takes.tsx';

/** The built-in domain, of what no domain of the file has. Typed as the protocol's, so the two cannot drift, without zod in the bundle. */
const BUILT_IN: typeof DEFAULT_DOMAIN = 'default';

export interface DomainShown {
  /** The hub's word for it. */
  id: string;
  /** What the page says: the name in the owner's file, «No domain» for the built-in one, the id of one the page does not know. */
  name: string;
  /** Said under the pointer: by the tag in a panel, by `sessionAbout` over a card or a row, which may cut the name. */
  about: string;
}

/**
 * The domain of a session, a task or an objective in words, or null: the fleet has no domains (no file, so every worker is in
 * the built-in one), or it has none (Lysica works for all of them, a login or a probe for none, an objective may be in none). An id the hub no longer lists (a session
 * keeps its domain when the file drops it) is shown as it is, never left out.
 */
export function domainShown(s: Pick<SessionInfo, 'domain'> & Partial<Pick<SessionInfo, 'role'>>, domains: readonly DomainBrief[] | undefined): DomainShown | null {
  if (!domains?.length) return null;
  // A worker without one counts as in the built-in domain (SessionInfo.domain).
  const id = s.domain ?? (s.role === 'worker' ? BUILT_IN : undefined);
  if (id === undefined) return null;
  if (id === BUILT_IN) return { id, name: 'No domain', about: 'In none of your domains: no domain of your file has its folder' };
  const d = domains.find((x) => x.id === id);
  return d ? { id, name: d.name, about: `In your domain ${d.name}` } : { id, name: id, about: `In the domain ${id}, which your domains file does not have now` };
}

/**
 * A session's domain beside its folder and account, its icon and its name; nothing when it has none to show. Where it stands
 * says how a long name fits: a card's stylesheet cuts it with «…», a panel wraps it (UX.md, «Contrast and cut text»).
 */
export function DomainTag({ d, size = 13, bold = false, className }: { d: DomainShown | null; size?: number; bold?: boolean; className?: string }) {
  if (!d) return null;
  const Name = bold ? 'b' : 'span';
  return (
    <span className={className} title={d.about} data-testid="session-domain" data-domain={d.id}>
      <Icon name="tag" size={size} /><Name>{d.name}</Name>
    </span>
  );
}

/**
 * What the pointer shows over a session's card or row: its name, its folder's path, its account and its domain, each whole, and what its figures are.
 * Their own button lies over the names they may cut (`.mc-open`, `.row-open`), so it carries this, and no name's own title
 * would ever show there.
 */
export function sessionAbout(s: Pick<SessionInfo, 'name' | 'cwd' | 'state'>, account: string, domain: DomainShown | null): string {
  return [s.name, s.cwd, `Account ${account}`, domain?.about, s.state !== 'exited' && TAKES_ABOUT].filter(Boolean).join('\n');
}
