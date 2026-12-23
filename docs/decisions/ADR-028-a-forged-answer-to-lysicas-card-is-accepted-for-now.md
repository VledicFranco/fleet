# ADR-028 · A forged answer to a card of Lysica's is accepted until the free cookie can answer none

- **Status:** Accepted (2026-12-22, by the owner, «yes to the risk, V-10, O-2's description and A-23», to a question that asked
  whether they accept, until answering a card is protected too, that someone already inside their private network could
  answer one of Lysica's cards as them, and whether O-2's description gains «answering a card»)
- **Date:** 2026-12-22
- **Decided by:** the owner. An agent wrote this record from that yes, which does not say that the owner read this text.

## Context
- Whoever reaches the hub's port gets the owner's cookie (ADR-013), a session steered by a page among them, and the
  cookie answers a decision card.
- That power is not new: a prompt sent with the cookie is recorded as the owner's, and Lysica takes the owner's yes in the
  conversation for destroying, publishing and spending too (T-3 of [the threat model](../standards/threat-model.md)).
  Before V-8 the cookie could also make a card for her session and answer it.
- V-8 adds two things: she writes the question herself, so only the tap is needed; and a real question of hers can be
  answered by someone else before the owner sees it. ADR-026 covers eleven other cases and no new one.

## Decision
1. **T-5 (b), a forged answer to a card of Lysica's own:** Fleet runs with what V-8 adds until TM-2 holds, answering a card
   included. O-2's AC-5 names answering a card from now on; O-2 done without it does not end this acceptance.

## Alternatives rejected
- **A card of hers takes the owner token, not the cookie:** a secret typed again on every device, which ADR-013 removed at
  the owner's word, while a forged prompt still gets the same act.
- **No cards of her own until O-2:** her questions go back into the conversation, which takes the owner more screen time.

## Consequences
- Until then, an answer on a card of hers is as strong as a prompt of the owner's, and no stronger. No outside login and no
  act that moves money rests on it: a card on money stays refused until H-11 (TM-1).
- It covers this case and no other. When TM-2 holds, the threat model cites the code and the test in its place.

**Wrong if:** O-2 has closed and a cookie from `POST /api/login` alone still answers a card, or the threat model cites this
record for another case than T-5 (b).
