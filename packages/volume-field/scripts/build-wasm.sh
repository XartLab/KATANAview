#!/bin/sh
# SPDX-License-Identifier: MIT
# 重编 wasm/volume_field.wasm。要 Rust 1.95 以上与 wasm32-unknown-unknown 目标（rustup target add wasm32-unknown-unknown）。
# 改了 upstream/ 以后跑；产物提交进仓库（跑测试的机器不一定有 Rust）。同一个 rustc 编出来逐字节相同（README 写了版本与哈希）。
set -eu
cd "$(dirname "$0")/.."
CARGO_TARGET_DIR="$(pwd)/target" cargo build --manifest-path upstream/Cargo.toml --profile wasm --target wasm32-unknown-unknown --locked
cp target/wasm32-unknown-unknown/wasm/katana_volume_field.wasm wasm/volume_field.wasm
ls -l wasm/volume_field.wasm
sha256sum wasm/volume_field.wasm 2>/dev/null || shasum -a 256 wasm/volume_field.wasm
