# @katanaview/market

Instrument identities, exchange directories, symbol search and interval buckets for
[KATANAview](https://github.com/XartLab/KatanaConsole), plus a simulated market for development and tests. It is the
market layer between the application and the [chart engine](https://github.com/XartLab/KatanaViewChart): it depends on
`@katanaview/chart` for the datafeed types only.

> **Status:** developer preview (0.x, the public interface may still change; the first npm release is pending).

## Installing

```sh
pnpm add @katanaview/market @katanaview/chart
```

ESM only, with type declarations. Zod 3 is a regular dependency.

## Entry points

| Import | What it holds |
| --- | --- |
| `@katanaview/market` | The venue and instrument catalog, symbol queries and ranking, trading rules and sessions, market status (`marketStatusOf`: open, auction, lunch break, after-hours, closed), interval buckets, resampling and the frame types shared by data sources. |
| `@katanaview/market/wire` | The wire protocol between an application and a local market-data service: Zod message schemas, the link and the remote datafeed client, the channel server that serves a data source, an in-memory transport and the service clock. Types, validation and pure functions only: no Node, no DOM. |
| `@katanaview/market/sim` | A simulated market (paths, order books, trades, liquidations, volume at price). **For development and tests only**: the application never mixes it into a production build, and it is not market data. |

## Develop

The package is developed in the [KatanaConsole](https://github.com/XartLab/KatanaConsole) monorepo (`packages/market`).
Run `bun run test` and `bun run typecheck` there; `pnpm --filter @katanaview/market pack:check` builds the package, packs it with
pnpm and runs publint and Are the Types Wrong on the tarball.

## License and attribution

AGPL-3.0-only (see [LICENSE](LICENSE)), with an additional attribution requirement under Section 7(b) (see
[NOTICE](NOTICE)): keep the copyright and attribution notices, and state in the About or Legal Notices section of a
product built on it: **"Based on KATANAview (an OpenAlice derivative project)."** No watermark is required.
