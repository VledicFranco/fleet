// Keyboard input: an escape-sequence parser over the raw terminal stream (arrows, Esc, Shift+Tab, bracketed paste,
// Ctrl-C) and what each key does on each screen.
import fs from 'node:fs';
import { COLOR, FILES, MODES, configDir, cwd, log, readJson, writeJson } from './config.mjs';
import { holdsPicture, pastePictures } from './pictures.mjs';
import { S } from './state.mjs';
import { L, OFFERED, render } from './render.mjs';
import { afterOnboarding, nextAfterLogin, enterMain, answerAccount, processQueue, submit, exit } from './flows.mjs';

function onKey(k) {
  log('key', k.type, k.ch ?? '');
  if (k.type === 'ctrl-c') {
    if (S.screen === 'main' && S.input) { S.input = ''; render(); return; }
    const now = Date.now();
    if (now - S.ctrlCAt < 1000) { exit(0, 'prompt_input_exit'); return; }
    S.ctrlCAt = now; S.note = 'Press Ctrl-C again to exit'; render();
    return;
  }
  switch (S.screen) {
    case 'onboarding':
      if (k.type === 'up') S.themeSel = Math.max(0, S.themeSel - 1);
      else if (k.type === 'down') S.themeSel = Math.min(4, S.themeSel + 1);
      else if (k.type === 'enter') { fs.mkdirSync(configDir, { recursive: true }); fs.writeFileSync(FILES.onboarded, new Date().toISOString()); afterOnboarding(); return; }
      render();
      return;
    case 'login-method':
      if (k.type === 'up') S.loginSel = Math.max(0, S.loginSel - 1);
      else if (k.type === 'down') S.loginSel = Math.min(2, S.loginSel + 1);
      else if (k.type === 'char' && /^[123]$/.test(k.ch)) { S.loginSel = Number(k.ch) - 1; S.screen = 'login-code'; S.code = ''; }
      else if (k.type === 'enter') { S.screen = 'login-code'; S.code = ''; }
      render();
      return;
    case 'login-code':
      if (k.type === 'char' || k.type === 'paste') S.code += k.ch.replace(/[\r\n]/g, '');
      else if (k.type === 'backspace') S.code = S.code.slice(0, -1);
      else if (k.type === 'esc') S.screen = 'login-method';
      else if (k.type === 'enter' && S.code.trim()) {
        writeJson(FILES.creds, { fake: true, createdAt: new Date().toISOString() });
        S.screen = 'login-done';
      }
      render();
      return;
    case 'login-done':
      if (k.type === 'enter') { nextAfterLogin(); return; }
      return;
    case 'trust':
      if (k.type === 'up' || k.type === 'down') S.trustSel = S.trustSel ? 0 : 1;
      else if (k.type === 'esc') { exit(1, 'other'); return; }
      else if (k.type === 'enter') {
        if (S.trustSel === 1) {
          const list = readJson(FILES.trusted, []);
          writeJson(FILES.trusted, [...(Array.isArray(list) ? list : []), cwd]);
          enterMain();
          return;
        }
        exit(1, 'other');
        return;
      }
      render();
      return;
    case 'another-account':
      if (k.type === 'esc' || k.type === 'enter') { void answerAccount(k.type === 'esc' ? 0 : S.accountSel); return; }
      if (k.type === 'up') S.accountSel = Math.max(0, S.accountSel - 1);
      else if (k.type === 'down') S.accountSel = Math.min(3, S.accountSel + 1);
      render();
      return;
    default:
      return onMainKey(k);
  }
}

function onMainKey(k) {
  if (S.usagePanel) { if (k.type === 'esc') { S.usagePanel = false; render(); } return; }
  // The agent view, opened by ← on an empty box: Esc returns; what is typed there would start a new agent, which fake-claude has not.
  if (S.agentView) { if (k.type === 'esc') { S.agentView = false; render(); } return; }
  // «/cd»: whether to trust another folder. What a yes shows was not recorded: here the box is back either way, and the session stays in its folder.
  if (S.moveTo) {
    if (k.type === 'up' || k.type === 'down') S.moveTo.sel = S.moveTo.sel ? 0 : 1;
    else if (k.type === 'esc' || k.type === 'enter') { S.moveTo = null; processQueue(); }
    render();
    return;
  }
  // An offer over the box: a digit or an Enter takes one, which the conversation says; what else is typed there is lost. (What real Claude Code does with a paste there is not known.)
  if (S.offer) {
    const o = S.offer, take = (i) => { S.offer = null; S.conv.push(L(`  ⎿ \u00a0${i < 0 ? 'Left the offer' : `Took the offer: ${OFFERED[i]}`}`, COLOR.gray)); render(); processQueue(); };
    if (k.type === 'up' || k.type === 'down') { o.sel = Math.min(OFFERED.length - 1, Math.max(0, o.sel + (k.type === 'up' ? -1 : 1))); render(); }
    else if (k.type === 'char' && Number(k.ch) >= 1 && Number(k.ch) <= OFFERED.length) take(Number(k.ch) - 1);
    else if (k.type === 'enter') take(o.sel);
    else if (k.type === 'esc') take(-1);
    return;
  }
  if (S.permission) {
    const p = S.permission;
    const no = p.modes.length; // after its yeses, one of `modes` each
    const choose = (i) => { S.mode = p.modes[i] ?? S.mode; p.resolve(i === no ? 'deny' : i ? 'always' : 'allow'); };
    if (k.type === 'up') { p.sel = Math.max(0, p.sel - 1); render(); }
    else if (k.type === 'down') { p.sel = Math.min(no, p.sel + 1); render(); }
    else if (k.type === 'char' && /^[1-9]$/.test(k.ch) && Number(k.ch) <= no + 1) choose(Number(k.ch) - 1);
    else if (k.type === 'enter') choose(p.sel);
    else if (k.type === 'esc') p.resolve('deny');
    return;
  }
  switch (k.type) {
    case 'paste': if (holdsPicture(k.ch)) { void pastePictures(k.ch).then(render); render(); return; } // falls through: words, as if typed
    case 'char': S.input += k.ch; S.note = null; break;
    case 'backspace': S.input = S.input.slice(0, -1); break;
    case 'enter': submit(); return;
    case 'shift-tab': { const i = MODES.indexOf(S.mode); S.mode = MODES[(i + 1) % MODES.length] ?? 'default'; break; }
    case 'esc': if (S.busy && S.interrupt) S.interrupt(); else S.input = ''; break;
    case 'left': if (S.input || S.busy) return; S.agentView = true; break;
    default: return;
  }
  render();
}

// Escape-sequence parser over the utf8 input stream.
let buf = '';
let escTimer = null;
function feed(chunk) {
  buf += chunk;
  if (escTimer) { clearTimeout(escTimer); escTimer = null; }
  while (buf.length) {
    if (buf.startsWith('\x1b[200~')) {
      const end = buf.indexOf('\x1b[201~');
      if (end < 0) return; // wait for the rest of the paste
      onKey({ type: 'paste', ch: buf.slice(6, end).replace(/\r\n?/g, '\n') });
      buf = buf.slice(end + 6);
      continue;
    }
    const c = buf[0];
    if (c === '\x1b') {
      if (buf.length === 1) { escTimer = setTimeout(() => { escTimer = null; if (buf === '\x1b') { buf = ''; onKey({ type: 'esc' }); } }, 30); return; }
      const csi = /^\x1b\[[0-9;?]*[ -\/]*[@-~]/.exec(buf) || /^\x1bO[A-Z]/.exec(buf);
      if (csi) {
        const fin = csi[0][csi[0].length - 1];
        const map = { A: 'up', B: 'down', C: 'right', D: 'left', Z: 'shift-tab' };
        if (map[fin]) onKey({ type: map[fin] });
        buf = buf.slice(csi[0].length);
        continue;
      }
      if (buf[1] === '[' || buf[1] === 'O') { if (buf.length < 8) return; buf = buf.slice(2); continue; }
      onKey({ type: 'esc' });
      buf = buf.slice(1);
      continue;
    }
    buf = buf.slice(1);
    if (c === '\r' || c === '\n') onKey({ type: 'enter' });
    else if (c === '\x7f' || c === '\b') onKey({ type: 'backspace' });
    else if (c === '\x03') onKey({ type: 'ctrl-c' });
    else if (c === '\t') onKey({ type: 'tab' });
    else if (c >= ' ') onKey({ type: 'char', ch: c });
  }
}

export { feed };
