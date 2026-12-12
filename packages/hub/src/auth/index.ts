// The hub's auth door: the owner's password and cookie, and the bearer tokens of nodes, the supervisor and the
// owner's scripts. Which credential a request carries decides who it is; no header or body can change that.
export { Auth, loadSecrets, type Secrets } from './auth.ts';
