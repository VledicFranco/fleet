// What the hub logs of a standing rule (H-10, rules.ts): its audits, each the event `audit.<action>`, the events that are none, and
// why an act was asked about although a rule stands. The hub logs no other of a rule (its desk's tests hold it to this list), and the
// page has plain words for each (web kit/events.ts). Imports nothing: the browser bundle takes it.

/** What the hub audits of a rule: granted, declined, an act done under it, taken back. */
export const RULE_AUDITS = ['rule.grant', 'rule.decline', 'rule.act', 'rule.take-back'] as const;
/**
 * What else it logs: a rule stands and the owner is asked all the same (`why`), an act under one that did not go through, and, on Lysica's own session, what
 * came of an act she asked for that a rule covered (`rule.used`: the `worker`, its `name`, `failed` and `unsure`), which her conversation says.
 */
export const RULE_EVENTS = ['rule.refused', 'rule.failed', 'rule.used'] as const;
/** Every kind of event the hub logs of a rule, as its log has it. */
export const RULE_LOG: readonly string[] = [...RULE_AUDITS.map((a) => `audit.${a}`), ...RULE_EVENTS];

/**
 * Why a rule that stands does not cover this act now. `not-allowed`: the supervisor may not do such an act at all, with or without a rule (the
 * owner's switch «drives every worker» is off, and that worker was not granted her). `no-limit`: it holds no limit. `changed`: its domain was renamed or removed, or Fleet
 * says the rule in other words now. `used-up`: as many as it allows in 24 hours, or as all rules together may do (`RULES_PER_DAY`). `not-idle`: not idle for as long as it says, or not known: its computer does not say, or has since told what the hub cannot read.
 * `in-use`: something is on its way there or may wait in its prompt box, it is being moved to another account, or the owner writes. `task`: a task has it. `asked`: a card about it or a prompt for it waits, what becomes of work a restart cut there is not settled, or the owner said no on a card about it, however long ago.
 * `running`: what it started works still, or Fleet cannot tell.
 */
export const RULE_WHYS = ['no-limit', 'changed', 'used-up', 'not-idle', 'in-use', 'task', 'asked', 'running', 'not-allowed'] as const;
export type RuleWhy = (typeof RULE_WHYS)[number];
