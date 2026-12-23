// The signed webhook's door (ADR-020 §7): a source of outside events for any sender that can sign a request. Its route is
// api/webhooks.ts.
export { WebhookSource } from './source.ts';
