// Writes fleet-settings.json: per-session hooks + statusline injected with `claude --settings <file>`.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const D = path.dirname(fileURLToPath(import.meta.url));
const h = (ev) => [{ hooks: [{ type: 'command', command: `${D}/hook.sh ${ev}` }] }];
const s = { statusLine: { type: 'command', command: `${D}/statusline.sh` }, hooks: {} };
for (const ev of ['SessionStart', 'UserPromptSubmit', 'Stop', 'Notification', 'PermissionRequest', 'PreToolUse', 'SessionEnd']) s.hooks[ev] = h(ev);
fs.writeFileSync(path.join(D, 'fleet-settings.json'), JSON.stringify(s, null, 1));
console.log(path.join(D, 'fleet-settings.json'));
