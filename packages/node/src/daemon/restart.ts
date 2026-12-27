// A session started again, on its own account (a revive, ADR-008) or on another account of this computer (a handoff,
// RFC §4.6). Both take what the hub sends now over what the session was first started with: `relaunch` rebuilds the
// supervisor's `fleet` MCP config, with the API token, and its allowedTools from it (launch.ts `launchExtras`), and
// keeps the session's browser and vault. The daemon (daemon.ts) wires it through `RestartHost`.
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AccountInfo, RpcParams, SessionInfo } from '@fleet/protocol';
import { copyTranscript } from '@fleet/claude';
import { HANDING_OFF, type LaunchExtras, type ManagedSession } from '../session/index.ts';
import { othersIn, transcriptOf } from './conversation.ts';
import { mcpCommand } from './extras.ts';
import { launchExtras, ownProfile, profileHolder, reviveRefusal } from './launch.ts';

/** How long a handoff waits, at most, for the screen of a session that just started to show whether it got past its folder's trust question. */
const SEEN_MS = 5000;

/** What a restart needs from the daemon. */
export interface RestartHost {
  /** The account, or throws `no account <id>`. */
  account(id: string): AccountInfo;
  /** Asks whom the account is logged in as now; never throws, and is over within seconds (account-book.ts). */
  asked(accountId: string): Promise<void>;
  /** Sessions as profile holders: running, or between the stop and the restart of a handoff. */
  liveSessions(): Iterable<{ info: SessionInfo; running: boolean }>;
  sessions(): Iterable<ManagedSession>;
  /** Why this computer may not start one more session with this role now, or null (launch.ts `roomRefusal`). */
  noRoom(role: SessionInfo['role']): string | null;
  shuttingDown(): boolean;
  /** Why the browser of that session cannot be worked in now (ADR-040), or null: asked for a session that joined one. */
  joinRefused(join: string | undefined): string | null;
  /** What each session was started with, kept for its next start; a relaunch replaces a session's entry. */
  readonly extras: Map<string, LaunchExtras>;
  /** Starts the session's claude, going on in its last conversation that is there (conversation.ts); throws if it cannot start. `trusted`: ManagedSession.start. */
  start(s: ManagedSession, trusted?: boolean): void;
  emit(s: ManagedSession, kind: string, data: Record<string, unknown>): void;
  persist(): void;
  /** The session runs on its new account now: what the daemon keeps of it is renewed (its record on trial). */
  handedOff(s: ManagedSession): void;
}

export class Restarts {
  constructor(private readonly host: RestartHost) {}

  /**
   * Starts an exited worker or supervisor session again on its own account, resuming its conversation when its
   * transcript is there. The hub keeps Lysica awake this way (ADR-008). A running session comes back as it is.
   * Whether it may start is judged before the wait for its account's login and again after it; from then on nothing waits.
   */
  async revive(s: ManagedSession, p: RpcParams<'session.revive'>): Promise<SessionInfo> {
    if (s.pty) return s.info;
    this.mayRevive(s);
    const stopped = this.stoppedSince(s, 'as it was being started again');
    await this.host.asked(s.info.accountId);
    if (s.pty) return s.info; // somebody else started it meanwhile
    stopped();
    this.mayRevive(s);
    this.relaunch(s, p);
    s.clearLimit();
    try { this.host.start(s); } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      s.failed('revive', error);
      throw new Error(`could not revive ${s.info.name}: ${error}`);
    }
    this.host.emit(s, 'session.revived', {});
    this.host.persist();
    return s.info;
  }

  /** Throws why it may not be started again on its own account now. */
  private mayRevive(s: ManagedSession): void {
    if (s.handingOff && s.info.state !== 'exited') throw new Error(HANDING_OFF); // between its two claudes: the next one is about to be started
    const acc = this.host.account(s.info.accountId);
    const profileHeldBy = profileHolder(ownProfile(s.info.browser), this.host.liveSessions())?.name;
    const refused = reviveRefusal({
      info: s.info, accountName: acc.name, accountStatus: acc.status, shuttingDown: this.host.shuttingDown(), noRoom: this.host.noRoom(s.info.role), profileHeldBy,
    });
    const noJoin = refused ?? this.host.joinRefused(s.info.browser?.join);
    if (noJoin) throw new Error(noJoin);
  }

  /**
   * Gives what throws where, since this was called, somebody stopped or removed it, or it ended by itself: it is not brought back then, nor is what somebody started
   * there after that taken away (a revive, by the hub for Lysica).
   */
  private stoppedSince(s: ManagedSession, when: string): () => void {
    const over = s.overSince();
    return () => { if (over()) throw new Error(`the session was stopped ${when}`); };
  }

  /** What the hub sends now wins over what the session was first started with (charter, token, URL, model); its browser and vault stay. */
  private relaunch(s: ManagedSession, p: RpcParams<'session.revive'>): void {
    if (p.mcp || p.appendSystemPrompt) {
      const kept = this.host.extras.get(s.id);
      const extras = launchExtras({ ...p, browser: kept?.browser, vault: kept?.vault }, mcpCommand()) ?? {};
      s.relaunchWith(extras);
      this.host.extras.set(s.id, extras);
    }
    if (p.model !== undefined) s.set({ model: p.model });
  }

  /** Same-node account handoff (RFC §4.6): stop, copy transcript, resume under the target account. */
  async handoff(s: ManagedSession, p: RpcParams<'session.handoff'>): Promise<SessionInfo> {
    // A second hub (a release) may ask again while the first handoff runs: one at a time.
    if (s.handingOff) throw new Error(HANDING_OFF);
    this.target(s, p.toAccountId);
    // One that had ended before may be handed off: that resumes it on the new account.
    const stopped = this.stoppedSince(s, 'during the handoff');
    s.handingOff = true;
    // Whom the new account is logged in as is asked beside all this, and waited for only once no claude runs: a prompt that the old one takes in such a wait would be lost.
    const asked = this.host.asked(p.toAccountId);
    try { await this.seen(s); stopped(); return await this.handoffNow(s, p.toAccountId, p, stopped, asked); } finally { s.handingOff = false; }
  }

  /**
   * Its start hook calls a session idle before its screen was read: until its prompt box or a question of its start stands there, or it takes a
   * prompt, nobody knows whether it is past its folder's trust question. Whether it may be handed over is looked at again after this wait.
   */
  private async seen(s: ManagedSession): Promise<void> {
    if (!s.pty) return;
    await s.waitFor(() => s.trust.past || Boolean(s.lastClass?.gate) || !s.pty || this.host.shuttingDown(), SEEN_MS);
  }

  /** The account it goes to, or throws why it may not be handed over there now. */
  private target(s: ManagedSession, toAccountId: string): AccountInfo {
    const to = this.host.account(toAccountId);
    if (s.info.accountId === to.id) throw new Error('session already runs on that account');
    if (to.status === 'needs-login') throw new Error(`account ${to.name} needs login`);
    if (s.info.role !== 'worker' && s.info.role !== 'supervisor') throw new Error('only worker/supervisor sessions can be handed off');
    if (this.host.shuttingDown()) throw new Error('node is shutting down');
    const holder = profileHolder(ownProfile(s.info.browser), this.host.liveSessions(), s.id);
    const noJoin = this.host.joinRefused(s.info.browser?.join);
    if (noJoin) throw new Error(noJoin);
    if (holder) throw new Error(`browser profile ${s.info.browser?.profile} is in use by session ${holder.name}`);
    return to;
  }

  private async handoffNow(s: ManagedSession, toAccountId: string, p: RpcParams<'session.handoff'>, stopped: () => void, asked: Promise<void>): Promise<SessionInfo> {
    const from = this.host.account(s.info.accountId), to = this.target(s, toAccountId);
    const wasRunning = s.pty !== null;
    // The new account asks again whether to trust the folder: this start may say yes there only for a session seen past that question on this one (A-23).
    const trusted = s.trust.past && s.lastClass?.gate !== 'trust';
    // One that did not end stays where it is: two of one session would write into the same work (N-14). One that had ended is not waited for,
    // though what it had started may still be being ended. Whichever it was, a stop can come in the wait for the login below: mayStart finds it.
    if (wasRunning) await s.stop({ replacing: true }).catch((e: Error) => { throw new Error(`handoff failed: ${e.message}`); });
    await asked;
    // Nothing waits between this and the start, so of several asked for at once each counts the ones before it.
    // A running one is replaced, and Lysica is let through: the owner reaches the fleet through her.
    const mayStart = () => {
      stopped();
      if (s.pty) throw new Error('the session was started again during the handoff'); // one that had ended, by a revive in the wait
      const full = !wasRunning && s.info.role === 'worker' ? this.host.noRoom(s.info.role) : null;
      if (full) throw new Error(full);
      if (this.host.shuttingDown()) throw new Error('node is shutting down');
    };
    mayStart();
    const at = s.conversations;
    at.goTo(at.next((id) => fs.existsSync(transcriptOf(s.info, from.configDir, id))).id);
    // Where another session has that conversation there, this one takes a copy under an id of its own: both would write into one file.
    const id = othersIn(at.last, to.id, s, this.host.sessions()).length ? crypto.randomUUID() : at.last;
    let copied: string | null;
    try {
      this.host.account(to.id); // (it may have been removed as the check was waited for)
      copied = copyTranscript(transcriptOf(s.info, from.configDir, at.last), to.configDir, s.info.cwd, id);
    } catch (e) {
      // Nothing changed yet: put the session back on its own account rather than leave it stopped.
      const error = e instanceof Error ? e.message : String(e);
      await this.host.asked(from.id);
      mayStart();
      try { this.host.start(s); } catch (e2) { s.failed('restart after a failed handoff', e2 instanceof Error ? e2.message : String(e2)); }
      throw new Error(`handoff failed: could not copy the conversation to ${to.name}: ${error}`);
    }
    if (id !== at.last) at.copied(id);
    s.clearLimit();
    this.relaunch(s, p);
    s.set({ accountId: to.id, previousAccounts: [...(s.info.previousAccounts ?? []), from.id], transcriptPath: copied, lastMessage: s.info.lastMessage });
    try {
      this.host.start(s, trusted);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      s.failed('handoff', error);
      throw new Error(`handoff failed: ${error}`);
    }
    this.host.emit(s, 'session.handoff', { from: from.id, to: to.id, transcriptCopied: copied !== null });
    this.host.handedOff(s);
    return s.info;
  }
}
