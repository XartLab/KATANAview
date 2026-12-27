# `@katanaview/options-wasm`

Zero-dependency Rust WebAssembly quantitative pricing, SVI volatility surface, 2D Spot x Vol full-revaluation stress grid, 8-Greek profile, and exact `i128` (`10^8`) institutional RFQ fixed-point engine for KATANAview.

- Native authoritative mathematical oracle suite: `cargo test --manifest-path upstream/Cargo.toml`
- Zero-JSON linear-memory `wasm32-unknown-unknown` build: `pnpm --filter @katanaview/options-wasm build:wasm`
- Pure-TS zero-Node/DOM transparent fallback for browser, worker, and Vitest environments.
