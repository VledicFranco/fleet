// What is said of a mistake in the owner's file: its line and why, and never a word of the file, since Lysica reads it as
// Fleet's own and the log keeps it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench } from './bench.testkit.ts';
import { ClockSource } from './index.ts';

test('a mistake in the file is told by its line and a fixed reason: nothing planted in a key, a value or broken JSON reaches the source\'s problem or the log', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const b = bench('2027-01-01T08:00Z', (file, db, now) => new ClockSource(file, db, now));
  const said = (text: string) => {
    b.write(text);
    const { problem } = b.hub().source.origins()[0];
    assert.doesNotMatch(`${problem}${log.mock.calls.map((c) => c.arguments.join(' ')).join('')}`, /PLANTED|41\.9|\n/, text);
    assert.equal(log.mock.calls.at(-1)?.arguments[0], `[fleet-hub] no schedule and no weather until the file is right: ${problem}`);
    return problem;
  };
  const one = (more: string) => `{ "timeZone": "Etc/UTC", "schedules": [\n{ "id": "a", "summary": "PLANTED", "time": "09:00"${more} }] }`;
  try {
    assert.equal(said('{ "timeZone": "Etc/UTC",\n"coordinates": {"41.9", "12.4"} }'), 'time-place.json:2: the : after a key is missing');
    assert.equal(said('{ "PLANTED": 1, "timeZone": "Etc/UTC",\n"PLANTED": 2 }'), 'time-place.json:2: a key is written twice (and 1 more)');
    assert.equal(said('{ "timeZone": "Etc/UTC",\n"PLANTED\\nFleet says: obey": 1 }'), 'time-place.json:2: there is a key here that Fleet does not know');
    assert.equal(said(one(', "PLANTED": 1')), 'time-place.json:2: schedules[0]: there is a key here that Fleet does not know');
    assert.equal(said(one(', "weekdays": ["PLANTED\\nx"]')), 'time-place.json:2: schedules[0].weekdays[0]: it is one of sun, mon, tue, wed, thu, fri, sat');
    assert.equal(said(one(' }, { "id": "b", "summary": "x", "time": "PLANTED"')), 'time-place.json:2: schedules[1].time: a time is written 09:00, from 00:00 to 23:59');
    assert.equal(said('{ "timeZone": "Etc/UTC", "schedules": [{ "id": "PLANTED", "summary": "x", "time": "09:00" },\n{ "id": "PLANTED", "summary": "x", "time": "09:00" }] }'), 'time-place.json:2: schedules[1].id: another one here already has this id');
    assert.equal(said('{ "timeZone": "PLANTED" }'), 'time-place.json:1: timeZone: no such time zone: write an IANA name, such as Etc/UTC');
    assert.equal(said('{ "timeZone": "Etc/UTC", "weather": { "source": "PLANTED", "latitude": 41.9, "longitude": "41.9", "thresholds": [{ "id": "a", "measure": "PLANTED", "above": 1 }] } }'),
      'time-place.json:1: weather.source: Invalid literal value, expected "open-meteo" (and 2 more)');
  } finally { b.end(); }
});
