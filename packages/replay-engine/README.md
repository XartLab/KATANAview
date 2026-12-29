# `@katanaview/replay-engine`

Fixed-point (`i128`, `SCALE = 10^8`) Rust replay matching kernel with optional `napi-rs` bindings, designed to replace per-tick `bignumber.js` heap allocations in `packages/execution/src/replay-venue.ts`.

## Build & Test
```sh
cargo test --manifest-path packages/replay-engine/Cargo.toml
pnpm --filter @katanaview/replay-engine build:native
pnpm --filter @katanaview/replay-engine test
```
