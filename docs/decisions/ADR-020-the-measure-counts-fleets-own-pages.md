# ADR-020 · The measure counts the owner's time on Fleet's own pages, the cards that waited for them and the acts done without asking

- **Status:** Proposed
- **Date:** 2026-12-19
- **Decided by:** nobody yet. It closes the vision's open decision «How the measure is taken», which is the owner's; until
  they accept it, the code that follows it stays on its branch.

## Context
- Fleet's one number is the owner's screen time, and nothing measures it (`docs/vision.md`, «The measure»: today,
  «nothing»). Roadmap B-3 asks for three numbers a week on the map.
- Fleet sees its own pages, not the rest of the phone or other screens.
- Decision cards are computed in each browser and stored nowhere (`packages/web/src/decisions/decide.ts`).
- A worker's shell can take the owner's cookie (ADR-013), so a report of time is not proof.

## Decision
The exact definitions are in `docs/spec.md` «The measure»; the choices someone could question are:
1. **Time is seconds looked at, not minutes touched:** a page in view, used in the last 2 minutes; overlapping screens
   count once.
2. **The hub counts cards, not the page,** and only those that waited 30 s or that the owner answered sooner. What Lysica
   or a rotation settles first is not a question to the owner, so autonomy lowers the number.
3. **An act is something done in the owner's place,** from a closed list of recorded events. Reading, upkeep and steps
   of an act are left out.
4. **A week is Monday to Sunday in the hub's own time zone** (`TZ`), so no time zone is in the repository or the data.
5. **Counts only, for 53 weeks.** A week without data is shown as such, never as zero.

## Alternatives rejected
- **Clock minutes with a page open in them:** simpler, but six glances of ten seconds would read as six minutes, and
  glances are what Fleet wants in place of long visits.
- **Time from the open `/ws` connection:** a tab forgotten on a second screen would count for days.
- **Cards counted by the page:** one per device and per reload, and none while no page is open.
- **Every card at the moment it appears:** the number would not fall when Lysica answers more by herself.
- **Every audited act of hers:** searches, pictures and keystrokes would drown the acts that matter.
- **The browser's time zone:** the phone's would change with a trip, and cards and acts happen with no browser open.

## Consequences
- The page sends a small request every 30 s while it is looked at.
- Time falls as well when the owner is sent to a terminal or another site: the page says so, and a reader must check it.
- Many prompts to one worker are many acts, so the number of acts says how much was not asked, not how much was achieved.
- A new kind of card or act is counted only once it is added to `packages/hub/src/rules/measure.ts`.

**Wrong if:** one person looking at Fleet for a measured 10 minutes in a week, on one screen or two, reads under 8 or
over 14 minutes there; or a question answered by Lysica within seconds raises «cards asked».
