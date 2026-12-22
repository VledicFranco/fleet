// The owner's week (H-12): what this page tells the hub of the time it was looked at, and the week's numbers.
import type { Looked, Measured } from '@fleet/protocol';
import { api, get } from './api.ts';

const TIMEOUT_MS = 10_000;
/** The zone says which week and day a moment is in, where the owner is. */
export const measureApi = {
  report: (looked: readonly Looked[]) => api('POST', '/api/measure', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone, looked }, AbortSignal.timeout(TIMEOUT_MS), true),
  read: () => get<Measured>('/api/measure', AbortSignal.timeout(TIMEOUT_MS)),
};
