// A clock that a spec puts forward, for what has lasted: preloaded into a hub and its computers (NODE_OPTIONS), it adds the milliseconds in
// the file E2E_CLOCK_AHEAD names to every «now». The spec writes that file once what is to last has begun; until then they have the real time.
import fs from 'node:fs';
const Real = Date;
let ahead = 0;
const read = () => { try { ahead = Number(fs.readFileSync(process.env.E2E_CLOCK_AHEAD, 'utf8')); } catch { /* not yet */ } };
read();
setInterval(read, 100).unref();
globalThis.Date = class extends Real {
  constructor(...at) { if (at.length) super(...at); else super(Real.now() + ahead); }
  static now() { return Real.now() + ahead; }
};
