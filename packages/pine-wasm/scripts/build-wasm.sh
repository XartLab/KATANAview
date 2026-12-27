#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# 重编 wasm/pine.wasm。要 Rust 1.95 以上与 wasm32-unknown-unknown 目标（rustup target add wasm32-unknown-unknown）。
# 改了 upstream/ 或 src/*.rs 以后跑；产物提交进仓库（跑测试的机器不一定有 Rust）。
# 工具链固定用 stable（默认工具链可能没装这个目标）；换别的：PINE_TOOLCHAIN=nightly sh scripts/build-wasm.sh。
# 离线可用：依赖已在 cargo 缓存里时不联网；缓存里没有才需要网络（去掉 --offline 用 PINE_ONLINE=1）。
set -eu
cd "$(dirname "$0")/.."
toolchain="${PINE_TOOLCHAIN:-stable}"
offline="--offline"
[ "${PINE_ONLINE:-0}" = "1" ] && offline=""
if ! rustup +"$toolchain" target list --installed 2>/dev/null | grep -qx wasm32-unknown-unknown; then
  echo "工具链 $toolchain 没装 wasm32-unknown-unknown：rustup +$toolchain target add wasm32-unknown-unknown" >&2
  exit 1
fi
# shellcheck disable=SC2086
cargo +"$toolchain" build --release $offline --target wasm32-unknown-unknown
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/katana_pine_wasm.wasm" wasm/pine.wasm
ls -l wasm/pine.wasm
