// @fleet/plugin-board: what Lysica puts on the owner's canvas (ADR-017 §6). This door is its manifest, data only; the hub
// runs ./hub.
import type { Manifest } from '@fleet/plugin-kit';

export const manifest: Manifest = {
  api: 1, id: 'board', title: 'Board', icon: 'pin', place: 'board', multiple: false,
  summary: 'What Lysica pinned for you: a result, a plan, a list to look at',
  hosts: [], links: ['*'], fields: [],
};
