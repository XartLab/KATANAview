# Contributing to KatanaConsole

Thank you for considering a contribution. This page explains how to contribute so your work
lands quickly. The most important rule is also the shortest one: **one pull request does one thing.**

The detailed guides are written in Chinese, for the team: start at [docs/index.md](docs/index.md).

## Code of conduct

Be respectful and constructive. Assume good faith, critique the code rather than the person,
and keep discussion focused on making the project better.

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

CI also scans the whole git history for secrets with a pinned [gitleaks](https://github.com/gitleaks/gitleaks)
(rules and the allowlist for fake test keys are in `.gitleaks.toml`). Run the same scan locally with
`bash scripts/ci/gitleaks.sh`; it downloads the pinned release and checks its sha256 first.

Screenshot baselines are generated and compared inside the official Playwright image
(`mcr.microsoft.com/playwright:v1.56.1-noble`), the same environment CI uses, because font rasterization differs between
machines. After an intentional visual change, run the **Update screenshots** workflow, review
every new baseline on the `ci/update-screenshots` branch, and merge it with your change.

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

## License

This repository is licensed under AGPL-3.0-only with an attribution requirement under Section 7(b) (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). By contributing, you agree that your contribution is licensed the same way. New source files start with the line `SPDX-License-Identifier: AGPL-3.0-only` (`node scripts/check-license.mjs --fix` adds it; `pnpm lint:license` checks it).
