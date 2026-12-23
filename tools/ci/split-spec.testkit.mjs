// Test support for the plan's and the results' tests: where a browser test file is, and one that local CI may cut.
export const at = (n) => `packages/e2e/tests/${n}.spec.ts`;
/** A spec shaped like mission.spec.ts: one fleet for the file, the line that lets it be cut, a block that only looks, a serial one. */
export const SPLIT = [
  "import { test } from '@playwright/test';", //               1
  'test.beforeAll(async () => {});', //                        2
  '// local-ci: its top-level blocks stand alone', //          3
  "test.describe('looks', () => {", //                         4
  '  for (const s of SIZES) {', //                             5
  '    test(`${s}`, async () => {});', //                      6
  '  }', //                                                    7
  '});', //                                                    8
  '', //                                                       9
  "test.describe('uses', () => {", //                          10
  "  test.describe.configure({ mode: 'serial' });", //         11
  "  test('one', async () => {});", //                         12
  "  test('two', async () => {});", //                         13
  '});', //                                                    14
  '',
].join('\n');
