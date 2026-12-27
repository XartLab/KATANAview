#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
cd "$(dirname "$0")/.."
mkdir -p wasm
CARGO_TARGET_DIR="$(pwd)/target" cargo build --manifest-path upstream/Cargo.toml --profile wasm --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/wasm/katana_options_wasm.wasm wasm/options.wasm
ls -l wasm/options.wasm
sha256sum wasm/options.wasm 2>/dev/null || shasum -a 256 wasm/options.wasm
