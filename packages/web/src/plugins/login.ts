// The way back from a provider's login page (ADR-017 §5). It sends the owner to /oauth with a code in the address. The page
// takes the code out of the address at once, before anything is drawn, so it stays in no history and no screenshot, and
// hands it to the hub when it has the owner's cookie. What the provider says went wrong is not shown: anyone could write
// that into a link.
import { ApiError, errorText, pluginsApi, ui } from '../data/index.ts';
import { connectionPath, navigate } from '../kit/index.ts';

type Return = { state: string; code: string } | 'failed';
let came: Return | null = take();

function take(): Return | null {
  if (typeof location === 'undefined' || location.pathname !== '/oauth') return null;
  const q = new URLSearchParams(location.search);
  const state = q.get('state'), code = q.get('code');
  history.replaceState(null, '', '/#/plugins');
  return state && code ? { state, code } : 'failed';
}

/** A hub that just started takes over within this. The provider's code is good for longer, and nobody can ask for it twice. */
const PATIENCE_MS = 60_000, AGAIN_MS = 1500;
async function finished(r: Exclude<Return, 'failed'>): Promise<{ id: string }> {
  for (let said = false, until = Date.now() + PATIENCE_MS; ;) {
    try { return await pluginsApi.finish(r.state, r.code); } catch (e) {
      // 503: it does not run the connections yet, and has not looked at the login. Anything else is its answer.
      if (!(e instanceof ApiError && e.status === 503) || Date.now() > until) throw e;
      if (!said) ui.toast('ok', 'The hub is starting', 'Your login waits for it here: keep this page open.');
      said = true;
      await new Promise((go) => setTimeout(go, AGAIN_MS));
    }
  }
}

/** Once the page is in: finishes a login it came back from, if it did. */
export async function finishLogin(): Promise<void> {
  const r = came;
  came = null;
  if (!r) return;
  if (r === 'failed') { ui.toast('warn', 'That login was not finished', 'Nothing changed. Try again from the account\'s settings.'); return; }
  try {
    const { id } = await finished(r);
    ui.toast('ok', 'Logged in', 'It reads for the first time now.');
    navigate(connectionPath(id));
  } catch (e) { ui.toast('err', 'That login did not work', errorText(e)); }
}
