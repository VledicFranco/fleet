// What the host's tests share: a hub's store and vault in a folder of their own, a small plugin to change at will, and one
// that counts how often it is open at once.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { definePlugin, z, type AnyPlugin, type PluginContext } from '@fleet/plugin-kit';
import type { HubToBrowser, PluginState } from '@fleet/protocol';
import { Vault } from '@fleet/vault';
import { Db } from '../store/index.ts';
import { PluginHost, type HostOptions } from './host.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-plugins-'));
const closers: Array<() => void | Promise<void>> = [];
after(async () => { for (const c of closers.reverse()) await c(); fs.rmSync(dir, { recursive: true, force: true }); });

let nth = 0;
export function ground() {
  const at = path.join(dir, String(nth++));
  fs.mkdirSync(at);
  const db = new Db(at), vault = new Vault(at, crypto.randomBytes(32));
  let open = true;
  const close = () => { if (open) { open = false; db.close(); vault.close(); } };
  closers.push(close);
  return { db, vault, at, close };
}

/** The same store, whose writes (or deletes alone) fail while `bad` names their collection, as on a disk that is full. */
export function shaky(g: ReturnType<typeof ground>) {
  const bad: { set?: RegExp; delete?: RegExp; secrets?: boolean } = {};
  const full = () => { throw new Error('database or disk is full'); };
  const state = (name: string, parse: (v: unknown) => unknown) => {
    const s = g.db.state(name, parse);
    return { get: (k: string) => s.get(k), all: () => s.all(), count: () => s.count(), clear: () => s.clear(), delete: (k: string) => { if (bad.delete?.test(name)) full(); s.delete(k); }, set: (k: string, v: unknown) => { if (bad.set?.test(name)) full(); s.set(k, v); } };
  };
  const { vault } = g;
  return { bad, g: { ...g, db: { state }, vault: { get: vault.get.bind(vault), list: vault.list.bind(vault), put: vault.put.bind(vault), delete: (name: string) => (bad.secrets ? full() : vault.delete(name)) } } as unknown as ReturnType<typeof ground> };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(what: string, ok: () => unknown): Promise<void> { for (let i = 0; i < 400; i++) { if (ok()) return; await sleep(5); } assert.fail(`timed out: ${what}`); }
/** Whether `p` ends before a timer of `ms` set just before it: a busy computer rings both late, in their order, where the clock would blame `p`. */
export async function within(ms: number, p: () => Promise<unknown>): Promise<boolean> {
  let t: NodeJS.Timeout | undefined;
  const late = new Promise<false>((r) => { t = setTimeout(() => r(false), ms); });
  try { return await Promise.race([p().then(() => true as const), late]); } finally { clearTimeout(t); }
}

export const Data = z.object({ n: z.number(), by: z.string() });
export type Data = z.infer<typeof Data>;
export interface Config { where: string }
export type Ctx = PluginContext<Config, Data>;
export type Over = Partial<Parameters<typeof definePlugin<Config, Data>>[0]>;

export const thing = (over: Over = {}): AnyPlugin => definePlugin<Config, Data>({
  manifest: { api: 1, id: 'thing', title: 'Thing', summary: 's', icon: 'pin', multiple: true, hosts: ['api.thing.example'], links: ['thing.example'], fields: [{ name: 'where', label: 'Where', kind: 'text', required: true }, { name: 'token', label: 'Token', kind: 'secret', required: true }] },
  config: z.object({ where: z.string() }), data: Data, everyMs: 60_000,
  async refresh(ctx) { ctx.save({ n: (ctx.data?.n ?? 0) + 1, by: ctx.secret('token') ?? '' }); },
  cards: (all) => [{ id: 'sum', title: 'All', tone: 'quiet', blocks: [{ type: 'stats', stats: all.map((c) => ({ label: c.title, value: String(c.data?.n ?? '-') })) }], actions: [{ id: 'press', label: 'Press' }] }],
  tools: {
    count: { description: 'd', input: z.object({ add: z.number().optional() }), effect: 'read', words: true, run: (all, i) => ({ facts: Object.fromEntries(all.map((c) => [c.instance, (c.data?.n ?? 0) + Number(i.add ?? 0)])), words: Object.fromEntries(all.map((c) => [c.instance, `words of ${c.title}`])) }) },
  },
  ...over,
});

export function host(plugins: AnyPlugin[], g = ground(), o: Partial<HostOptions> = {}) {
  const told: HubToBrowser[] = [], logs: string[] = [], health: string[] = [];
  const h = new PluginHost({ plugins, db: g.db, vault: g.vault, tell: (m) => told.push(m), read: async () => ({ items: [] }), log: (l) => logs.push(l), health: (_p, _c, x) => health.push(x), stagger: () => 0, tellMs: 5, ...o });
  closers.push(() => h.standby());
  const of = (id: string): PluginState => h.state().find((p) => p.id === id)!;
  const inst = (id: string) => h.state().flatMap((p) => p.instances).find((i) => i.id === id)!;
  return { h, g, told, logs, health, of, inst };
}
export const form = (where = 'here') => ({ title: where, values: { where, token: `secret-${where}` } });

/** A plugin that listens, and how many of its openings are open at once. */
export function counted(closing: number) {
  const seen = { open: 0, most: 0, opened: 0 };
  const p = thing({ refresh: undefined, listen: async (c, l) => {
    seen.opened++;
    seen.most = Math.max(seen.most, ++seen.open);
    c.save({ n: seen.opened, by: '' });
    l.ok();
    return async () => { await sleep(closing); seen.open--; };
  } });
  return { p, seen };
}
