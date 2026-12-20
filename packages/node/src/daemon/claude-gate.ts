// Whether this computer's Claude Code may run sessions (O-3): its version, read at the start and again whenever the
// program behind `claude` changed (it updates itself while the node runs), and why no session may start on it, if its
// major version is one this Fleet does not know (@fleet/claude's version.ts). The node stays online either way: a
// blocked one refuses starts with the reason, tells the hub, and leaves the sessions already running alone.
import { claudeVersion, executableStamp, versionNote, versionRefusal } from '@fleet/claude';

/** How the program is looked at; a test hands in its own. */
export interface ClaudeProbe {
  version(bin: string): Promise<string | null>;
  /** Changes when the program does; null when there is none. */
  stamp(bin: string): string | null;
}

export class ClaudeGate {
  /** Null until a version was read. */
  version: string | null = null;
  /** Why no session may start, or null. */
  refusal: string | null = null;
  /** The program whose version is known, and the one last asked (it may not have answered); undefined: none asked yet. */
  private stamp: string | null = null;
  private asked: string | null | undefined;
  private reading: Promise<void> | null = null;

  /** `accepted`: FLEET_CLAUDE_MAJORS. `changed` is called for each new version, with a timeline event unless it is the first and may run. */
  constructor(
    private readonly bin: string, private readonly accepted: readonly number[],
    private readonly changed: (event: { kind: string; data: Record<string, unknown> } | null) => void,
    private readonly probe: ClaudeProbe = { version: claudeVersion, stamp: executableStamp },
  ) {}

  /** Its version was read and may run. */
  get mayRun(): boolean { return this.version !== null && this.refusal === null; }

  /** Reads the version again if the program changed or was never read; otherwise it only looks at the file. */
  check(): Promise<void> {
    this.reading ??= this.read().finally(() => { this.reading = null; });
    return this.reading;
  }

  /**
   * Before a start the hub asks for: throws the reason when it may not happen. At once unless the program changed since
   * it was last asked: a start that waits here is in no list a stop or an update looks at. One that did not answer is
   * left to the next `check`; a start does not wait for it again.
   */
  ready(): void | Promise<void> {
    const allowed = () => { if (this.refusal) throw new Error(this.refusal); };
    const now = this.probe.stamp(this.bin);
    if (!this.reading && (this.asked === undefined || now === null || now === this.asked)) return allowed();
    return this.check().then(allowed);
  }

  private async read(): Promise<void> {
    const stamp = this.probe.stamp(this.bin);
    this.asked = stamp;
    if (!stamp || stamp === this.stamp) return;
    const version = await this.probe.version(this.bin);
    // It did not answer (a busy computer, half an update): what was known stands, and the next look asks again.
    if (!version) return;
    this.stamp = stamp;
    const from = this.version;
    if (version === from) return;
    this.version = version;
    this.refusal = versionRefusal(version, this.accepted);
    const note = this.refusal ?? versionNote(version);
    if (note) console.error(`[fleet-node] ${note}`);
    if (this.refusal) this.changed({ kind: 'node.claude.blocked', data: { version, from, reason: this.refusal } });
    else this.changed(from ? { kind: 'node.claude.changed', data: { version, from } } : null);
  }
}
