# Changelog

All notable changes to `@katanaview/market`, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Until 1.0 the public interface may still change;
breaking changes are marked **Breaking** under *Changed*.

## [Unreleased]

Nothing has been released yet. This entry describes what the package does today.

### Added

- **Instrument catalog and symbol search.** Venues, instrument identities and search terms, with a ranked symbol query.
- **Interval buckets and resampling.** Bar intervals and a resampler that builds coarser bars (and a resampling
  datafeed) from finer ones.
- **Wire protocol.** Message schemas, a datafeed client and a channel server for talking to a local market-data
  service, at `@katanaview/market/wire`.
- **Simulated market for development and tests.** Price paths, order books, trades, liquidations and volume at price,
  at `@katanaview/market/sim`. It is not market data and must not appear in a production build.
