// Lysica's routes (ADR-005, ADR-008, docs/spec.md «Lysica»): her status, her budget (V-4) and the keeper's, waking her now (owner only), the owner's "drive every worker" switch,
// her Gemini studio (paint, edit, look, search; the supervisor calls these through its MCP tools, the owner from the
// page), her pictures, and the owner's voice: speech for her replies and transcription for what the owner says.
// Every Gemini call spends the owner's credit, so each is audited, and hers count against her budget.
import type { Gemini, Media } from '@fleet/gemini';
import { ASPECT_RATIOS, GeminiError, type AspectRatio, type ImageSize } from '@fleet/gemini';
import { HttpError } from '../errors.ts';
import type { EventTeller } from '../events/index.ts';
import { LYSICA_ASLEEP, LYSICA_RETIRED, type Hub, type KeeperStatus, type LysicaKeeper } from '../fleet/index.ts';
import { AUDIO_TYPES, IMAGE_TYPES, LYSICA_NAME, NotAPicture, baseType, findLysica, readList, type MediaInfo, type MediaKind, type MediaStore, type PersonaFile } from '../lysica/index.ts';
import { geminiBilled } from '../rules/index.ts';
import { endedWork } from '../tasks/index.ts';
import { DRIVE_ALL, limitParam, refs, str } from './common.ts';
import type { Ctx, Router } from './router.ts';

export interface LysicaDeps {
  /** Null when the hub has no GEMINI_API_KEY: her studio and voice answer 503, everything else works. */
  gemini: Gemini | null;
  media: MediaStore | null;
  /** Her voice unless her persona sets one. */
  voice: string;
  /** The owner's persona file (V-10: their choice and saved personas; api/persona.ts); absent only in tests that build the routes alone. */
  persona?: Pick<PersonaFile, 'read' | 'choose' | 'save' | 'remove'>;
  /** What keeps her awake; null only in tests that build the routes alone. */
  keeper: Pick<LysicaKeeper, 'status' | 'wakeNow' | 'settle' | 'startFresh' | 'allReported'> | null;
}

export const NO_LYSICA: LysicaDeps = { gemini: null, media: null, voice: 'Leda', keeper: null };

const MAX_PROMPT = 8000;
const MAX_SPEECH = 1500;
const MAX_REFS = 6;

function need<T>(v: T | null, what: string): T {
  if (!v) throw new HttpError(503, `${what} is not configured: start the hub with GEMINI_API_KEY`);
  return v;
}

/** A Gemini refusal becomes the API's answer with Gemini's status; anything else is a hub bug and propagates. */
async function gem<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) { if (e instanceof GeminiError) throw new HttpError(e.status, e.message); throw e; }
}

function text(v: unknown, name: string, max: number): string {
  const s = str(v, name).trim();
  if (!s) throw new HttpError(400, `${name} is required`);
  if (s.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  return s;
}

function decode(v: unknown, name: string): Buffer {
  const b = Buffer.from(str(v, name), 'base64');
  if (!b.length) throw new HttpError(400, `${name} is empty`);
  return b;
}

/** Answer with bytes instead of JSON (the server sends nothing more once headers are out). */
function sendBytes(c: Ctx, mime: string, data: Buffer, cacheable: boolean): null {
  c.res.writeHead(200, { 'content-type': mime, 'content-length': String(data.length), 'cache-control': cacheable ? 'private, max-age=31536000, immutable' : 'no-store', 'x-content-type-options': 'nosniff' });
  c.res.end(data);
  return null;
}

/** `teller`: whose notes to her wait while the owner writes (E-12); null in tests that build the routes alone. */
export function lysicaRoutes(r: Router, hub: Hub, deps: LysicaDeps, teller: Pick<EventTeller, 'ownerWrites'> | null = null): void {
  const retired = () => readList(hub.db.setting(LYSICA_RETIRED));
  const her = () => findLysica(hub.sessions.values(), (id) => hub.nodes.get(id)?.online === true, retired());
  /** Who she is now: her name and voice, the pictures she wears (`look`), and the persona the owner chose (null: none yet). */
  const persona = () => {
    const p = deps.persona?.read();
    return { name: LYSICA_NAME, voice: deps.voice, ...p?.persona, look: p?.base ?? 'lysica', chosen: p?.chosen ?? null };
  };
  const notKept = (name = persona().name) => `this hub does not keep ${name}`;
  const media = (): MediaStore => deps.media ?? need<MediaStore>(null, `${persona().name}'s media`);
  /** Keeps a picture: bytes that are not one are the caller's fault (415) when uploaded, Gemini's (502) when painted. */
  const keep = (m: { mimeType: string; data: Buffer; kind: MediaKind; prompt?: string; parent?: string; actor: string }): MediaInfo => {
    try { return media().save(m); } catch (e) {
      if (e instanceof NotAPicture) throw new HttpError(m.kind === 'upload' ? e.status : 502, m.kind === 'upload' ? e.message : 'Gemini answered something that is not a picture');
      throw e;
    }
  };
  const gemini = () => need(deps.gemini, 'Gemini');
  const pictures = (ids: unknown): Media[] => {
    if (ids === undefined) return [];
    if (!Array.isArray(ids) || ids.length > MAX_REFS) throw new HttpError(400, `refs is a list of at most ${MAX_REFS} picture ids`);
    return ids.map((id) => {
      const m = media().read(String(id));
      if (!m) throw new HttpError(404, `no picture ${String(id)}`);
      return { mimeType: m.info.mime, data: m.data };
    });
  };
  const aspect = (v: unknown): AspectRatio | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    if (!(ASPECT_RATIOS as readonly string[]).includes(String(v))) throw new HttpError(400, `aspectRatio is one of ${ASPECT_RATIOS.join(', ')}`);
    return String(v) as AspectRatio;
  };
  const size = (v: unknown): ImageSize | undefined => (v === '1K' || v === '2K' || v === '4K' ? v : undefined);
  /**
   * A studio call of the supervisor's is held in its budget (V-4) and counted as it is sent to Gemini (`pay` wraps the
   * call); taken back only when Gemini's failure shows it billed nothing.
   */
  const studio = async <T>(c: Ctx, call: (pay: <R>(p: () => Promise<R>) => Promise<R>) => Promise<T>): Promise<T> => {
    const held = hub.budget.studio(c.actor);
    const pay = async <R>(p: () => Promise<R>): Promise<R> => {
      held?.sent();
      try { return await p(); } catch (e) {
        // Anything but Gemini's own answer (a picture id that is not there) never reached it either.
        if (!(e instanceof GeminiError) || !geminiBilled(e.status)) held?.refund();
        throw e;
      }
    };
    try { return await call(pay); } finally { held?.done(); }
  };

  r.route('GET', '/api/lysica', () => {
    const session = her(), { name, voice, look, chosen } = persona();
    return {
      name, look, chosen, session, driveAll: hub.db.setting(DRIVE_ALL) === 'true',
      gemini: !!deps.gemini, voice, keeper: deps.keeper?.status() ?? ({ enabled: false, state: 'waiting', reason: notKept(name), lastError: null, nextTryAt: null } satisfies KeeperStatus),
      asleep: hub.db.setting(LYSICA_ASLEEP) === 'true',
      retired: [...retired()],
      allReported: deps.keeper?.allReported() ?? true,
      budget: hub.budget.usage(),
      // From the database: a busy fleet pushes it out of the recent events the page holds.
      lastReply: session && hub.db.lastReply(session.id),
      // Apart from it, for she may have answered something nobody asked since (A-25 AC-7).
      endedWork: endedWork(hub.db),
    };
  });

  // She is kept awake by the hub (ADR-008); this is the owner's "now, please": it wakes her if they put her to sleep and
  // skips the keeper's back-off.
  // {fresh: true} is the owner's "start her afresh": her current sessions are retired (kept on disk) and she starts a new
  // conversation. The keeper never does that by itself.
  r.route('POST', '/api/lysica', async (c) => {
    const fresh = c.body.fresh === true;
    // Refusals first: a refused request changes nothing (not Sleep, not the audit).
    if (fresh && !deps.keeper) throw new HttpError(503, notKept());
    if (fresh && !deps.keeper!.allReported()) throw new HttpError(409, 'wait until every online computer has reported its sessions');
    // The owner's latest word wins: clear Sleep first, even if a failed stop left her running.
    const wasAsleep = hub.db.setting(LYSICA_ASLEEP) === 'true';
    if (wasAsleep) hub.db.setSetting(LYSICA_ASLEEP, 'false');
    const live = her();
    if (wasAsleep || fresh || !live) hub.audit(c.actor, 'lysica.wake', live ? refs(live) : {}, { wasAsleep, fresh });
    if (live && !fresh) return live;
    if (!deps.keeper) throw new HttpError(503, notKept());
    const st = fresh ? await deps.keeper.startFresh() : await deps.keeper.wakeNow();
    const s = her();
    if (s) return s;
    throw new HttpError(409, st.lastError ?? st.reason ?? 'she could not be woken yet');
  }, true);

  // The owner's off switch (ADR-008): she is stopped and stays down until they wake her (POST /api/lysica).
  r.route('POST', '/api/lysica/sleep', async (c) => {
    if (!deps.keeper) throw new HttpError(503, notKept());
    hub.db.setSetting(LYSICA_ASLEEP, 'true');
    hub.audit(c.actor, 'lysica.sleep', {}, {});
    return deps.keeper.settle();
  }, true);

  r.route('POST', '/api/lysica/drive', (c) => {
    const drive = c.body.drive === true;
    hub.db.setSetting(DRIVE_ALL, String(drive));
    hub.audit(c.actor, 'lysica.drive', {}, { driveAll: drive });
    return { driveAll: drive };
  }, true);

  // A page says so every few seconds while the owner writes or speaks to her there. It holds back Fleet's notes about outside events, and nothing else.
  r.route('POST', '/api/lysica/writing', () => { teller?.ownerWrites(); return { ok: true }; }, true);

  r.route('POST', '/api/lysica/images', async (c) => {
    return studio(c, async (pay) => {
      const prompt = text(c.body.prompt, 'prompt', MAX_PROMPT);
      const refsIn = pictures(c.body.refs);
      const out = await gem(pay(() => gemini().image({ prompt, refs: refsIn, aspectRatio: aspect(c.body.aspectRatio), size: size(c.body.size) })));
      const m = keep({ ...out, kind: 'image', prompt, actor: c.actor });
      hub.audit(c.actor, 'lysica.image', {}, { media: m.id, prompt: prompt.slice(0, 500), refs: refsIn.length });
      return m;
    });
  });

  r.route('POST', '/api/lysica/images/:id/edit', async (c) => {
    return studio(c, async (pay) => {
      const base = media().read(c.params[0]);
      if (!base) throw new HttpError(404, 'no such picture');
      const change = text(c.body.change, 'change', MAX_PROMPT);
      const out = await gem(pay(() => gemini().edit({ image: { mimeType: base.info.mime, data: base.data }, change, refs: pictures(c.body.refs) })));
      const m = keep({ ...out, kind: 'edit', prompt: change, parent: base.info.id, actor: c.actor });
      hub.audit(c.actor, 'lysica.edit', {}, { media: m.id, parent: base.info.id, change: change.slice(0, 500) });
      return m;
    });
  });

  r.route('POST', '/api/lysica/look', async (c) => {
    return studio(c, async (pay) => {
      const question = text(c.body.question, 'question', MAX_PROMPT);
      const images = pictures(c.body.ids);
      if (!images.length) throw new HttpError(400, 'ids names at least one picture');
      const answer = await gem(pay(() => gemini().look({ images, question })));
      hub.audit(c.actor, 'lysica.look', {}, { ids: c.body.ids, question: question.slice(0, 500) });
      return { text: answer };
    });
  });

  r.route('POST', '/api/lysica/ask', async (c) => {
    return studio(c, async (pay) => {
      const question = text(c.body.question, 'question', MAX_PROMPT);
      const out = await gem(pay(() => gemini().ask({ question, search: c.body.search !== false })));
      hub.audit(c.actor, 'lysica.ask', {}, { question: question.slice(0, 500), sources: out.sources.length });
      return out;
    });
  });

  r.route('POST', '/api/lysica/media', (c) => {
    const mimeType = baseType(str(c.body.mimeType, 'mimeType'));
    if (!IMAGE_TYPES[mimeType]) throw new HttpError(415, `a picture is one of ${Object.keys(IMAGE_TYPES).join(', ')}`);
    const m = keep({ mimeType, data: decode(c.body.data, 'data'), kind: 'upload', prompt: c.body.name ? String(c.body.name) : undefined, actor: c.actor });
    hub.audit(c.actor, 'lysica.upload', {}, { media: m.id });
    return m;
  });

  r.route('GET', '/api/lysica/media', (c) => {
    return { items: media().list(limitParam(c, 60)) };
  });

  r.route('GET', '/api/lysica/media/:id', (c) => {
    const m = media().read(c.params[0]);
    if (!m) throw new HttpError(404, 'no such picture');
    return sendBytes(c, m.info.mime, m.data, true);
  });

  r.route('POST', '/api/lysica/speech', async (c) => {
    const words = text(c.body.text, 'text', MAX_SPEECH);
    const out = await gem(gemini().speak({ text: words, voice: persona().voice }));
    return sendBytes(c, out.mimeType, out.data, false);
  }, true);

  r.route('POST', '/api/lysica/transcribe', async (c) => {
    const mimeType = baseType(str(c.body.mimeType, 'mimeType'));
    if (!AUDIO_TYPES[mimeType]) throw new HttpError(415, `a recording is one of ${Object.keys(AUDIO_TYPES).join(', ')}`);
    const names = [persona().name, 'Fleet', 'Claude', ...[...hub.sessions.values()].map((s) => s.name), ...[...hub.nodes.values()].map((n) => n.name)];
    const said = await gem(gemini().transcribe({ audio: { mimeType, data: decode(c.body.audio, 'audio') }, names: [...new Set(names)] }));
    return { text: said };
  }, true);
}
