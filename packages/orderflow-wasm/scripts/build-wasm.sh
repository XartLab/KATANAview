#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Rebuilds wasm/orderflow.wasm from upstream/Cargo.toml (requires Rust 1.94+ and wasm32-unknown-unknown target).
set -eu
cd "$(dirname "$0")/.."
mkdir -p wasm
CARGO_TARGET_DIR="$(pwd)/target" cargo build --manifest-path upstream/Cargo.toml --profile wasm --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/wasm/katana_orderflow_wasm.wasm wasm/orderflow.wasm
ls -l wasm/orderflow.wasm
sha256sum wasm/orderflow.wasm 2>/dev/null || shasum -a 256 wasm/orderflow.wasm
