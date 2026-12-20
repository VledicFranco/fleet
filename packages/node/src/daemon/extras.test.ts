import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mcpCommand } from './extras.ts';

test('the fleet MCP server is started from a file that exists, on Windows too', () => {
  const { main } = mcpCommand();
  assert.ok(fs.existsSync(main), main);
  assert.doesNotMatch(main, /^[\\/][A-Za-z]:/, 'a drive letter behind a slash is read as C:\\C:\\…');
});

// A space makes the URL's pathname (my%20fleet) differ from the path on every system, so Linux, where local CI runs,
// fails too when the URL is not converted; a drive letter makes them differ on Windows only.
test("the fleet MCP server's path is the file its URL names, not the URL's pathname", () => {
  const file = path.resolve('my fleet', 'main.ts');
  assert.equal(mcpCommand(pathToFileURL(file).href).main, file);
});
