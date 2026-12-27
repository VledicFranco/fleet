// How each journey is walked: the shortest way there is today, touch by touch. Whoever makes one shorter changes it here, with its
// numbers in journeys.ts. The first look is the whole screen, also where what asks has come to the front by itself (README.md,
// «What is read»).
import fs from 'node:fs';
import path from 'node:path';
import type { DecisionCard } from '@fleet/protocol';
import type { Phone } from './phone.ts';
import { ORDER, type Needs, type Stage } from './stage.ts';

export interface Way {
  /** The Fleet it needs, where that is more than the ordinary day. */
  stage?: Needs;
  /** What has happened before the owner looks. */
  before?: (stage: Stage) => Promise<void>;
  walk: (phone: Phone, stage: Stage) => Promise<void>;
}

const tray = (p: Phone) => p.part('the tray', 'needs-you');
const looks = async (p: Phone) => { await p.opens(); await p.does('looks at Fleet', { reads: p.screen }); };
/** A page of the menu; the owner knows where it stands in there. */
const opened = (p: Phone, page: string) => ({ taps: [p.page.getByTestId('nav-menu'), p.page.getByTestId(page)], reads: p.part('its page', 'panel') });
const pageList = (p: Phone) => p.page.getByTestId('panel').locator('.panel-body');
const GARDEN = 'garden', FROST = 'frost.md';
/** A job for a worker on the laptop, where it stays at work. */
const atWork = async (s: Stage, cwd: string) => {
  const { id } = await s.job('laptop', cwd, ORDER, FROST);
  await s.fleet.waitFor((st) => st.sessions.some((x) => x.name === `task-${id}` && x.state === 'busy'), 60_000, 'the job at work');
};

export const WAYS: Readonly<Record<number, Way>> = {
  // The page counts all that waits together, a decision like a message: only who has read all of it knows that none is one.
  1: {
    walk: async (p) => {
      await looks(p);
      await p.does('opens the tray', { taps: [p.page.getByTestId('needs-you-toggle')], reads: tray(p) });
      await p.readsOn('swipes on in the tray', p.page.getByTestId('needs-you').locator('.tray-list'), tray(p));
    },
  },
  2: {
    walk: async (p, s) => {
      let id = '';
      await p.opens();
      await p.pocket(10, async () => {
        ({ id } = await s.hers<DecisionCard>('POST', '/api/cards', {
          what: 'The electricity contract ends on Friday. Sign for another year?', why: 'After that the price is a third higher.', until: s.day.at(8 * 60),
          options: [{ id: 'sign', label: 'Sign for a year', cost: '40 a month' }, { id: 'compare', label: 'Compare others first', cost: 'an hour of a worker' }],
          recommend: 'sign', undo: 'within two weeks, by one letter',
        }));
      });
      await p.does('looks at Fleet', { reads: p.screen, until: /Sign for another year/ });
      await p.does('answers it', { taps: [p.page.getByTestId('card-option-sign')] });
      await p.done('the card answered', async () => (await s.fleet.ok<DecisionCard>('GET', `/api/cards/${id}`)).state === 'answered');
    },
  },
  // The line to her stands under the canvas, in her conversation, and so does what she answers.
  3: {
    before: async (s) => { await s.knownFolder('laptop', GARDEN); },
    walk: async (p, s) => {
      await p.opens();
      await p.does('writes it to her', { taps: [p.page.getByTestId('lys-input')], says: ORDER });
      await p.does('sends it', {
        taps: [p.page.getByTestId('lys-send')], meanwhile: () => atWork(s, path.join(s.fleet.root('laptop'), GARDEN)),
        reads: p.part('her conversation', 'chat-pane'), until: /has started/,
      });
    },
  },
  // The count of what is at work goes to the card of it, which says what it is about.
  4: {
    before: async (s) => atWork(s, await s.knownFolder('laptop', GARDEN)),
    walk: async (p) => {
      await looks(p);
      await p.does('goes to what is at work', { taps: [p.page.getByTestId('count-working')], reads: p.part('its card', 'session-card-task-1'), until: /garden needs/ });
    },
  },
  // Nothing on the canvas says that it ended: only the log and the list do.
  5: {
    before: async (s) => {
      const { id } = await s.job('desk', await s.knownFolder('desk', 'papers'), 'Find the receipt for the washing machine', 'receipt.pdf');
      await s.until('the job to end unsolved', async () => (await s.task(id)).status === 'residual');
      await s.fleet.waitFor((st) => st.sessions.every((x) => x.name !== `task-${id}` || x.state === 'exited'), 60_000, 'its worker to stop');
    },
    walk: async (p) => {
      await looks(p);
      await p.does('opens the audit log', { ...opened(p, 'nav-audit'), until: /ended unsolved/ });
    },
  },
  6: {
    walk: async (p, s) => {
      const file = path.join(s.fleet.root('desk'), 'shop', 'prices.txt');
      await p.opens();
      await s.prompt(await s.fleet.session('shop'), 'create file prices.txt');
      await p.does('looks at Fleet', { reads: p.screen, until: /prices\.txt/ });
      await p.does('approves it', { taps: [p.page.getByTestId('quick-approve')] });
      await p.done('the file there', async () => fs.existsSync(file));
    },
  },
  // The canvas says on which account it is now, and not that it moved: its own page does. That is read once its conversation is there: until then
  // the page says «Loading the conversation…», words more, for as long as the hub takes.
  7: {
    before: async (s) => {
      await s.fleet.ok('POST', `/api/sessions/${(await s.fleet.session('shop')).id}/auto-rotate`, { autoRotate: true });
      s.spent(await s.fleet.account('first'));
      await s.prompt(await s.fleet.session('shop'), 'Add up what was sold this month');
      const { id } = await s.fleet.account('second');
      await s.fleet.waitFor((st) => st.sessions.some((x) => x.name === 'shop' && x.accountId === id && x.state === 'idle' && /continue/.test(x.lastMessage ?? '')), 60_000, 'the work to go on elsewhere');
    },
    walk: async (p) => {
      await looks(p);
      await p.does('opens the session that worked on it', { taps: [p.page.getByTestId('session-card-shop')], reads: p.part('its page', 'panel'), until: /^(?!.*Loading the conversation…).*moved from first/ });
    },
  },
  8: {
    before: (s) => s.fleet.stopNode('laptop'),
    walk: async (p) => {
      await looks(p);
      await p.does('goes to what is not known', { taps: [p.page.getByTestId('count-unknown')], reads: p.part('the computer', 'map-computer-laptop', 'session-card-photos'), until: /laptop .*offline/ });
    },
  },
  9: {
    stage: { updates: true },
    before: (s) => s.failedUpdate(),
    walk: async (p) => {
      await looks(p);
      const list = opened(p, 'nav-list');
      await p.does('opens the list of everything', list);
      await p.readsOn('swipes on in the list', pageList(p), list.reads, /did not go out/);
    },
  },
  10: {
    before: async (s) => {
      const shop = await s.fleet.session('shop');
      await s.hers('POST', `/api/sessions/${shop.id}/prompt`, { text: 'Put the new prices on the list' });
      await s.job('laptop', await s.knownFolder('laptop', GARDEN), ORDER, FROST);
      const { id } = await s.job('desk', await s.knownFolder('desk', 'papers'), 'Find the receipt for the washing machine', 'receipt.pdf');
      await s.until('the job to end', async () => (await s.task(id)).status === 'residual');
      await s.hers('POST', `/api/sessions/${shop.id}/prompt`, { text: 'Tell the supplier what is missing' });
    },
    walk: async (p) => {
      await looks(p);
      const log = opened(p, 'nav-audit');
      await p.does('opens the audit log, hers alone', { ...log, taps: [...log.taps, p.page.getByTestId('audit-filter-supervisor')] });
      await p.readsOn('swipes on in the log', pageList(p), log.reads);
    },
  },
};
