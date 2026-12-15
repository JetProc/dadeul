# @dadeul/privacy-guard

The privacy policy engine of the dadeul room server. It is pure TypeScript with no I/O, so every
rule the server enforces can be read and tested in isolation. See
[docs/product-spec.md](../../docs/product-spec.md) §6.

Implemented so far:

- Disclosure level and visibility scope types (rules 1–2), and per-owner, per-room settings:
  `RoomPrivacySettings`, `parseRoomPrivacySettings(input)` (unknown values fall back to the
  defaults, so a bad value can only narrow sharing), `changeScope(...)` (turning on `full_room`
  needs consent, is refused while the room owner forbids it, and tells the server to notify every
  member), `resolveScope(settings, policy)` (the room owner's ban always wins over consent) and
  `filterForScope(messages, scope, owner)` for `room.read`.
- `coarsenCard(card, levels)`: splits a delegation card into a public part (what the proxy may
  say) and a private part (server-side computation only).
- `isCardExpired(card, now)`.
- Output filter (rule 3): `checkOutput(text, context)` checks every message a proxy or agent
  wants to post and returns `{ action, text, findings }`:
  - `allow`: nothing found; `text` is the input.
  - `redact`: phone numbers, street addresses and bank account numbers are replaced in place
    with `[전화번호 가림]`, `[주소 가림]`, `[계좌번호 가림]`; the message still goes out.
  - `needs_approval`: the message reveals something from the private part of the speaker's card
    (exact budget, busy titles, avoided foods, departure station, standing rules) or repeats text
    from another room. Nothing is posted until the owner approves; `text` is what gets posted
    then (still redacted). It wins over `redact`. There is no separate "block": a held message
    the owner does not approve is never posted.

  Every finding has `kind`, `reason` (English, for logs and the audit view), `label` (Korean
  text for the green "server protected" chip, e.g. `전화번호 가림`, `금액 비공개`) and exact
  `start`/`end` offsets. The detectors are exported on their own too: `findPhoneNumbers`,
  `findAddresses`, `findAccountNumbers`, `findMoneyAmounts`, `findCardDisclosures`,
  `findSharedText`.

### Known limitations of the output filter

- Availability is not detected when time disclosure is `none`: free/busy times look like any
  other time in a scheduling chat.
- Paraphrases are not detected. Card values are matched as written (ignoring spacing, case and
  punctuation), budgets only as the exact amount, and other-room content only as a copied run of
  15+ characters.
- Liked foods are not treated as disclosures, since suggesting a cuisine is normal planning;
  only avoided foods are.
- Standing rules shorter than 6 characters, and card terms shorter than 2, are not matched.
- Numbers written in words (`공일공`), addresses without a building or lot number, and 4-digit
  business numbers (`1588-xxxx`) are not detected.
- The server must pass the right context: the speaker's private card part, texts from other
  rooms the agent can see, and text already public in the room (`allow`, e.g. venue candidates)
  so that a station that is also a candidate venue is not held.

Not yet: external action approval (rule 4), conversation order (rule 5). See the M1 issues.

License: AGPL-3.0 (repository root).
