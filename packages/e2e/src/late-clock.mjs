// A hub's clock put forward, for a spec about what has lasted: preloaded into the hub alone (NODE_OPTIONS), it adds
// E2E_CLOCK_AHEAD_MS to every «now». Its computers keep the real time, so whatever they say happened reads as that long ago.
const Real = Date, ahead = Number(process.env.E2E_CLOCK_AHEAD_MS);
globalThis.Date = class extends Real {
  constructor(...at) { if (at.length) super(...at); else super(Real.now() + ahead); }
  static now() { return Real.now() + ahead; }
};
