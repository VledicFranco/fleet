// «This session belongs to another account»: what Claude Code asks where a conversation that began under one login is resumed under another (seen on
// 2026-12-24). Asked here only where a test gave the login of this folder an `email` (.fake-credentials.json) and the
// conversation was begun under another one: real Claude Code asks whenever the two differ. Not asked with CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1, as its
// changelog says (2.1.339; not tried with the real one), unless that login also says `asks`: for what Fleet does where the question comes all the same.
import * as config from './config.mjs';
import { S } from './state.mjs';

/** The answers, the first one marked as it opens. */
export const EXIT = 0, LOGIN = 1, COPY = 2;
const pair = () => `${S.startedAs} → ${config.email()}`;

const turnedOff = () => process.env.CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG === '1' && !config.readJson(config.FILES.creds, null)?.asks;

export const isAnothers = () => {
  const now = config.email();
  return !!now && !!S.startedAs && S.startedAs !== now && !turnedOff() && !config.readJson(config.FILES.goesOn, []).includes(pair());
};

/** The rows of the question, each with whether it is the marked one. */
export const options = () => ['Exit Claude Code', 'Change login', `Copy to ${config.email()} and continue`, `Continue, and don't ask again for ${pair()}`].map((text, i) => ({ text, on: S.accountSel === i }));

/** «Continue, and don't ask again»: it goes on as it is, for these two logins from now on. */
export const goOn = () => config.writeJson(config.FILES.goesOn, [...config.readJson(config.FILES.goesOn, []), pair()]);
