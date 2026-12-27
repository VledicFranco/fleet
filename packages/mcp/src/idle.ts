// Lysica's tools for workers that stand still (ADR-038): `fleet_idle` says which do, since when, what she may do there and how the owner wants
// workers managed, in the hub's states and the owner's own words, which the hub counts as it serves them; `fleet_idle_leave` is the one step
// the hub cannot see by itself, and answers with ids and states alone.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { LEAVE_HOURS, LEAVE_REASONS, type IdleList } from '@fleet/protocol';
import type { FleetClient } from './client.ts';
import { registrar } from './register.ts';

export function registerIdleTools(server: McpServer, c: FleetClient): void {
  const tool = registrar(server);

  tool('fleet_idle', 'The workers that stand still now, and how the owner wants workers managed. Read what each said (fleet_last_message) before you decide its step; a task that passed its check is done, anything else only by what you saw. Of each: its state and since when, `runs` (something it started takes the processor; null: not known; one that waits quietly does not show), `may.prompt` (`suggest`: your prompt there waits for the owner\'s tap), `may.act` (whether you may answer its question or move it), `may.end` (whether to end it is yours: only one you started or with `ownerEnds`; any other you end on the owner\'s yes alone, asked with fleet_card_ask, act session.stop and worker, or under a standing rule of theirs, whatever a preference says), `ownerEnds` (the owner chose to end it on Fleet\'s own card and that could not be done: end it, where may.end says so), `startedBy` (you, owner, or null: Fleet for a task, or not known), `roundsLeft` (how often you are still told that it is idle before the owner is asked) and `quiet`, why Fleet does not tell you of it now: too-soon, owner-there (the owner was in it lately: leave it to them), card, suggestion or cut-work (one waits for the owner already), on-its-way, task (its task goes on, or ended: Fleet tells you of that by itself and stops the worker, but not one the owner wrote in or whose result or retry they refused: of that one you are told as of any other, ten minutes later), left, told, owner-asked (the owner decided about this one: leave it as it is). `preferences` are the owner\'s own, each confirmed by them: follow them in what you may do anyway; they allow nothing you may not do, and spare you no question you must ask. One that says to ask first wins over one that says to go on, else the newest wins. When you act on one, say which. `held`: why Fleet tells you of none now.', {}, async () => {
    const { standing, held, notes, workers, preferences } = (await c.call<IdleList>('GET', '/api/idle')).data;
    return {
      standing, held, notes: { hour: notes.hour, day: notes.day },
      // A hub from before `may.end` does not say who started one: then it is not hers to end.
      workers: workers.map(({ session, state, since, runs, startedBy, may, ownerEnds, roundsLeft, quiet }) => ({
        session, state, since, runs, startedBy: startedBy === 'supervisor' ? 'you' : startedBy === 'human' ? 'owner' : null, may: { prompt: may.prompt, act: may.act, end: may.end === true }, ...(ownerEnds === true ? { ownerEnds } : {}), roundsLeft, quiet,
      })),
      preferences: preferences.map(({ id, text, since }) => ({ id, text, since })),
    };
  });

  tool('fleet_idle_leave', 'Leave a worker that stands still as it is, for some hours: the step to take when none is needed now. You are told of it again when that time is over. Say why: owner-goes-on (the owner goes on there themselves), waits-for-other-work (another worker or an event has to come first), still-running (something it started still runs).', {
    session: z.string().describe('its id or name'),
    hours: z.number().min(LEAVE_HOURS.min).max(LEAVE_HOURS.max),
    reason: z.enum(LEAVE_REASONS),
  }, async (a) => {
    const s = await c.resolveSession(a.session);
    const { session, until } = (await c.call<{ session: string; until: string }>('POST', `/api/idle/${encodeURIComponent(s.id)}/leave`, { hours: a.hours, reason: a.reason })).data;
    return { session, until };
  });
}
