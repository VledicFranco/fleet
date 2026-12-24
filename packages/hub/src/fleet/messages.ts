// The owner's messages by their marks, as they are written down in the file two hubs of a release share (ADR-006, ADR-016), never with
// their words: what became of each, for its page that sends it again (api/marks.ts), and whether one is still on its way into a session.
import { z } from '@fleet/plugin-kit';
import { MARK_LATE_MS } from '@fleet/protocol';
import type { FeatureState } from '../store/index.ts';
import type { Hub } from './hub.ts';

/** `words`: a hash of them; none of what was sent to a login or at a setup screen, where `hides` is what the audit log has instead. `old`: given to a node that knows no marks. */
const KeptMessage = z.object({
  session: z.string(), at: z.number(), words: z.string().optional(), hides: z.record(z.string(), z.unknown()).optional(), old: z.literal(true).optional(),
  became: z.object({ status: z.number(), body: z.record(z.string(), z.unknown()) }).optional(),
});
export type KeptMessage = z.infer<typeof KeptMessage>;

export const keptMessages = (hub: Pick<Hub, 'db'>): FeatureState<KeptMessage> => hub.db.state('prompts.marks', (v) => KeptMessage.parse(v));

/** Whether its words may still go in, or stand in the prompt box: nobody has said yet what became of it, or nobody can tell, or it was typed and nothing says that Claude took it. */
const maybeThere = ({ became }: KeptMessage): boolean => !became || became.body.unknown === true || became.body.accepted === false;

/**
 * Whether a message of the owner's is on its way into this session, or may wait there untaken, and came first less than MARK_LATE_MS ago:
 * for as long as its page sends it again and it still goes in. Also one that the hub before this one took.
 */
export const messageComing = (hub: Pick<Hub, 'db'>, session: string): boolean =>
  [...keptMessages(hub).all().values()].some((k) => k.session === session && maybeThere(k) && Date.now() - k.at < MARK_LATE_MS);
