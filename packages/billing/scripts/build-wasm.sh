#!/bin/sh
# SPDX-License-Identifier: MIT
# 重编 wasm/katana_billing.wasm。要 Rust 1.95 以上与 wasm32-unknown-unknown 目标（rustup target add wasm32-unknown-unknown）。
# 2026-12-11 用 rustc 1.97.0 编（同版本才保证同字节）。改了 upstream/ 以后跑；产物提交进仓库（跑测试的机器不一定有 Rust）。--locked：依赖照 upstream/Cargo.lock，不升。
set -eu
cd "$(dirname "$0")/../upstream"
# 产物里带着 panic 信息里的源码路径：换成与机器无关的前缀，别的机器（同一 rustc、同一 Cargo.lock）重编出同样的字节。
RUSTFLAGS="--remap-path-prefix=$(pwd)=katana-billing --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=cargo-registry" \
cargo build --locked --target wasm32-unknown-unknown --profile wasm --target-dir ../target
cp ../target/wasm32-unknown-unknown/wasm/katana_billing.wasm ../wasm/katana_billing.wasm
# 内嵌一份 base64：本机服务会打成单个 CommonJS 文件（网页版的 SEA、桌面版的 service.cjs），那里没有按路径读 .wasm 的地方。
node -e '
const fs = require("node:fs")
const b64 = fs.readFileSync("../wasm/katana_billing.wasm").toString("base64")
fs.writeFileSync("../src/wasm-inline.ts", "// SPDX-License-Identifier: MIT\n// 生成的文件（scripts/build-wasm.sh），别手改：wasm/katana_billing.wasm 的 base64。\nexport const WASM_BASE64 =\n  \x27" + b64 + "\x27\n")
'
ls -l ../wasm/katana_billing.wasm ../src/wasm-inline.ts
