# Contributing to KatanaConsole

Thank you for considering a contribution. This page explains how to contribute so your work
lands quickly. The most important rule is also the shortest one: **one pull request does one thing.**

The detailed guides are written in Chinese, for the team: start at [docs/index.md](docs/index.md).

## Code of conduct

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md), which adopts the Contributor Covenant 2.1.
To report a conduct problem, use the private channel described in [SECURITY.md](SECURITY.md), not a public issue or pull request.

## How can I contribute?

- **Report a bug** with the bug template. Search existing issues first, and include steps a
  maintainer can follow, a screenshot or recording for visual problems, and your environment.
- **Request a feature** with the feature template. KatanaConsole takes its features from ATAS and its interaction and layout from TradingView and OpenMarket; point at how a reference product does it.
- **Report a vulnerability privately** through the repository's
  [security advisories](https://github.com/XartLab/KatanaConsole/security/advisories/new), not in a public issue.
  See [SECURITY.md](SECURITY.md).

## Pull request guidelines

The team works the same way: every piece of work starts as an issue and lands as a pull request
that closes it, so the context stays on GitHub.


- **One pull request does one thing**: one fix, one feature, one refactor, or one docs change.
- **Research before you build.** Look at how the reference products solve the problem and say
  so in the pull request. We take behaviour and architecture from
  commercial products, never their code. Open-source projects under a license compatible with AGPL-3.0 (MIT, ISC, BSD,
  Apache-2.0, MPL-2.0, GPL-3.0, AGPL-3.0) may be used as libraries or ported, with the source and license named in the
  file header and in `THIRD_PARTY_NOTICES.md`.
- **Tests come with behaviour.** A fix or feature needs a test that fails without it.
- **Docs move with code.** If you change the public interface, behaviour, or a rule, update
  the matching page under `docs/` in the same pull request.
- **Changelog.** User-visible changes get a fragment in `.changes/unreleased` (run `pnpm changelog:new`); `CHANGELOG.md`
  is generated from the fragments at release time, so do not edit it by hand.

## The gate

Run these from the repository root before you open a pull request. CI runs the same.

```bash
pnpm install --frozen-lockfile
pnpm test          # structure checks (naming, layering), docs links, unit tests
pnpm typecheck
pnpm build
pnpm test:e2e      # browser tests: the chart, and panel screenshots, if either changed
```

CI scans for secrets with a pinned [gitleaks](https://github.com/gitleaks/gitleaks) (rules and the allowlist for fake
test keys are in `.gitleaks.toml`), in two passes. The merge gate scans only the commits a pull request (or a push to
`main`) brings in, so a leak on someone else's unmerged branch never blocks your PR. A separate daily workflow scans every
branch and tag and opens a `security` issue (without the secret values) if it finds anything. Run the full-history scan
locally with `bash scripts/ci/gitleaks.sh`; it downloads the pinned release and checks its sha256 first. To scan only a
range, set `GITLEAKS_LOG_OPTS`, for example `GITLEAKS_LOG_OPTS=origin/main..HEAD bash scripts/ci/gitleaks.sh`.

Browser tests do not compare screenshots. Anything drawn on a canvas is checked by reading its pixels, so a new
drawing needs an assertion on the colours and positions it produces (see `docs/contributing/testing.md`).

## Code style

- TypeScript strict, no semicolons, single quotes, 120 columns. Formatting is done by Oxfmt through Vite+ (configured in
  `vite.config.ts`): run `pnpm exec vp check --fix` after editing; `pnpm test` checks it. Markdown is not auto-formatted.
- Lint (Oxlint with type information, configured in `vite.config.ts`) fails on any warning. To silence one line, write
  `// oxlint-disable-next-line <rule>` with the reason on the line above.
- Component files are named after the component they export (`ChartBody.tsx`); every other file and directory is kebab-case (`settings-model.ts`). Checked by ls-lint and `scripts/check-components.mjs`.
- Dependencies between layers only point down; the rules are checked by dependency-cruiser.
  See [docs/architecture/boundaries.md](docs/architecture/boundaries.md).
- No compatibility layers: when an interface changes, update its callers.
- No sample or fake data in the product. Tests use recorded real market data, labelled with its
  source and recording date.

## Commit messages

`type: summary`, with `feat`, `fix`, `docs`, `test` or `chore`. The team writes summaries in
Chinese; the body says what changed and why.

## Sign off your commits (DCO)

Contributions are accepted under the [Developer Certificate of Origin 1.1](https://developercertificate.org), not a
Contributor License Agreement. Signing off certifies that you have the right to submit the work under the project's
license. Add the sign-off with `-s`:

```bash
git commit -s -m "fix: 修正数字框的舍入"
```

Git appends a `Signed-off-by: Your Name <you@example.com>` line, taken from your `user.name` and `user.email`. Every
commit in a pull request needs one. The **DCO** check in CI fails if any commit lacks it; commits authored by bots
(names ending in `[bot]`, such as Renovate) are exempt. To check locally, run
`node scripts/ci/check-dco.mjs <base> <head>`.

`pnpm install` also installs a `prepare-commit-msg` hook (`.githooks/`) that adds the sign-off for you when the message has none, so a forgotten `-s` no longer turns the DCO check red.

To sign off commits you already made, rebase onto the branch the pull request targets and sign each one:

```bash
git rebase --signoff origin/main
git push --force-with-lease
```

## License

This repository is licensed under AGPL-3.0-only with an attribution requirement under Section 7(b) (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). By contributing, you agree that your contribution is licensed the same way. New source files start with the line `SPDX-License-Identifier: AGPL-3.0-only` (`node scripts/check-license.mjs --fix` adds it; `pnpm lint:license` checks it).
