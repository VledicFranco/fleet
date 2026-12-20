// One workspace read round after round, for the tests of what a round reads and keeps.
import { fakeHost } from '@fleet/plugin-kit/testing';
import { waitingIn } from '@fleet/plugin-kit/chat';
import slack from './index.ts';
import type { Data } from './model.ts';
import type { Workspace } from './workspace.testkit.ts';

export const DAY = 86_400;
export const NOBODY = 'Nobody waits for you', NOT_ALL = 'Nobody waits in what was read';
export const host = (w: Workspace, secrets: Record<string, string> = { token: 't0ken' }, data: Data | null = null) =>
  fakeHost<object, Data>({ config: {}, hosts: ['slack.com'], secrets, upstream: w.upstream, now: w.now, data });
export type Host = ReturnType<typeof host>;
export const refresh = (h: Host) => slack.refresh!(h.ctx);
export const texts = (h: Host) => waitingIn(h.ctx.data!).flatMap((x) => x.messages.map((m) => m.text));
export const cardOf = (h: Host) => slack.cards([h.ctx], { now: h.ctx.now(), zone: 'UTC' })[0];
export const later = (w: Workspace, h: Host, minutes = 3) => { w.now = h.clock.now = new Date(h.clock.now.getTime() + minutes * 60_000); w.calls = []; };
export const fails = async (h: Host): Promise<Error> => { try { await refresh(h); } catch (e) { return e as Error; } throw new Error('it did not fail'); };
