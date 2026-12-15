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
- `findPhoneNumbers(text)`: finds Korean (mobile, landline, +82) and international phone numbers
  for the output filter, without flagging dates, times, prices or counts.

Not yet: the rest of the output filter (rule 3), external action approval (rule 4), conversation order (rule 5).
See the M1 issues.

License: AGPL-3.0 (repository root).
