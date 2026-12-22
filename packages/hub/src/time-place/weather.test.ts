// The weather as outside events (E-3 AC-2), against a stand-in source: one event for each time the forecast goes past the
// owner's threshold, none for staying there. No test here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import type { WeatherMeasure } from '@fleet/protocol';
import { at, bench } from './bench.testkit.ts';
import { standing } from './crossing.ts';
import { openMeteo, WeatherSource } from './index.ts';
import { NoForecast, type ForecastAsk, type Hour } from './open-meteo.ts';

const HOUR = 3_600_000;
const rain = { id: 'rain', measure: 'precipitationChance', above: 70, hours: 3 };
const placed = (...thresholds: object[]) => ({ timeZone: 'Etc/UTC', weather: { source: 'open-meteo', latitude: 1.23456, longitude: -2.34567, thresholds } });

/** The stand-in: what it says of every measure from the current hour on, or the error it fails with. */
function weatherBench(config: unknown = placed(rain)) {
  const says: { values: Array<number | null>; fails: Error | null; asks: ForecastAsk[]; hold: Promise<void> | null } = { values: [10, 10, 10], fails: null, asks: [], hold: null };
  const b = bench('2027-01-01T08:20Z', (file, db, now) => new WeatherSource(file, db, async (ask) => {
    says.asks.push(ask);
    await says.hold;
    if (says.fails) throw says.fails;
    const hour = Math.floor(now() / HOUR) * HOUR;
    const hours = says.values.flatMap((value, i): Hour[] => (value === null ? [] : [{ at: hour + i * HOUR, value }]));
    return new Map(ask.measures.map((m): [WeatherMeasure, Hour[]] => [m, hours]));
  }, now));
  if (config) b.write(config);
  const settled = () => new Promise((r) => setImmediate(r));
  return {
    ...b, says, settled,
    /** An hour later, with this forecast. */
    async hour(...values: Array<number | null>) { b.clock.now += HOUR; says.values = values; await b.hub().source.tick(); },
    async restart() { b.down(); b.up(); await settled(); },
    end: () => b.end(),
  };
}

test('E-3 AC-2: the forecast crossing the threshold emits one event, not one for every poll above it, also across a restart; crossing it again emits another', async () => {
  const b = weatherBench();
  try {
    b.hub().desk.serve();
    await b.settled();
    assert.deepEqual([b.says.asks.length, b.events().length], [1, 0]);
    await b.hour(10, 70, 10);
    assert.equal(b.events().length, 0, 'at the threshold is not above it');
    await b.hour(10, 80, 95);
    const [e] = b.events();
    assert.deepEqual({ source: e.source, kind: e.kind, at: e.at, summary: e.summary, payload: e.payload }, {
      source: 'weather.rain', kind: 'weather.threshold', at: '2027-01-01T10:20:00.000Z',
      summary: 'Forecast: chance of precipitation above 70 % from 2027-01-01 11:00, highest 95 % at 2027-01-01 12:00',
      payload: { measure: 'precipitationChance', unit: '%', above: 70, hours: 3, first: { at: '2027-01-01 11:00', value: 80 }, most: { at: '2027-01-01 12:00', value: 95 }, timeZone: 'Etc/UTC' },
    });
    await b.hour(90, 90, 90);
    await b.restart();
    await b.hour(90, 90, 90);
    assert.equal(b.events().length, 1);
    await b.hour(10, 10, 10);
    await b.restart();
    await b.hour(10, 10, 75);
    assert.equal(b.events().length, 2);
    assert.deepEqual(b.log.map((l) => l.data), [{ event: 1, source: 'weather.rain' }, { event: 2, source: 'weather.rain' }], 'the log has none of it');
  } finally { b.end(); }
});

test('E-3 AC-2: a crossing that happened while the hub was down emits after the restart; so does one a hub that was killed had only written down', async () => {
  const b = weatherBench();
  try {
    b.hub().desk.serve();
    await b.settled();
    b.says.values = [80, 80, 80];
    await b.restart();
    assert.equal(b.events().length, 1);
    await b.hour(10, 10, 10);
    const state = b.hub().db.state('weather.thresholds', (v) => v as Record<string, unknown>);
    state.set('rain', { ...state.get('rain')!, past: true, untold: { kind: 'weather.threshold', key: 'k', summary: 'it crossed' } });
    b.says.fails = new NoForecast('no answer');
    await b.restart();
    await b.restart();
    assert.deepEqual(b.events().map((e) => e.key).slice(1), ['k']);
  } finally { b.end(); }
});

test('E-3 AC-2: below a threshold works the same, and each threshold looks only as far ahead as its own hours', async () => {
  const b = weatherBench(placed({ id: 'frost', measure: 'temperature', below: 0, hours: 2, domain: 'home' }, { id: 'later', measure: 'temperature', below: 0, hours: 3 }));
  try {
    b.says.values = [3, 0, -4];
    b.hub().desk.serve();
    await b.settled();
    assert.deepEqual(b.says.asks.map((a) => [a.measures, a.hours]), [[['temperature'], 3]]);
    assert.deepEqual(b.events().map((e) => [e.source, e.summary]), [['weather.later', 'Forecast: temperature below 0 °C from 2027-01-01 10:00, lowest -4 °C at 2027-01-01 10:00']]);
    await b.hour(0, -4, 1);
    assert.deepEqual(b.events().map((e) => [e.source, e.domain]), [['weather.later', undefined], ['weather.frost', 'home']]);
  } finally { b.end(); }
});

test('E-3 AC-2: without a weather source configured nothing is asked, and the source is not listed', async () => {
  for (const config of [null, { timeZone: 'Etc/UTC', schedules: [] }]) {
    const b = weatherBench(config);
    try {
      b.hub().desk.serve();
      await b.hour(99, 99, 99);
      assert.deepEqual([b.says.asks.length, b.hub().desk.list().sources], [0, []]);
    } finally { b.end(); }
  }
});

test('a forecast that does not come, or lacks hours, changes nothing and says why; it is asked again in five minutes, else in an hour', async () => {
  const b = weatherBench();
  const problem = () => b.hub().desk.list().sources[0].problem;
  try {
    b.says.values = [80, 80, 80];
    b.hub().desk.serve();
    await b.settled();
    b.clock.now += HOUR - 1;
    await b.hub().source.tick();
    assert.equal(b.says.asks.length, 1);
    b.says.fails = new NoForecast('HTTP 503');
    await b.hour();
    assert.equal(problem(), 'the forecast did not come: HTTP 503');
    b.says.fails = null;
    b.says.values = [10, null, 10];
    b.clock.now += 5 * 60_000;
    await b.hub().source.tick();
    assert.equal(b.says.asks.length, 3);
    assert.equal(problem(), 'the forecast does not have all of its hours');
    await b.hour(80, 80, 80);
    assert.deepEqual([problem(), b.events().length], [undefined, 1], 'it had never been known to go back below');
  } finally { b.end(); }
});

test('E-3 AC-2: a computer clock that ran ahead and was set right does not silence the weather', async () => {
  const b = weatherBench();
  try {
    b.clock.now += 1000 * HOUR;
    b.hub().desk.serve();
    await b.settled();
    b.clock.now -= 1000 * HOUR;
    b.says.values = [80, 80, 80];
    await b.hub().source.tick();
    assert.deepEqual([b.says.asks.length, b.events().length], [2, 1]);
    await b.hub().source.tick();
    assert.equal(b.says.asks.length, 2, 'and then once an hour as before');
  } finally { b.end(); }
});

test('a threshold whose event cannot be kept holds up no other, and is tried again in five minutes', async (t) => {
  t.mock.method(console, 'error', () => {});
  const b = weatherBench(placed(rain, { ...rain, id: 'rain2' }));
  try {
    b.says.values = [80, 80, 80];
    const store = b.hub().db.outside;
    t.mock.method(store, 'add', () => { throw new Error('disk full'); }, { times: 1 });
    b.hub().desk.serve();
    await b.settled();
    assert.deepEqual(b.events().map((e) => e.source), ['weather.rain2']);
    b.clock.now += 5 * 60_000;
    await b.hub().source.tick();
    assert.deepEqual(b.events().map((e) => e.source), ['weather.rain2', 'weather.rain']);
  } finally { b.end(); }
});

test('the first hour past a threshold is the earliest, in whatever order the hours come', () => {
  const now = at('2027-01-01T08:20Z'), hour = at('2027-01-01T08:00Z');
  const hours = [{ at: hour + 2 * HOUR, value: 90 }, { at: hour, value: 10 }, { at: hour + HOUR, value: 80 }];
  assert.deepEqual(standing({ id: 'rain', measure: 'precipitationChance', above: 70, hours: 3 }, hours, now), { first: hours[2], most: hours[0] });
});

test('an answer that unpacks to more than a megabyte is given up, not read whole', async () => {
  const packed = zlib.gzipSync(Buffer.alloc(64 * 1024 * 1024, ' '));
  const server = http.createServer((_, res) => { res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' }); res.end(packed); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const forecast = openMeteo(((_url: string, init: RequestInit) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, init)) as unknown as typeof fetch);
    await assert.rejects(forecast({ latitude: 0, longitude: 0, measures: ['gusts'], hours: 1 }, new AbortController().signal), (e) => e instanceof NoForecast && e.message === 'its answer is too large');
  } finally { server.closeAllConnections(); server.close(); }
});

test('a forecast that comes once another hub has the port changes nothing', async () => {
  const b = weatherBench();
  try {
    let free = () => {};
    b.says.hold = new Promise((r) => { free = r; });
    b.says.values = [80, 80, 80];
    b.hub().desk.serve();
    b.hub().desk.standby();
    free();
    await b.settled();
    assert.deepEqual([b.events().length, b.hub().db.state('weather.thresholds', (v) => v).count()], [0, 0]);
    b.hub().desk.serve();
    await b.settled();
    assert.equal(b.events().length, 1, 'a rollback asks again');
  } finally { b.end(); }
});

test('E-3 AC-2: Open-Meteo is told the place to two decimals and the measures, follows no redirect, and none of its words get past', async () => {
  const asked: Array<{ url: URL; redirect?: string }> = [];
  let answer: () => Response = () => Response.json({ PLANTED: 'x', hourly: { time: [3600, 7200, 'PLANTED', 10800], precipitation_probability: [5, null, 9, 'PLANTED'], temperature_2m: [1, 2, 3, 4] } });
  const forecast = openMeteo((async (url: string, init: RequestInit) => { asked.push({ url: new URL(url), redirect: init.redirect }); return answer(); }) as unknown as typeof fetch);
  const ask = () => forecast({ latitude: 1.23456, longitude: -2.34567, measures: ['precipitationChance', 'temperature'], hours: 4 }, new AbortController().signal);
  assert.deepEqual([...await ask()], [['precipitationChance', [{ at: 3_600_000, value: 5 }]], ['temperature', [{ at: 3_600_000, value: 1 }, { at: 7_200_000, value: 2 }, { at: 10_800_000, value: 4 }]]]);
  const { url, redirect } = asked[0];
  assert.deepEqual([url.origin, url.pathname, redirect], ['https://api.open-meteo.com', '/v1/forecast', 'error']);
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    latitude: '1.23', longitude: '-2.35', hourly: 'precipitation_probability,temperature_2m', forecast_hours: '4', timeformat: 'unixtime', temperature_unit: 'celsius', wind_speed_unit: 'kmh', precipitation_unit: 'mm',
  });
  for (const [reply, why] of [
    [() => new Response('{"reason":"PLANTED"}', { status: 400 }), 'HTTP 400'], [() => new Response('PLANTED'), 'its answer is not JSON'],
    [() => Response.json(null), 'its answer has no hours'], [() => { throw new TypeError('PLANTED'); }, 'no answer'],
  ] as Array<[() => Response, string]>) {
    answer = reply;
    await assert.rejects(ask, (e) => e instanceof NoForecast && e.message === why);
  }
});
