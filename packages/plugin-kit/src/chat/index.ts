// @fleet/plugin-kit/chat: what every chat plugin is made of (ADR-017 §4), so that a new one only reads its provider: the
// model and the rule of who waits (model.ts), the card and the digest drawn from it (card.ts), and what can be done with
// it (acts.ts).
export { Chat, Conversation, DAY_MS, EMPTY, KEEP_DAYS, Message, recent, unread, waitingId, waitingIn, writer, type Gist, type Waiting } from './model.ts';
export { chatCard, digestOf } from './card.ts';
export { chatActions, chatTools, decided, summarise } from './acts.ts';
