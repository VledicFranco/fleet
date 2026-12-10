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

let unauthorizedHandler: (() => void) | null = null;
/** Called on any 401 from a non-login endpoint (the cookie expired or was cleared). */
export function onUnauthorized(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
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
    if (res.status === 401 && path !== '/api/login' && path !== '/api/me') unauthorizedHandler?.();
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

export const get = <T = unknown>(path: string) => api<T>('GET', path);
export const post = <T = unknown>(path: string, body: unknown = {}) => api<T>('POST', path, body);
export const del = <T = unknown>(path: string) => api<T>('DELETE', path);

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
