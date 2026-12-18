// Thin REST client for the hub (/api, cookie auth).

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** The hub's answer when the request carries no valid credential (docs/spec.md «Auth»). */
const NOT_LOGGED_IN = 'not logged in';

let unauthorizedHandler: (() => void) | null = null;
/** Called on any 401 from a non-login endpoint (the cookie expired or was cleared). */
export function onUnauthorized(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

/**
 * `passwordCheck`: the route asks for the owner's password again (a vault reveal), so its 401 means "wrong password",
 * not "logged out": the caller shows it and the page stays. The hub's own "not logged in" (an expired cookie) still
 * logs out.
 */
export async function api<T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal, opts: { passwordCheck?: boolean } = {}): Promise<T> {
  const res = await fetch(path, {
    method,
    signal,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    const msg = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : `${res.status} ${res.statusText}`;
    if (res.status === 401 && (!opts.passwordCheck || msg === NOT_LOGGED_IN) && path !== '/api/login' && path !== '/api/me') unauthorizedHandler?.();
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

/**
 * What a failed `/api/me` means. Only a 401 asks for the password (as `ws.ts` treats the socket). Anything else is
 * "unreachable", never a logout: no answer at all (the computer is off, the tailnet is down) or a proxy's 502/503/504
 * while the hub process is down behind `tailscale serve`. A login form there could not work.
 */
export function authAfterFailedCheck(e: unknown): 'out' | 'unreachable' {
  return e instanceof ApiError && e.status === 401 ? 'out' : 'unreachable';
}

export const get = <T = unknown>(path: string, signal?: AbortSignal) => api<T>('GET', path, undefined, signal);
export const post = <T = unknown>(path: string, body: unknown = {}) => api<T>('POST', path, body);
export const del = <T = unknown>(path: string) => api<T>('DELETE', path);
export const put = <T = unknown>(path: string, body: unknown) => api<T>('PUT', path, body);

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
