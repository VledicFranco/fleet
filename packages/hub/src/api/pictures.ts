// A picture of the owner's for a session (POST /api/sessions/:id/pictures, ADR-044): looked at here by its bytes, named by them, and handed on to
// the session's computer in pieces small enough for its terminals and its heartbeat to go between them, one picture at a time for each
// computer: the others wait, a few of them, and one whose page has left meanwhile goes nowhere. The hub keeps nothing of it but that it came. A message then names those that go with it (sessions.ts, marks.ts). The owner's alone:
// for anyone else the server reads no body as large as one (server.ts), and the route refuses them.
import crypto from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { NO_PICTURE, PICTURE_ID, PICTURE_MAX, PICTURE_PIECE, PICTURE_TOO_LARGE, PICTURES_MAX, PICTURES_OLD_NODE, pictureType, TOO_MANY_PICTURES, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { mustBeBack, mustSession, REDIALS, refs, str } from './common.ts';
import type { Router } from './router.ts';

/** How often its computer may get no whole piece further with a picture, in all, before it is given up. */
const STUCK = 3;
/** How many may wait for one computer behind the one that goes there, each of PICTURE_MAX at the most: a page sends one at a time for each session, so this is as many sessions at once. */
export const WAITING_MAX = 8;
/** The page shows it on the picture, with a button that sends it again. */
const TOO_MANY_WAIT = 'too many images are on their way to that computer already: try this one again in a moment';

/** Refuses a session that takes no pictures: one that is no worker's, or whose computer runs a Fleet from before them. */
export function mustTakePictures(hub: Hub, s: SessionInfo): void {
  if (s.role !== 'worker') throw new HttpError(409, 'only a worker takes images');
  const node = hub.nodes.get(s.nodeId);
  if (node?.online && !node.pictures) throw new HttpError(409, PICTURES_OLD_NODE);
}

/** What a node from before pictures answers to a call about them, which did nothing: rolled back as it was called, or not seen before. */
export function orOldNode(e: unknown): never {
  throw e instanceof HttpError && /^unknown method session\.picture/.test(e.message) ? new HttpError(409, PICTURES_OLD_NODE, true) : e;
}

/** The pictures a message names: ids alone, each once. */
export function picturesOf(given: unknown): string[] {
  if (!Array.isArray(given) || !given.length || !given.every((id) => typeof id === 'string' && PICTURE_ID.test(id))) throw new HttpError(400, 'pictures are the ids that POST /api/sessions/:id/pictures gave');
  const ids = [...new Set(given as string[])];
  if (ids.length > PICTURES_MAX) throw new HttpError(413, TOO_MANY_PICTURES);
  return ids;
}

/** Whose turn it is with each computer. */
class Turns {
  /** Those that wait behind the one whose turn it is, in the order they came, by what gives each its turn; none for a computer that nothing goes to. */
  private readonly waiting = new Map<string, Array<() => void>>();

  /** Resolves as its turn comes, which `next` ends. Refused where as many wait as may, and as soon as nobody waits for its answer (`res`) any more: its page gave it up, and sends it again. Asked in the very step its request ended in, so nobody has left before: no `close` is missed. */
  mine(nodeId: string, res: ServerResponse): Promise<void> {
    return new Promise((goes, refused) => {
      const gone = () => refused(new HttpError(408, 'nobody waits for this image any more'));
      const line = this.waiting.get(nodeId);
      if (!line) { this.waiting.set(nodeId, []); return goes(); }
      if (line.length >= WAITING_MAX) return refused(new HttpError(503, TOO_MANY_WAIT));
      const left = () => { line.splice(line.indexOf(turn), 1); gone(); }, turn = () => { res.off('close', left); goes(); };
      line.push(turn);
      res.once('close', left);
    });
  }

  next(nodeId: string): void {
    const turn = this.waiting.get(nodeId)?.shift();
    if (turn) turn(); else this.waiting.delete(nodeId);
  }
}

export function pictureRoutes(r: Router, hub: Hub): void {
  const turns = new Turns();
  const hand = async (s: SessionInfo, id: string, bytes: Buffer): Promise<void> => {
    for (let from = 0, stuck = 0; ;) {
      mustBeBack(hub, s); // each time: it may have gone again before its turn, or in the middle. So none waits in the line for a computer that is away
      const r = await hub.rpc(s.nodeId, 'session.picture', { sessionId: s.id, id, size: bytes.length, from, data: bytes.subarray(from, from + PICTURE_PIECE).toString('base64') }).catch(orOldNode);
      if (r.done) return;
      // It goes on from where the computer has got to: an answer that was lost, or a try before this one, costs nothing twice. Counted in all, so that this ends whatever a computer says.
      if (!(r.got > from && r.got >= Math.min(from + PICTURE_PIECE, bytes.length))) stuck++;
      if (stuck > STUCK || !Number.isInteger(r.got) || r.got < 0 || r.got > bytes.length) throw new HttpError(502, 'its computer did not take the image: try again');
      from = r.got;
    }
  };
  r.route('POST', '/api/sessions/:id/pictures', async (c) => {
    const s = mustSession(hub, c.params[0]);
    mustTakePictures(hub, s);
    const bytes = Buffer.from(str(c.body.data, 'data'), 'base64'), type = pictureType(bytes);
    delete c.body.data; // it may wait for minutes: as its bytes alone, not as the text of them too
    if (bytes.length > PICTURE_MAX) throw new HttpError(413, PICTURE_TOO_LARGE);
    if (!type) throw new HttpError(415, NO_PICTURE);
    const id = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
    await turns.mine(s.nodeId, c.res);
    try { await hand(s, id, bytes); } catch (e) {
      if (e === REDIALS) c.countOnce(); // sent again every second or two until its computer is back: that is no series of faults (O-4)
      throw e;
    } finally { turns.next(s.nodeId); }
    hub.audit(c.actor, 'picture', refs(s), { type, bytes: bytes.length });
    return { id, type, bytes: bytes.length };
  }, true);
}
