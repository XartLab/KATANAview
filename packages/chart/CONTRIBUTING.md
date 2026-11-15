# Contributing to KatanaViewChart

Thank you for considering a contribution. This page explains how to contribute so your work
lands quickly. The most important rule is also the shortest one: **one pull request does one thing.**

The detailed guides are written in Chinese, for the team: start at [docs/index.md](docs/index.md).

## Code of conduct

Be respectful and constructive. Assume good faith, critique the code rather than the person,
and keep discussion focused on making the project better.

## How can I contribute?

- **Report a bug** with the bug template. Search existing issues first, and include steps a
  maintainer can follow, a screenshot or recording for visual problems, and your environment.
- **Request a feature** with the feature template. The chart aligns its features with TradingView and Vela; point at how a reference does it, and check the [roadmap](docs/roadmap.md) first.
- **Report a vulnerability privately** through the repository's
  [security advisories](https://github.com/XartLab/KatanaViewChart/security/advisories/new), not in a public issue.
  See [SECURITY.md](SECURITY.md).

## Pull request guidelines

- **One pull request does one thing**: one fix, one feature, one refactor, or one docs change.
- **Research before you build.** Look at how the reference products solve the problem and say
  so in the pull request. We take behaviour and architecture from them, never their code.
- **Tests come with behaviour.** A fix or feature needs a test that fails without it.
- **Docs move with code.** If you change the public interface, behaviour, or a rule, update
  the matching page under `docs/` in the same pull request.
- **Changelog.** User-visible changes get a changelog fragment: run `bun run changelog:new` at the KatanaConsole root and pick
  the `chart` project. `CHANGELOG.md` is generated from the fragments at release time, so do not edit it by hand.

## The gate

Run these before you open a pull request. CI runs the same.

```bash
bun install
pnpm check         # format and lint (Vite+)
bun run test          # unit tests
bun run typecheck
pnpm e2e           # browser tests
```

Screenshot baselines are generated and compared inside the official Playwright image
(`mcr.microsoft.com/playwright:v1.56.1-noble`), the same environment CI uses, because font rasterization differs between
machines. Baselines are regenerated from KatanaConsole, where the source lives.

The source of this package lives in [KatanaConsole](https://github.com/XartLab/KatanaConsole)
under `packages/chart`, where the naming and layering checks also run. Changes made here are
merged back there.

## Code style

- TypeScript strict, no semicolons, single quotes, 120 columns. Formatting and lint go through Vite+ (configured in
  `vite.config.ts`): run `bun x vp check --fix` after editing; `pnpm check` fails on any warning. Markdown is not auto-formatted.
- Files and directories are kebab-case (`price-scale.ts`), one responsibility per file, unit tests next to the source (`price-scale.test.ts`).
- Dependencies between layers only point down; the rules are checked by dependency-cruiser.
  See [docs/architecture/boundaries.md](docs/architecture/boundaries.md).
- No compatibility layers: when an interface changes, update its callers.
- No sample or fake data in the product. Tests use recorded real market data, labelled with its
  source and recording date.

## Commit messages

`type: summary`, with `feat`, `fix`, `docs`, `test` or `chore`. The team writes summaries in
Chinese; the body says what changed and why.

## License

KatanaViewChart is licensed under AGPL-3.0-only with an attribution requirement under Section 7(b) (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). By contributing, you agree that your contribution is licensed the same way.
