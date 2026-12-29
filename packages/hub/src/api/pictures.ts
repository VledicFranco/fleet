// A picture of the owner's for a session (POST /api/sessions/:id/pictures, ADR-044): looked at here by its bytes, named by them, and handed on to
// the session's computer in pieces small enough for its terminals and its heartbeat to go between them, one picture at a time for each
// computer. The hub keeps nothing of it but that it came. A message then names those that go with it (sessions.ts, marks.ts). The owner's alone:
// for anyone else the server reads no body as large as one (server.ts), and the route refuses them.
import crypto from 'node:crypto';
import { NO_PICTURE, PICTURE_ID, PICTURE_MAX, PICTURE_PIECE, PICTURE_TOO_LARGE, PICTURES_MAX, PICTURES_OLD_NODE, pictureType, TOO_MANY_PICTURES, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { mustSession, refs, str } from './common.ts';
import type { Router } from './router.ts';

/** How often its computer may get no whole piece further with a picture, in all, before it is given up. */
const STUCK = 3;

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

export function pictureRoutes(r: Router, hub: Hub): void {
  /** The last one on its way to each computer: the next waits for it. */
  const going = new Map<string, Promise<unknown>>();
  const hand = async (s: SessionInfo, id: string, bytes: Buffer): Promise<void> => {
    for (let from = 0, stuck = 0; ;) {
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
    if (bytes.length > PICTURE_MAX) throw new HttpError(413, PICTURE_TOO_LARGE);
    if (!type) throw new HttpError(415, NO_PICTURE);
    const id = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
    const mine = (going.get(s.nodeId) ?? Promise.resolve()).catch(() => undefined).then(() => hand(s, id, bytes));
    going.set(s.nodeId, mine);
    try { await mine; } finally { if (going.get(s.nodeId) === mine) going.delete(s.nodeId); }
    hub.audit(c.actor, 'picture', refs(s), { type, bytes: bytes.length });
    return { id, type, bytes: bytes.length };
  }, true);
}
