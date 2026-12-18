// MongoDB through the official driver (ADR-012): a connected client, the database the URL names (`fleet` when it names
// none), a ping that answers the server's version, and close. Connecting fails within `timeoutMs` rather than the
// driver's 30 s, and its error leaves redacted (no URL, no user, no password).

import { MongoClient, type Db } from 'mongodb';
import { DatastoreError } from './errors.ts';
import { parseStoreUrl, redactError } from './url.ts';

export interface MongoHandle {
  client: MongoClient;
  db: Db;
  ping(): Promise<{ version: string }>;
  close(): Promise<void>;
}

export interface MongoOptions {
  /** How long finding a server and connecting may take (default 5000 ms). */
  timeoutMs?: number;
  /** The database when the URL names none (default 'fleet'). */
  defaultDatabase?: string;
  appName?: string;
}

export const DEFAULT_MONGO_DATABASE = 'fleet';

/** Connects to `url` (mongodb:// or mongodb+srv://) and checks it with one ping. */
export async function openMongo(url: string, opts: MongoOptions = {}): Promise<MongoHandle> {
  const parsed = parseStoreUrl(url, ['mongodb', 'mongodb+srv']);
  const timeout = opts.timeoutMs ?? 5000;
  const fail = (e: unknown, reason: 'unreachable' | 'failed'): never => {
    if (e instanceof DatastoreError) throw e;
    throw new DatastoreError(reason, redactError(e, url));
  };
  let client: MongoClient;
  try {
    client = new MongoClient(url, { serverSelectionTimeoutMS: timeout, connectTimeoutMS: timeout, appName: opts.appName ?? 'fleet-datastores' });
  } catch (e) {
    return fail(e, 'unreachable'); // a URL the driver refuses (unknown option): its message is redacted too
  }
  // The driver reports topology trouble as events too; an unlistened 'error' must never end the process.
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.db('admin').command({ ping: 1 });
  } catch (e) {
    await client.close().catch(() => undefined);
    return fail(e, 'unreachable');
  }
  const db = client.db(parsed.database || opts.defaultDatabase || DEFAULT_MONGO_DATABASE);
  return {
    client,
    db,
    ping: async () => {
      try {
        const info = await client.db('admin').command({ buildInfo: 1 });
        return { version: String(info.version) };
      } catch (e) {
        return fail(e, 'unreachable');
      }
    },
    close: async () => { await client.close().catch(() => undefined); },
  };
}
