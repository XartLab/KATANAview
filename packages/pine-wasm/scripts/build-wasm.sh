#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# 重编 wasm/pine.wasm。要 Rust 1.95 以上与 wasm32-unknown-unknown 目标（rustup target add wasm32-unknown-unknown）。
# 改了 upstream/ 或 src/*.rs 以后跑；产物提交进仓库（跑测试的机器不一定有 Rust）。
set -eu
cd "$(dirname "$0")/.."
cargo build --release --target wasm32-unknown-unknown
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/katana_pine_wasm.wasm" wasm/pine.wasm
ls -l wasm/pine.wasm
