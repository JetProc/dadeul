# @dadeul/privacy-guard

The privacy policy engine of the dadeul room server. It is pure TypeScript with no I/O, so every
rule the server enforces can be read and tested in isolation. See
[docs/product-spec.md](../../docs/product-spec.md) §6.

Implemented so far:

- Disclosure level and visibility scope types (rules 1–2).
- `coarsenCard(card, levels)`: splits a delegation card into a public part (what the proxy may
  say) and a private part (server-side computation only).
- `isCardExpired(card, now)`.

Not yet: output filter (rule 3), external action approval (rule 4), conversation order (rule 5).
See the M1 issues.

License: AGPL-3.0 (repository root).
