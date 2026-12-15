// Harness library · tests: the deal reader the kernel's tests share (kernel.test.ts, kernel-routing.test.ts): a harness
// written as code that reads a deal's amount from the CRM and states it, citing what it read, and the goal that asks it.
import { Effect } from 'effect';
import { add, harness, region, residual, solved } from '../index.ts';
import { amountIs, ask, CRM } from './kit.ts';

export const DEALS = region('lookup', 'crm.deals');

/** Reads a deal's amount from the CRM and states it, citing what it read. */
export const reader = harness({
  id: 'deal-reader',
  summary: 'reads the amount of a deal from the CRM',
  regions: [DEALS],
  understands: ['deal', 'amount', 'monto', 'negocio'],
  uses: { crm: CRM },
  run: ({ goal }, caps) =>
    Effect.gen(function* () {
      const id = (goal.args as { deal: string }).deal;
      const { value, evidence } = yield* caps.crm.getDeal({ id });
      if (!value) return { claim: residual('failed') };
      return { claim: solved(), ops: [add({ claim: { subject: `deal:${id}`, predicate: 'amount', value: value.amount }, certainty: 'established', evidence: [evidence] })] };
    }),
});

export const forDeal = (id: string, over: Parameters<typeof ask>[1] = {}) => ask(`What is the amount of deal ${id}?`, { args: { deal: id }, region: DEALS, done: amountIs(id, 3_000_000), ...over });
