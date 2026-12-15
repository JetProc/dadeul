<!-- 한국어 한 줄 요약 (optional one-line Korean summary): -->

## What and why

<!-- What does this change, and why? Link the issue: "Closes #123". -->

## How to test

<!-- Commands or steps a reviewer can follow. -->

## Checklist

- [ ] PR title follows [Conventional Commits](https://www.conventionalcommits.org/) (`feat(server): ...`)
- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass locally
- [ ] Tests added or updated for the change
- [ ] Docs updated if behaviour or setup changed
- [ ] No secrets or real personal data in code, tests, fixtures or screenshots
- [ ] If this touches what an AI can see or say, or what the server stores: privacy-guard rules and tests updated, and the `privacy` label requested
- [ ] UI changes follow the mockup rules (system fonts, no emoji, blue = checked context, green = server protection) and include a screenshot
