// Harness library · `capability/`: this sub-component's door (what a capability is, a grant and how it only shrinks,
// the broker and its handles, effect intents and their compensation, the meter and its limits, and a model as a
// capability). A file of another sub-component imports from here and from no other file of this folder (G-FCA [doors]); the
// files of this folder import one another directly. Every line is a re-export. What it is and what verifies it: README.md.
export { type AnyCapability, type Api, type Backends, type Call, capability, type CapabilityDef, type Defs, type EffectClass, EFFECTS, isConsequential } from './define.ts';
export { allows, type Grant, grant, grantOf, intersect, NO_GRANT, within } from './grant.ts';
export { addUsage, type Limits, type Meter, meter, NO_USAGE, priceOf, type Prices, type Usage } from './meter.ts';
export {
  BackendFailed,
  type BrokerDeps,
  type CallEvent,
  type CallFailed,
  type CallOptions,
  CapabilityDenied,
  type Denial,
  DENIALS,
  type Exposure,
  type Handle,
  type Handles,
  handlesFor,
  integrityOf,
  invoke,
  isOutOfBounds,
  type Observed,
  observe,
  program,
} from './broker.ts';
export { compensate, type Decision, DECISIONS, type EffectDeps, type EffectEvent, type EffectsReading, type Intent, type IntentDraft, intentId, perform, propose, readEffects } from './effects.ts';
export { LIST_PRICES, MODEL, type ModelApi, modelCapability, type ModelMessage, type ModelReply, type ModelRequest } from './model.ts';
