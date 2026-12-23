// Whether a session's page has a use for its prompt box.
import type { SessionInfo } from '@fleet/protocol';
import { useDraft } from '../data/index.ts';

/** The session runs, or it ended while words stood in the box that were never sent: they are not taken out of sight. */
export function useHasBox(s: SessionInfo | undefined): boolean {
  const [written] = useDraft(s?.id ?? '');
  return s !== undefined && (s.state !== 'exited' || written.trim() !== '');
}
