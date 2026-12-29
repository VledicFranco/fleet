// Whether a session's page has a use for its prompt box.
import type { SessionInfo } from '@fleet/protocol';
import { useDraft, useOnItsWay, useTray } from '../data/index.ts';

/** The session runs, or it ended while words or pictures stood in the box, or are still on their way, that it may never have read: they are not taken out of sight. */
export function useHasBox(s: SessionInfo | undefined): boolean {
  const [written] = useDraft(s?.id ?? '');
  const { pictures } = useTray(s?.id ?? '');
  const { looking } = useOnItsWay(s?.id ?? '');
  return s !== undefined && (s.state !== 'exited' || written.trim() !== '' || pictures.length > 0 || looking.length > 0);
}
