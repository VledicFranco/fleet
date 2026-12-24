// The box under a session's terminal and a hub that comes and goes under it, for session/lost.test.ts and session/left.test.ts.
import assert from 'node:assert/strict';
import { afterEach, beforeEach } from 'node:test';
import { createElement } from 'react';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { calls, hubSocket, newPage, refusal, takesPrompts, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';

export const session = (over: object = {}) => ({ id: 's', name: 'api', role: 'worker', state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z', ...over }) as unknown as SessionInfo;
export const event = (id: number, kind: string, data: object = {}) => ({ id, at: '', kind, sessionId: 's', nodeId: 'n', data }) as unknown as FleetEvent;
export const fleet = (s = session(), events = [event(5, 'session.started')]) => ({ nodes: [{ id: 'n', name: 'desk', online: true }], sessions: [s], events });
export const view = (s = session(), asks: string | null = null, onGoOn: () => void = () => undefined) => createElement(Composer, { s, asks, onGoOn });
export const type = (p: Drawn, value: string) => p.fire('composer', 'onChange', { target: { value } });
export const send = async (p: Drawn, words: string) => { await type(p, words); await p.tap('composer-send'); };
export const box = (p: Drawn) => p.props('composer').value;
/** What the box shows: its words, those on their way, what became of the last, and what did not go. */
export const shows = (p: Drawn) => [box(p), p.text('composer-looking') !== null, p.text('composer-sent'), p.text('composer-error')];
export const kept = () => JSON.parse(localStorage.getItem('fleet.sending') ?? '[]') as Array<Record<string, unknown>>;
export const NOBODY = 'Nobody can tell whether this arrived: it is back in the box. Look at the terminal before you send it again.';
export const QUEUED = 'Sent. Claude is working and reads it when it is done.';
export const NOT_TAKEN = 'It was typed in, but nothing says Claude took it: look at the terminal before you send it again.';
export const NEVER = 'It never arrived, and that is too long ago to send it now by itself';
export const CUT = 'The session was moving to another account, so this does not count as sent. It is back in the box: send it again once it has moved.';
export const ASKS = 'It asks for a permission: answer that first';
export const nobodyKnows = () => { throw refusal('nobody can tell whether it arrived', 409, { unknown: true }); };

/** The hub's socket, and what it does with the prompts of this test. */
export let socket: ReturnType<typeof hubSocket>, at: ReturnType<typeof takesPrompts>;
/** Each test of the file has a page of its own, with the hub there. */
export function eachWithItsHub(): void {
  beforeEach(async () => { newPage(); at = takesPrompts('s'); socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens(fleet()); });
  afterEach(() => { wsManager.stop(); assert.equal(calls.filter((c) => c.path.endsWith('/events')).length, 0, 'the page looks through no events'); });
}

/** The hub dies in the moment of the tap, and is away for long. */
export async function sentAsItDies(p: Drawn, words: string, lost: 'there' | 'back' = 'back'): Promise<void> {
  at.lost = lost;
  await send(p, words);
  await socket.gone();
  await wait(60_000);
}
export const back = async (s = session()) => { at.lost = null; await socket.opens(fleet(s)); await wait(3500); };
