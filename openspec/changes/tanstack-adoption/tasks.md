## Tasks

- [x] Audit all 15 declared `@tanstack/*` dependencies for real imports/consumers (repo-wide grep + `pnpm view` version cross-check).
- [x] Confirm no active competing owner for `app/lab/manage` (CERE-358 scope, prior host-01/source-01 dispatch permissions).
- [x] Write failing regression test capturing the silent JSON-corruption save bug in current `registry-manager.tsx`.
- [x] Add `components/backtest/use-vbt-registry.ts` query/mutation hooks.
- [x] Rewrite `components/backtest/registry-manager.tsx` to consume the hooks and `@tanstack/react-form`.
- [x] Regression tests pass; `pnpm exec vitest run components/backtest/registry-manager.test.tsx` (3/3 green).
- [x] `pnpm exec tsc --noEmit` (clean).
- [x] `pnpm test` (full suite: 212 files / 2517 tests passed, no regression elsewhere).
- [x] `pnpm build` (succeeds; `/lab/manage` still prerenders statically).
- [x] Browser QA via `/browse`: `/lab/manage` loads, distinct network-error state surfaced when vbt.pro backend is down (`registry 服务不可达（网络错误）`), invalid JSON blocks save with inline error and disabled button (verified via accessibility tree `[disabled]` + screenshot), fixing the JSON re-enables save (`button.primary.disabled === false`). Screenshots in `.scratch/tanstack-adoption/` evidence (local temp, not committed — see Multica receipt for description). Live vbt.pro service and archive/happy-path-with-data were not exercised (no running backend in this environment) — recorded as a remaining gap.
- [x] Write `docs/research/tanstack-adoption/adoption-matrix.md` covering all 15 declared packages + official ecosystem candidates not yet declared.
- [x] Multica CERE-357 receipt: base/head SHA, files, test/build output, remaining frontier.
