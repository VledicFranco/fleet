// The UI kit every view shares: pure formatting, events in plain words and which of them a session's timeline says, the attention rule, routing and store hooks,
// the six states everything is in, what of the plugins waits or is wrong, the host a link goes to, a model's bold, code and links as parts and never markup, what to show when something cannot be drawn,
// the one rule for what asks (a tap answers only what stood still), the question a panel asks and what a yes to it allows, icons, small widgets, the particle field, the vault's rules, the browsers that keep logins and their switch, what the hub answers and asks again for, how much of an account is used and which one can take a session on, a session's domain in words and a session's own worktree (its Remove). Views import it from here, never a file behind it.
export * from './format.ts';
export * from './events.ts';
export { timelineOf } from './timeline.ts';
export * from './attention.ts';
export * from './host.tsx';
export { Inl, inline, type Inline } from './inline.tsx';
// Not freshPage: it is for the tests of route.ts alone.
export { useFleet, parseRoute, sessionPath, taskPath, workstreamPath, connectPath, connectionPath, cardPath, useRoute, useBackCloses, navigate, closePanel, cameAnew, loadedThere, useTick, useLost, useMedia, type Route } from './route.ts';
export * from './tone.tsx';
export * from './plugins.ts';
export { Safe } from './safe.tsx';
export { SECOND_TAP_MS, SETTLE_MS, STILL_MS, useArriving, useMoved, useSteady, useStill, YES_MS } from './moved.ts';
export { AskedFor } from './asked.tsx';
export { useQuestion, type Question } from './question.ts';
export * from './icons.tsx';
export * from './widgets.tsx';
export { WhyBack } from './back.tsx';
export { awaitLine, composes, followWriting, giveBack, herLine, herLineOpen, herLineUnder, inSight, isWord, keepsKeys, leftIn, lineIsThere, onlyBrought, takesLetters, typing, writeOn, writes } from './keys.ts';
export * from './particles.tsx';
export { lens } from './lens.ts';
export { taskReasonText, taskStatusText } from './tasks.ts';
export * from './vault.ts';
export { accountsIn, addToOpen, closedText, closeToHer, holderOf, inBrowser, listed, openToHer, type BrowserAccount, type BrowserAt } from './browsers.ts';
export { accountRefused, payAt, PLAN_ENDED, planRefused, planTrouble } from './plan.ts';
export { canTake, hasUsage, moveFirst, outOfUsage, saidLast, stuckOnUsage, usageAgain, usageBack, usageLevel, usageLine, usageNow, usageOld, usageRead, usageSaid, type Stuck } from './usage.ts';
export { domainShown, DomainTag, sessionAbout, type DomainShown } from './domains.tsx';
export { COPY_GOES, forgetSession, removeTitle, worktreeProblem } from './worktree.ts';
export { useAnswer } from './useAnswer.ts';
export { useActiveTasks, useTask, useTasksToSee } from './useTasks.ts';
export { ComputerTakes, SessionTakes, TAKES_ABOUT, useFull, useNotRead, useRead } from './takes.tsx';
