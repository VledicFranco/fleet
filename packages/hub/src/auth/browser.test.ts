import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedHosts, browserRefusal, hostAllowed, hostName, originMatches, parseHost } from './browser.ts';

test('host names lose their port and brackets, in lower case', () => {
  assert.equal(hostName('LocalHost:7300'), 'localhost');
  assert.equal(hostName('[::1]:7300'), '::1');
  assert.equal(hostName('box.tail1.ts.net'), 'box.tail1.ts.net');
  assert.equal(hostName('box.tail1.ts.net.'), 'box.tail1.ts.net');
});

test('a Host parses to a name and a written port, or to nothing', () => {
  assert.deepEqual(parseHost('LOCALHOST:7300'), { name: 'localhost', port: '7300' });
  assert.deepEqual(parseHost('box.tail1.ts.net.'), { name: 'box.tail1.ts.net', port: null });
  assert.deepEqual(parseHost('[::1]:80'), { name: '::1', port: '80' });
  for (const h of ['evil.com:abc', 'evil.com:1:2', '::1', '[nothex]', 'a b', '', undefined]) assert.equal(parseHost(h), null, String(h));
});

test('Origin and Host compare the same however a proxy spells them, and a port is never dropped across schemes', () => {
  for (const [origin, host] of [['http://localhost:7300', 'LOCALHOST:7300'], ['https://box.tail1.ts.net', 'box.tail1.ts.net:443'], ['https://box.tail1.ts.net', 'box.tail1.ts.net.'], ['http://[::1]:7300', '[::1]:7300'], ['http://127.0.0.1', '127.0.0.1:80']]) {
    assert.ok(originMatches(origin, host), `${origin} vs ${host}`);
  }
  for (const [origin, host] of [
    ['http://127.0.0.1:3000', '127.0.0.1:7300'], ['null', '127.0.0.1:7300'], ['http://evil.example', 'box.tail1.ts.net'],
    // A page on :80 must not match a hub on :443, nor the other way round.
    ['http://127.0.0.1', '127.0.0.1:443'], ['https://127.0.0.1', '127.0.0.1:80'], ['http://box.tail1.ts.net:443', 'box.tail1.ts.net'], ['https://box.tail1.ts.net:80', 'box.tail1.ts.net'],
    // A Host without a port is tailscale serve's https on 443: a page on http port 80 of the same name is not it.
    ['http://box.tail1.ts.net', 'box.tail1.ts.net'], ['http://127.0.0.1', '127.0.0.1'], ['https://box.tail1.ts.net:443', 'box.tail1.ts.net:8443'],
    ['file:///x', 'localhost'], ['chrome-extension://abc', 'abc'],
  ]) assert.ok(!originMatches(origin, host), `${origin} vs ${host}`);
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

test('FLEET_HUB_ALLOWED_HOSTS and the public URL add names; a URL gives its host, a Unicode name its punycode, nonsense is reported', () => {
  assert.deepEqual(allowedHosts({ FLEET_HUB_ALLOWED_HOSTS: ' fleet.lan , box ' }, 'http://hub:7300'), { hosts: ['fleet.lan', 'box', 'hub:7300'], unreadable: [] });
  const odd = allowedHosts({ FLEET_HUB_ALLOWED_HOSTS: 'http://box.lan:8080,bücher.lan,a b' }, 'not a url');
  assert.deepEqual(odd, { hosts: ['box.lan:8080', 'xn--bcher-kva.lan'], unreadable: ['a b'] });
  assert.ok(hostAllowed('xn--bcher-kva.lan', odd.hosts));
});

test('the hub\'s page on plain http port 80 is refused with the reason, not as another origin', () => {
  assert.match(browserRefusal({ method: 'GET', host: '127.0.0.1', origin: 'http://127.0.0.1' }, []) ?? '', /plain http port 80/);
  assert.match(browserRefusal({ method: 'GET', host: '127.0.0.1', origin: 'http://127.0.0.1:3000' }, []) ?? '', /another origin/);
  assert.match(browserRefusal({ method: 'GET', host: '127.0.0.1', origin: 'http://127.0.0.1:80' }, []) ?? '', /plain http port 80/, 'a written :80 is the same page');
  assert.match(browserRefusal({ method: 'GET', host: '127.0.0.1', origin: 'http://localhost' }, []) ?? '', /another origin/, 'another name');
  assert.equal(browserRefusal({ method: 'GET', host: '127.0.0.1', origin: 'https://127.0.0.1' }, []), null, 'https without a port: tailscale serve');
});

test('a Host the hub cannot read is named in the refusal', () => {
  assert.match(browserRefusal({ method: 'GET', host: 'evil.com:abc' }, []) ?? '', /a Host it cannot read \(evil\.com:abc\)/);
});
