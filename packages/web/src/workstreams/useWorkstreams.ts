// The owner's objectives as the hub says them, asked again as one is written on. Nothing is asked on a clock: every write is
// an event the page hears.
import { useState } from 'react';
import type { Workstream, WorkstreamEntry } from '@fleet/protocol';
import { useAnswer } from '../kit/index.ts';

/** Every write of the owner's or Lysica's on one is such an event. */
const WRITTEN = ['audit.workstream.'] as const;
/** The end of a linked task the hub writes on the timeline itself, and tells of it only as the task's event (hub workstreams/follow.ts). */
const WRITTEN_OR_WORKED = [...WRITTEN, 'task.'] as const;

/** All that are open, the to-dos too, the latest touched first: 200 is the most the hub gives and twice what can be open, so none is left out. */
export function useWorkstreams(): readonly Workstream[] {
  const [got, setGot] = useState<readonly Workstream[]>([]);
  useAnswer<{ workstreams: Workstream[] }>('/api/workstreams?limit=200', WRITTEN, (r) => setGot(r.workstreams));
  return got;
}

export interface Told { workstream: Workstream; /** The latest, oldest first. */ entries: WorkstreamEntry[]; /** How many there are. */ total: number }

/** One, open or closed, with the latest `limit` lines of its timeline. Null while the hub has not answered for this one. */
export function useWorkstream(id: number, limit: number): Told | 'missing' | null {
  const [got, setGot] = useState<{ id: number; is: Told | 'missing' } | null>(null);
  useAnswer<Told>(`/api/workstreams/${id}?limit=${limit}`, WRITTEN_OR_WORKED, (is) => setGot({ id, is }), { missing: () => setGot({ id, is: 'missing' }) });
  return got?.id === id ? got.is : null;
}
