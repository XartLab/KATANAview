<!--
Thank you for contributing.

Please read the contributing guide first: CONTRIBUTING.md.
The most important rule: ONE pull request does ONE thing — one bug fix, one feature,
one refactor, or one documentation update. If the title needs the word "and", split it.
-->

## Background

<!--
Why is this change needed? Link the issue or the reference product behaviour.
- Closing issue (required unless pure maintenance/infra): Closes #<issue-number>
- Release-gate journey / scope (if applicable): J01 / J02 / J04 / J09 / J10 / infra
-->

## Summary

<!-- What did you change? Keep it to the one thing this PR does. -->

## Verification

<!--
For features and fixes. How did you check that it works end to end: what you did in the
browser, at which display scaling, and what you saw. Unit tests belong in the checklist, not here.
-->

## Evidence Bundle

<!--
Explicit-scope verification summary (see docs/architecture/verification-and-metrics.md):
- Verified scope: (which gates/specs/journeys actually ran and passed)
- Untested regions / non-goals: (what this PR did NOT test or intentionally left out)
- Invariants preserved: (L0 state machines, L1 boundaries, data/no-fake-data rules)
- Remaining risks: (known assumptions, telemetry still unmeasured, rollback notes)
-->

## Checklist

- [ ] This PR does one thing
- [ ] Linked to an issue via `Closes #NNN` (or explicitly justified as maintenance/infra in Background)
- [ ] Every commit is signed off (DCO: `git commit -s`, see CONTRIBUTING.md)
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm lint:specs`, `pnpm lint:arch-fitness`, and `pnpm lint:ratchet` pass (and `pnpm test:e2e` if the chart changed)
- [ ] Tests were added or updated, and they fail with the change reverted
- [ ] Documentation in `docs/` is updated for interface, behaviour or rule changes
- [ ] User-visible changes have a changelog fragment in `.changes/unreleased` (`pnpm changelog:new`)
- [ ] No sample or fake data was added to the product
- [ ] I reviewed the diff myself
