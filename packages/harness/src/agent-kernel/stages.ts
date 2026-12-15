// Agent kernel · a reply's way out as a list of stages. The model's final text passes through each in order: a stage
// reads the draft and the turn's context and answers the next draft (a check that replaces it, a line the server adds, a
// value put back). A new check is one stage in the caller's list; the order is the list's. Pure: a stage that must
// report something does it through the context it is handed.

export interface Stage<D, C> {
  /** The stage's name: a closed word, for whoever reads the list or times it. */
  readonly key: string;
  apply(draft: D, c: C): D;
}

export const stage = <D, C>(key: string, apply: (draft: D, c: C) => D): Stage<D, C> => ({ key, apply });

/** The draft after every stage, in order. */
export const runStages = <D, C>(stages: readonly Stage<D, C>[], draft: D, c: C): D => stages.reduce((d, s) => s.apply(d, c), draft);
