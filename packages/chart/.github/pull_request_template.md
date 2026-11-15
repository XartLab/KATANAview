<!--
Thank you for contributing.

Please read the contributing guide first: CONTRIBUTING.md.
The most important rule: ONE pull request does ONE thing — one bug fix, one feature,
one refactor, or one documentation update. If the title needs the word "and", split it.
-->

## Background

<!-- Why is this change needed? Link the issue or the reference product behaviour. -->

## Summary

<!-- What did you change? Keep it to the one thing this PR does. -->

## Verification

<!--
For features and fixes. How did you check that it works end to end: what you did in the
browser, at which display scaling, and what you saw. Unit tests belong in the checklist, not here.
-->

## Checklist

- [ ] This PR does one thing
- [ ] `bun run test`, `bun run typecheck` and `pnpm e2e` pass (CI compares screenshots in the official Playwright image)
- [ ] Tests were added or updated, and they fail with the change reverted
- [ ] Documentation in `docs/` is updated for interface, behaviour or rule changes
- [ ] User-visible changes have a changelog fragment (`bun run changelog:new` at the KatanaConsole root, project `chart`)
- [ ] No sample or fake data was added to the product
- [ ] I reviewed the diff myself
