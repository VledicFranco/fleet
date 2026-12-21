// A persona file beside a hub's real store, for the tests of what the owner does with it (persona-file.test.ts) and of what
// other releases left in it (persona-releases.test.ts).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../store/index.ts';
import { PersonaFile, type PersonaRead } from './index.ts';

export const NOVA = { name: 'Nova', identity: 'A calm lighthouse keeper.\nNever in a hurry.', style: '- One sentence at a time.', voice: 'Kore' };

/** A persona file beside a hub's real store. `restart()` is the next hub (or release) on the same data. */
export function file() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-persona-'));
  const dir = path.join(root, 'owner');
  fs.mkdirSync(dir);
  const at = path.join(dir, 'persona.json');
  const logs: string[] = [];
  const said: Array<[string, string, Record<string, unknown>]> = [];
  let db = new Db(path.join(root, 'hub'));
  const hub = {
    get db() { return db; },
    handingOver: false,
    audit: (actor: string, action: string, _refs: object, data: Record<string, unknown>) => { said.push([actor, action, data]); },
    event: (e: { kind: string; actor: string; data: Record<string, unknown> }) => { said.push([e.actor, e.kind, e.data]); },
  };
  const open = (p = at) => new PersonaFile(p, hub, (l) => logs.push(l));
  const f = {
    dir, at, logs, said, hub, open, p: open(), put: (s: string | Buffer) => fs.writeFileSync(at, s),
    json: () => JSON.parse(fs.readFileSync(at, 'utf8')) as unknown,
    restart: () => { db.close(); db = new Db(path.join(root, 'hub')); f.p = open(); },
    done: () => { db.close(); fs.rmSync(root, { recursive: true, force: true }); },
  };
  return f;
}
/** What a read says of who she is: the fields in force, and what is wrong with the file. */
export const brief = (r: PersonaRead) => ({ persona: r.persona, problem: r.problem });
