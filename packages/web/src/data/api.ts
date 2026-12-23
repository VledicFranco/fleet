// Thin REST client for the hub (/api, cookie auth).
import { named } from './name.ts';

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** Nobody answered: the network, the hub's computer or its proxy. Whether what was asked was done is not known. */
const NO_ANSWER = 'Fleet is out of reach: nothing came back.';
/** Whether a request failed that way: who says so must not say that it was not done. */
export const noAnswer = (e: unknown): boolean => e instanceof Error && e.message === NO_ANSWER;

/**
 * Whether a request failed with nobody saying what became of it, so that what it asked may be done all the same: no answer, a proxy's in
 * the hub's place, or the hub's that it lost the session's computer over it (hub errors.ts: any other refusal of a computer's did nothing).
 */
export function unanswered(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  return e.status === 504 || ((e.status === 502 || e.status === 503) && (e.message === NO_ANSWER || e.message === 'node disconnected'));
}

let unauthorizedHandler: (() => void) | null = null;
/** Called on any 401 from a non-login endpoint (the cookie expired or was cleared): the page asks for a new one. */
export function onUnauthorized(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

/** `background`: nobody waits for it, and it is sent again by itself, so its 401 asks for no new cookie: the page's own requests do. */
export async function api<T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal, background = false): Promise<T> {
  const res = await fetch(path, {
    method,
    signal,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((e: unknown) => { throw e instanceof TypeError ? new Error(NO_ANSWER, { cause: e }) : e; });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    const msg = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error)
      : res.status >= 502 && res.status <= 504 ? NO_ANSWER : `${res.status} ${res.statusText}`;
    if (res.status === 401 && !background && path !== '/api/login' && path !== '/api/me') unauthorizedHandler?.();
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

/**
 * What a failed `/api/me` (or the login after it) means. A 401 is "out": the page has no valid cookie and asks the hub
 * for one (as `ws.ts` treats the socket). A 403 is "refused": the hub answered but will not serve this page (a name it
 * does not answer to; ADR-013), and says why. Anything else is "unreachable": no answer at all (the computer is off, the
 * tailnet is down) or a proxy's 502/503/504 while the hub process is down behind `tailscale serve`.
 */
export function authAfterFailedCheck(e: unknown): 'out' | 'refused' | 'unreachable' {
  if (e instanceof ApiError && e.status === 401) return 'out';
  // Only the hub's own refusal of the page ({error, refused: true}): a proxy's or a network's 403 in front of it is
  // "unreachable", and retried.
  const hubs = e instanceof ApiError && !!e.body && typeof e.body === 'object' && (e.body as { refused?: unknown }).refused === true;
  return hubs && e.status === 403 ? 'refused' : 'unreachable';
}

export const get = <T = unknown>(path: string, signal?: AbortSignal) => api<T>('GET', path, undefined, signal);
export const post = <T = unknown>(path: string, body: unknown = {}) => api<T>('POST', path, body);
export const del = <T = unknown>(path: string) => api<T>('DELETE', path);
export const put = <T = unknown>(path: string, body: unknown) => api<T>('PUT', path, body);

/**
 * What went wrong, in words. The hub says the commander's own name; an older one says "Lysica", said here with hers. Known
 * limit: a name an error quotes (a session's, a folder's) that holds the word "Lysica" is said with hers too.
 */
export function errorText(e: unknown): string {
  return named(e instanceof Error ? e.message : String(e));
}
