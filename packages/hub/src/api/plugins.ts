// The plugins' routes (ADR-017, docs/spec.md «Plugins»): the owner connects, changes and removes accounts, logs in on a
// provider's page and presses a card's buttons; the supervisor lists and calls their tools, and nothing else. A write of
// hers passes the provenance gate, and every write and every tool call is audited by name (a tool and a button
// before they run, for one that fails may have done its work): never a setting's value, a tool's input or a word of what it read.
// A button, and taking it back, is an answer of the owner's (answers.ts): sent again with its mark it is told what it was the first time.
import { placeAsked, type Place } from '../connections/index.ts';
import { HttpError } from '../errors.ts';
import { outcome, type Hub } from '../fleet/index.ts';
import type { PluginHost } from '../plugins/index.ts';
import { Answers } from './answers.ts';
import { shadowGate, str } from './common.ts';
import type { Ctx, Router } from './router.ts';

/** `host` null: this hub runs without plugins, and `problem` says why. */
export interface PluginDeps { host: PluginHost | null; problem?: string }
export const NO_PLUGINS: PluginDeps = { host: null, problem: 'this hub runs without plugins' };

const NOWHERE = { sessionId: null };

/**
 * The address the owner has Fleet open at, for a login on a provider's page to come back to: what their page says, held to
 * what the request itself was sent to, so nobody can have a login's code sent elsewhere.
 */
export function pageOf(said: unknown, host: string | undefined): string {
  const u = typeof said === 'string' ? URL.parse(said) : null;
  const own = u && (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)));
  if (!u || u.origin !== said || u.host !== host) throw new HttpError(400, 'page is the address this page is open at');
  if (!own) throw new HttpError(409, 'A login on a provider\'s page comes back only to an https address, or to this computer: open Fleet there first');
  return u.origin;
}

export function pluginRoutes(r: Router, hub: Hub, deps: PluginDeps): void {
  const host = (): PluginHost => { if (!deps.host) throw new HttpError(503, deps.problem ?? 'no plugins'); return deps.host; };
  const audit = (c: Ctx, action: string, data: Record<string, unknown>) => hub.audit(c.actor, `plugin.${action}`, {}, data);
  const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  /** Its domain and what it is for (E-5), as far as the request says. `id`: the connection's, once it has one. */
  const place = ({ domain, purpose }: Ctx['body'], id?: string): Place => (domain === undefined && purpose === undefined ? {} : placeAsked({ domain, purpose }, hub.domains.config.domains, id === undefined ? undefined : host().domainOf(id)));
  const answers = new Answers(hub), serves = () => host().mustRun();
  const orNull = (v: unknown) => (typeof v === 'string' && v ? v : null);

  r.route('GET', '/api/plugins', () => ({ plugins: deps.host?.state() ?? [], ...(deps.host ? {} : { problem: deps.problem }) }), true);

  // ---- the supervisor's: what she can call now, and calling it
  r.route('GET', '/api/plugins/tools', () => ({ tools: deps.host?.tools() ?? [] }));
  r.route('POST', '/api/plugins/tools/:tool', async (c) => {
    const name = c.params[0];
    const { effect, plugin } = host().tool(name);
    if (c.actor === 'supervisor' && effect === 'write') shadowGate(hub, c, name, NOWHERE);
    const record = audit(c, 'tool', { tool: name, plugin: plugin.manifest.id, effect });
    return { result: await outcome(record, () => host().callTool(name, bag(c.body.input), c.actor === 'supervisor' ? 'supervisor' : 'human')) };
  });

  // ---- the owner's
  r.route('POST', '/api/plugins/connections', async (c) => {
    const plugin = str(c.body.plugin, 'plugin');
    const id = await host().create(plugin, { title: c.body.title, values: c.body.values, place: place(c.body) });
    audit(c, 'connect', { plugin, connection: id });
    return { id };
  }, true);
  r.route('POST', '/api/plugins/connections/:id', async (c) => {
    const { title, enabled, words, values } = c.body;
    const put = place(c.body, c.params[0]);
    const changed = await host().update(c.params[0], { title, enabled, words, values, place: put });
    audit(c, 'update', { connection: c.params[0], ...(changed.length ? { changed } : {}), ...(put.domain === undefined ? {} : { domain: put.domain }), ...(enabled === undefined ? {} : { enabled }), ...(words === undefined ? {} : { words }), ...(values === undefined ? {} : { fields: Object.keys(bag(values)) }) });
    return { ok: true };
  }, true);
  r.route('DELETE', '/api/plugins/connections/:id', async (c) => { await host().remove(c.params[0]); audit(c, 'remove', { connection: c.params[0] }); return { ok: true }; }, true);
  r.route('POST', '/api/plugins/connections/:id/again', async (c) => { await host().again(c.params[0]); audit(c, 'again', { connection: c.params[0] }); return { ok: true }; }, true);
  r.route('POST', '/api/plugins/connections/:id/login', (c) => {
    const url = host().connect(c.params[0], pageOf(c.body.page, c.req.headers.host));
    audit(c, 'login', { connection: c.params[0] });
    return { url };
  }, true);
  r.route('POST', '/api/plugins/login', async (c) => {
    const id = await host().finish(str(c.body.state, 'state'), str(c.body.code, 'code'));
    audit(c, 'logged-in', { connection: id });
    return { id };
  }, true);
  r.route('POST', '/api/plugins/act/:plugin', (c) => answers.once(c, async () => {
    const plugin = c.params[0], action = str(c.body.action, 'action');
    const target = { instance: orNull(c.body.instance), card: str(c.body.card, 'card'), item: orNull(c.body.item), action, at: orNull(c.body.at) };
    const h = host();
    audit(c, 'act', { plugin, action, ...(target.instance ? { connection: target.instance } : {}) });
    return h.act(plugin, target);
  }, (first) => first ?? {}, serves), true);
  r.route('POST', '/api/plugins/undo/:name', (c) => answers.once(c, async () => { await host().undo(c.params[0], (of) => audit(c, 'undo', of)); return { ok: true }; }, () => ({ ok: true }), serves), true);
  /** The page says where the owner is, by itself and no act of theirs: what «today» means to a plugin. */
  r.route('PUT', '/api/plugins/zone', (c) => { host().setZone(str(c.body.zone, 'zone')); return { ok: true }; }, true);
}
