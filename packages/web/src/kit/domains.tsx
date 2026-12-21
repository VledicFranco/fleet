// A session's domain as the page shows it (A-14, ADR-021): which of the owner's lives a worker works for, by the name the
// owner gave it in their file, where the owner reads who a session is (its card, its row, its panel). The hub decides it
// (`SessionInfo.domain`); the page only says it. A fleet without domains shows nothing of them, as before there were any.
import type { DEFAULT_DOMAIN, DomainBrief, SessionInfo } from '@fleet/protocol';
import { Icon } from './icons.tsx';

/** The built-in domain, of what no domain of the file has. Typed as the protocol's, so the two cannot drift, without zod in the bundle. */
const BUILT_IN: typeof DEFAULT_DOMAIN = 'default';

export interface DomainShown {
  /** The hub's word for it. */
  id: string;
  /** What the page says: the name in the owner's file, «No domain» for the built-in one, the id of one the page does not know. */
  name: string;
  /** Said under the pointer: the whole name, which a card may cut. */
  about: string;
}

/**
 * A session's domain in words, or null: the fleet has no domains (no file, so every worker is in the built-in one), or the
 * session has none (Lysica works for all of them, a login or a probe for none). An id the hub no longer lists (a session
 * keeps its domain when the file drops it) is shown as it is, never left out.
 */
export function domainShown(s: Pick<SessionInfo, 'domain' | 'role'>, domains: readonly DomainBrief[] | undefined): DomainShown | null {
  if (!domains?.length) return null;
  // A worker without one counts as in the built-in domain (SessionInfo.domain).
  const id = s.domain ?? (s.role === 'worker' ? BUILT_IN : undefined);
  if (id === undefined) return null;
  if (id === BUILT_IN) return { id, name: 'No domain', about: 'In none of your domains: no domain of your file has its folder' };
  const d = domains.find((x) => x.id === id);
  return d ? { id, name: d.name, about: `In your domain ${d.name}` } : { id, name: id, about: `In the domain ${id}, which your domains file does not have now` };
}

/**
 * A session's domain beside its folder and account; nothing when it has none to show. `cut`: on a card, where a long name is
 * cut with «…» and read whole under the pointer; in a panel it wraps (UX.md, «Contrast and cut text»).
 */
export function DomainTag({ d, size = 13, bold = false, cut = false, className }: { d: DomainShown | null; size?: number; bold?: boolean; cut?: boolean; className?: string }) {
  if (!d) return null;
  const Name = bold ? 'b' : 'span';
  return (
    <span className={className} title={d.about} data-testid="session-domain" data-domain={d.id}>
      <Icon name="tag" size={size} /><Name className={cut ? 'ellipsis' : undefined}>{d.name}</Name>
    </span>
  );
}
