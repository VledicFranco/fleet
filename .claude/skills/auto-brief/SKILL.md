---
name: auto-brief
description: >
  A 15-second summary of where the current Fleet session stands: what was done, what comes next, and whether anything
  needs the owner's decision. About 50 words. Trigger: "/auto-brief".
---

# auto-brief · where are we?

About 50 words, in this order:
1. **One sentence:** where we are and whether it is going well.
2. **2–4 measured facts** from this session (commits, gates, local CI's verdict, tests). Nothing you have not checked.
3. **What I do next** without being asked.
4. **DECIDE**, only if truly blocked: one recommendation, one alternative with its cost, and what you will do if the
   owner does not answer. If not blocked: "No pending decisions: proceeding".
