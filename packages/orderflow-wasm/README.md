# `@katanaview/orderflow-wasm`

Zero-dependency Rust WebAssembly orderflow bar builder and GPU footprint instance packer matching the `@katanaview/volume-field` raw linear-memory ABI pattern.

## Capabilities
- Stateful sequential bar aggregation (`time`, `tick`, `volume`, `delta`, `range`, `renko`, `reversal`, `trades`) using exact integer tick coordinates (`i64`) and UTC EOD resets (`86_400_000 ms`).
- Per-bar footprint cells (`buy_vol`, `sell_vol`, `total_vol`, `trades`), POC, Value Area, and diagonal Ask/Bid imbalance detection.
- Direct `INSTANCE_FLOATS = 16` (`4 x vec4<f32>`) footprint instance packing in WASM linear memory for `packages/chart/src/gpu/footprint-layer.ts`.

## Build & Test
```sh
pnpm --filter @katanaview/orderflow-wasm test:rust
pnpm --filter @katanaview/orderflow-wasm build:wasm
pnpm --filter @katanaview/orderflow-wasm test
```
