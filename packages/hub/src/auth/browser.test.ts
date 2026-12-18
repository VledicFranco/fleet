import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedHosts, browserRefusal, hostAllowed, hostKey, hostName, originMatches } from './browser.ts';

test('host names lose their port and brackets, in lower case', () => {
  assert.equal(hostName('LocalHost:7300'), 'localhost');
  assert.equal(hostName('[::1]:7300'), '::1');
  assert.equal(hostName('box.tail1.ts.net'), 'box.tail1.ts.net');
  assert.equal(hostName('box.tail1.ts.net.'), 'box.tail1.ts.net');
});

test('Origin and Host compare the same however a proxy spells them: case, a trailing dot, a default port', () => {
  assert.equal(hostKey('LOCALHOST:7300'), 'localhost:7300');
  assert.equal(hostKey('box.tail1.ts.net.:443'), 'box.tail1.ts.net');
  assert.equal(hostKey('[::1]:80'), '[::1]');
  for (const [origin, host] of [['http://localhost:7300', 'LOCALHOST:7300'], ['https://box.tail1.ts.net', 'box.tail1.ts.net:443'], ['https://box.tail1.ts.net', 'box.tail1.ts.net.'], ['http://[::1]:7300', '[::1]:7300']]) {
    assert.ok(originMatches(origin, host), `${origin} vs ${host}`);
  }
  for (const [origin, host] of [['http://127.0.0.1:3000', '127.0.0.1:7300'], ['null', '127.0.0.1:7300'], ['http://evil.example', 'box.tail1.ts.net']]) assert.ok(!originMatches(origin, host), origin);
  assert.ok(!originMatches('http://127.0.0.1:7300', undefined));
});

test('the hub answers to addresses, localhost, Tailscale names and the names it was given; never to another name', () => {
  for (const h of ['127.0.0.1:7300', '100.101.102.103', '[::1]:7300', 'localhost:7300', 'box.tail1.ts.net', 'hub:7300']) assert.ok(hostAllowed(h, ['hub:7300']), h);
  for (const h of ['evil.example:7300', 'hub', 'ts.net.evil.example', 'localhost.evil.example', '', undefined]) assert.ok(!hostAllowed(h, h === 'hub' ? [] : ['hub:7300']), String(h));
});

test('a browser request needs the hub\'s own Origin when it sends one, and JSON for a POST', () => {
  const ok = { method: 'POST', host: '127.0.0.1:7300', origin: 'http://127.0.0.1:7300', contentType: 'application/json; charset=utf-8' };
  assert.equal(browserRefusal(ok, []), null);
  assert.equal(browserRefusal({ method: 'GET', host: '127.0.0.1:7300' }, []), null, 'a same-origin GET sends no Origin');
  assert.equal(browserRefusal({ method: 'DELETE', host: '127.0.0.1:7300', origin: 'http://127.0.0.1:7300' }, []), null, 'a DELETE has no body');
  assert.match(browserRefusal({ ...ok, origin: 'http://127.0.0.1:3000' }, []) ?? '', /another origin/);
  assert.match(browserRefusal({ ...ok, origin: 'null' }, []) ?? '', /another origin/);
  assert.match(browserRefusal({ ...ok, contentType: 'text/plain' }, []) ?? '', /JSON/);
  assert.match(browserRefusal({ ...ok, contentType: undefined }, []) ?? '', /JSON/);
  assert.match(browserRefusal({ ...ok, host: 'evil.example:7300', origin: 'http://evil.example:7300' }, []) ?? '', /FLEET_HUB_ALLOWED_HOSTS/);
});

test('FLEET_HUB_ALLOWED_HOSTS and the public URL add names', () => {
  assert.deepEqual(allowedHosts({ FLEET_HUB_ALLOWED_HOSTS: ' fleet.lan , box ' }, 'http://hub:7300'), ['fleet.lan', 'box', 'hub:7300']);
  assert.deepEqual(allowedHosts({}, 'not a url'), []);
});
