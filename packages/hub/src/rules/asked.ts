// What the hub writes down (the audit log, the registry it keeps for a restart) of a permission that is asked for: the node's
// `brief`, which never holds the values given to a tool Fleet does not know (one can be a password typed into a page, ADR-010
// §4). The whole question is for whoever answers it, and stays in memory.
import type { Asked } from '@fleet/protocol';

/** A node of an older release sends no brief, and its summary holds no such values. */
export const writtenDown = (p: Asked): Asked => ({ tool: p.tool, summary: p.brief ?? p.summary, ...(p.at ? { at: p.at } : {}) });
