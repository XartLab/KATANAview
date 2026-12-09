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
- [ ] Every commit is signed off (DCO: `git commit -s`, see CONTRIBUTING.md)
- [ ] `pnpm test`, `pnpm typecheck` and `pnpm build` pass (and `pnpm test:e2e` if the chart changed)
- [ ] Tests were added or updated, and they fail with the change reverted
- [ ] Documentation in `docs/` is updated for interface, behaviour or rule changes
- [ ] UI changes: a screenshot taken after clicking through, with the commit SHA; panels also a `break-ui:` line, new motion a `review-animations:` line (or `不适用: <reason>`), checked by CI
- [ ] User-visible changes have a changelog fragment in `.changes/unreleased` (`pnpm changelog:new`)
- [ ] No sample or fake data was added to the product
- [ ] I reviewed the diff myself
