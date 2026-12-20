// Which versions of Claude Code Fleet can read (O-3). Its screens are not a contract and can change with any release, so
// Fleet records real ones per version (fixtures/<version>/, run through the classifier by classify.test.ts) and starts
// no session on a major version it has no record of: it would type into screens it may misread. Pure.

/**
 * The versions with every required screen recorded in fixtures/<version>/; the tests refuse one that lacks any. Adding
 * a version: README.md «Documentation».
 */
export const RECORDED_VERSIONS: readonly string[] = ['2.1.341'];

/** The version in what `claude --version` prints ("2.1.341 (Claude Code)"), or null when it names none. */
export function versionIn(output: string): string | null {
  return output.match(/(?<![\d.])\d+\.\d+\.\d+(?:-[\w.]+)?/)?.[0] ?? null;
}

export const majorOf = (version: string): number => Number.parseInt(version, 10);

/** The major versions Fleet knows: those with a recorded version. */
export const KNOWN_MAJORS: readonly number[] = [...new Set(RECORDED_VERSIONS.map(majorOf))];

/**
 * Why no session may start on this version, or null when it may: its major version is neither known nor accepted by the
 * owner (`accepted`, FLEET_CLAUDE_MAJORS). A version that could not be read (null) is not refused: a busy computer is
 * no proof of an unknown one, and a `claude` that is missing or broken already fails every start by itself.
 */
export function versionRefusal(version: string | null, accepted: readonly number[] = []): string | null {
  if (version === null) return null;
  const major = majorOf(version);
  if (KNOWN_MAJORS.includes(major) || accepted.includes(major)) return null;
  return `Claude Code ${version} is blocked: this Fleet knows only version ${KNOWN_MAJORS.join(' and ')} and could misread its screens. `
    + `Release a Fleet that knows ${major}, or set FLEET_CLAUDE_MAJORS=${major} on this computer and restart its node.`;
}

/** For the log: a version that may start but whose own screens are not recorded, or null. */
export function versionNote(version: string | null): string | null {
  if (version === null || RECORDED_VERSIONS.includes(version)) return null;
  return `Claude Code ${version}: its screens are not recorded (recorded: ${RECORDED_VERSIONS.join(', ')}); a changed one may be misread`;
}

/** FLEET_CLAUDE_MAJORS: comma-separated major versions the owner accepts besides the known ones; `bad` holds the rest. */
export function parseMajors(raw: string | undefined): { majors: number[]; bad: string[] } {
  const parts = (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return { majors: parts.filter((s) => /^\d{1,4}$/.test(s)).map(Number), bad: parts.filter((s) => !/^\d{1,4}$/.test(s)) };
}
