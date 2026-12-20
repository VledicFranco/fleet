---
paths:
  - "docs/**"
  - "README.md"
  - "CLAUDE.md"
  - "packages/*/README.md"
---
# The docs
- [`docs/vision.md`](../../docs/vision.md) is what Fleet is for; `CLAUDE.md` opens with its one number (the
  owner's screen time) and its tests, in the same words (`G-AGENT-TOOLING` checks the section, the link and each row). It is the owner's to change, like
  `CLAUDE.md`: when a piece is built, propose its move from «Missing» to «Today» as its own commit.
- One home per rule ([`agent-tooling.md`](../../docs/standards/agent-tooling.md) §1); `CLAUDE.md` stays at or under 125 lines.
- The roadmap is the GitHub issues labelled `roadmap`, not a file here; its shape, and how a requirement is written, is
  [`roadmap.md`](../../docs/standards/roadmap.md) (ADR-009, ADR-018). Task IDs are stable. The scope rules and the decisions D-n change only
  with the owner.
- A decision someone could question in six months gets an ADR ([`docs/decisions/README.md`](../../docs/decisions/README.md)),
  numbered in order; a `Proposed` one binds nothing.
- Every package README states the eight parts (`G-PACKAGE-SHAPE`); a moved file updates every doc that cites it
  (`G-DOCS-SYNC` fails a cited path that does not exist).
- Write to a human the CLAUDE.md way: verdict first, "Wrong if:", cite, no filler.
