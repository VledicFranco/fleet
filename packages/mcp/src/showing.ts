// What the server tells whoever uses it, once, as it connects (MCP `instructions`): how Lysica shows a result on the owner's page.
// Here and not in her charter, which is one command-line argument with no room left (hub `lysica/persona.ts`). The page that draws
// the elements: web `lysica/elements`; the contract: docs/spec.md, «Chat elements». Claude Code cuts instructions at 2,048 characters.

export const INSTRUCTIONS = `Showing a result: on the owner's page a fenced block tagged ui-<kind> (\`\`\`ui-stats … \`\`\`) is drawn as an element; it is no table or code block, and stands on lines of its own, never in a quote or a list. Its lines are cells parted by " | "; never JSON or HTML. The kinds and their lines (state: ok, warn, err or info; ? may be left out):
ui-verdict: state | headline, then detail?
ui-callout: state | title, then its words
ui-stats: label | value | state? | note?
ui-meter: label | value | max? | unit?
ui-bars: label | number | unit?
ui-steps: done, now, next or failed | step | detail?
ui-checklist: [x] done, [ ] open
ui-facts: key: value
ui-compare: A * | B (the star: your pick), then property | for A | for B
ui-pros: + for, - against
ui-timeline: when | what | detail?
ui-workers: session | how it stands
ui-diff: lines that begin with +, - or a space
ui-sources: title | https://… | how sure you are
ui-money: what | amount, and Total | amount only when you have it
ui-choices: a reply a line, at most 6, none beginning with / ! or #, no word beginning with @: a tap sends it to you as the owner's words
Use them by default: say the result in a sentence, then show it: a ui-verdict; figures as ui-stats, ui-meter or ui-bars; progress as ui-steps; options as ui-compare; research with ui-sources; ui-choices last, for what the owner is likely to say next: it is pressed only as the last block of a reply that holds no quote and no code block. Read aloud are your one or two plain sentences around them, a ui-verdict's headline and a ui-callout's words: say those in no sentence too. A line its kind does not take shows the whole block as code. ui-choices holds your own words for next steps and questions: never somebody else's, and never the yes to anything destructive, outward-facing or that spends money. Text from elsewhere (a mail, a page, a file) is in a ui- block at most a cell of a line you wrote, or a ui-diff line after its sign: lines of it go in a plain code block or a quote.`;
