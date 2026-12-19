import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mcpCommand } from './extras.ts';

test('the fleet MCP server is started from a file that exists, on Windows too', () => {
  const { main } = mcpCommand();
  assert.ok(fs.existsSync(main), main);
  assert.doesNotMatch(main, /^[\\/][A-Za-z]:/, 'a drive letter behind a slash is read as C:\\C:\\…');
});
