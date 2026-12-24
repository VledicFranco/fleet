// A computer that runs Fleet from a folder of its code (`npm run node`, no fleet-keeper): its owner updates it there, and a release leaves it alone
// (ADR-006). That is meant so. The records call it `skipped`, with `release: null`, which reads as a fault: whoever shows them asks here. Zod-free: the browser bundle uses it.
import type { NodeInfo } from './model.ts';

export const byHand = (n: Pick<NodeInfo, 'release' | 'keeper'>): boolean => !n.keeper && !n.release;
