# Rust、WASM 与 WebGPU 开发指南

本仓库包含 6 个 Rust 子包（4 个 WebAssembly 核 + 2 个 Node NAPI-RS 原生扩展）以及图表包的 WebGPU 渲染管线。所有 Rust 子包统一使用 Rust `edition = "2024"` 与 MSRV `1.95`（由 `pnpm lint:harness` 自动校验）。

## Rust 子包清单

| 包目录 | 形态 | 许可证 | 构建命令 | Rust 单测命令 | 消费方 |
| --- | --- | --- | --- | --- | --- |
| `packages/book-wasm` | `wasm32-unknown-unknown` | `AGPL-3.0-only` | `pnpm --filter @katanaview/book-wasm build:wasm` | `pnpm --filter @katanaview/book-wasm test:rust` | 订单流 / 热力图 Worker |
| `packages/orderflow-wasm` | `wasm32-unknown-unknown` | `AGPL-3.0-only` | `pnpm --filter @katanaview/orderflow-wasm build:wasm` | `pnpm --filter @katanaview/orderflow-wasm test:rust` | 订单流 / 足迹 Worker |
| `packages/pine-wasm` | `wasm32-unknown-unknown` | `GPL-3.0-only` | `pnpm --filter @katanaview/pine-wasm build:wasm` | `pnpm --filter @katanaview/pine-wasm test:rust` | `src/pine-worker.ts` |
| `packages/volume-field` | `wasm32-unknown-unknown` | `MIT` | `pnpm --filter @katanaview/volume-field build:wasm` | `pnpm --filter @katanaview/volume-field test:rust` | 画图 Worker |
| `packages/data-engine` | Node NAPI-RS (`.node`) | `AGPL-3.0-only` | `pnpm --filter @katanaview/data-engine build:native` | `pnpm --filter @katanaview/data-engine test:rust` | 仅 `@katanaview/service` |
| `packages/replay-engine` | Node NAPI-RS (`.node`) | `AGPL-3.0-only` | `pnpm --filter @katanaview/replay-engine build:native` | `pnpm --filter @katanaview/replay-engine test:rust` | 仅 `@katanaview/service` |

## 本地工具链准备

1. 安装 Rust 1.95+：`rustup update stable`
2. 安装 WASM 编译目标：`rustup target add wasm32-unknown-unknown`
3. 修改任何 `Cargo.toml` 依赖后，在对应目录运行 `cargo update` 并提交更新后的 `Cargo.lock`（带锁文件的包在构建脚本中强制 `--locked`）。

## NAPI-RS 内容哈希缓存

`packages/data-engine/scripts/native-cache.mjs` 与 `packages/replay-engine/scripts/native-cache.mjs` 均采用共享目录内容哈希缓存：

- 仅对平台、架构、`RUSTFLAGS`、`Cargo.toml`、`Cargo.lock`（存在时）、`build.rs` 与 `src/**/*.rs` 计算 SHA-256；
- 切换分支或只修改 TypeScript 代码不会触发重复 `cargo build --release`；
- 构建产物校验通过后原子替换 `native/*.node`，并配合跨工作树进程锁防止并发损坏。

## WebGPU 与 Worker 边界

- 所有 WebGPU 计算与渲染代码集中在 `packages/chart/src/gpu/`，仅通过 `src/paint-worker.ts` 消费（由 `.dependency-cruiser.cjs` 的 `app-gpu-in-paint-worker-only` 与 `chart-gpu-own-entry` 强制约束）。
- 纯核心 TypeScript 包（`domain-primitives`、`execution`、`ledger`、`alerts`、`attention`、`script`）禁止引入 `node:*`、DOM 或 NAPI 原生模块，确保可在浏览器 Worker 与 Node 服务共享同一份代码。
- 完整包契约见 [包规范](./packages.md)，本地门禁见 [本地 CI](./local-ci.md)。
