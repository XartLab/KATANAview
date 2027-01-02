# `@katanaview/pine-engine`

Pine Script v6 扁平中间表示（Flat IR）、原生多线程 Rust 执行器与运行时 CUDA 核函数代码生成（对应 [#3957](https://github.com/XartLab/KATANAview/issues/3957) 阶段 A / 阶段 B）。

## 职责与边界

- **一次编译、多次执行**：将 [`packages/pine-wasm`](../pine-wasm/README.md) 产出的 `CompiledProgram` 一次性降级为定长扁平指令表 `FlatProgram`，剥离无副作用的画面/告警语句（`plot`/`hline`/`bgcolor`/`barcolor`/`fill`/`plotshape`/`alert` 等），把 `input.*` 绑定到参数槽，运行时仅替换参数即可批量执行数万组参数。
- **逐笔等价撮合**：`CompactBroker`（CPU）与 `GpuBroker`（CUDA C++）以零逐根堆分配、定长槽位复刻上游 [`packages/pine-wasm/upstream/src/pine/strategy/broker.rs`](../pine-wasm/upstream/src/pine/strategy/broker.rs) 的全部撮合语义（四段价格路径、半跳精度补偿、市价/止损/限价/止损限价、OCA `Cancel`/`Reduce`、出场绑定、4 倍强平、破产亏损封顶、风控规则）。
- **运行时 CUDA 核函数生成与执行（`--features cuda`）**：
  - `emit_cuda_kernel` 从 `FlatProgram` 直接生成零外部 `#include` 的纯双精度（`double`/`f64`，NVRTC 强制 `--fmad=false --ftz=false --prec-div=true --prec-sqrt=true`）CUDA C++ 源码；所有参数走 SoA 核函数实参传入，绝不拼进源码，使同一策略换任意参数网格 100% 命中 SHA-256 二层 PTX 缓存（内存 + 磁盘原子写）。
  - `cudarc 0.19.10`（`dynamic-loading` + `cuda-13040` + `driver` + `nvrtc`）在无 CUDA SDK 的机器上可正常编译，运行时按 `is_culib_present()` 无 panic 探测 `nvcuda.dll` / `nvrtc64_*.dll`，无卡或未降级时自动回退原生多线程 CPU。
  - `plan_vram_batches` 按真实剩余显存与安全水位（默认 80%）自动拆分参数批次，保证 `100,000 bars × 10,000 params` 在 12 GB 显存下零 OOM。
  - 内置 Praxis fail-closed CPU 抽样仲裁（`verify_gpu_batch`）：任一抽样超差立即拒收整批结果，并通过单参数前缀二分精确定位 `(param_idx, first_diverging_bar)`。
- **透明 CPU 回退**：遇到暂不支持降级的 Pine 语法（如 `request.security`、`array.*`/`map.*`/`matrix.*`、用户自定义函数/类型、`varip`、循环等），显式返回 `FallbackReason` 并无缝回退到上游 `Session` 多线程执行，保证任何合法 Pine 脚本均可得出正确结果。
- **可选依赖许可**：默认构建零新增第三方依赖；启用 `--features cuda` 时仅引入 `cudarc 0.19.10`（`MIT OR Apache-2.0`）及其轻量传递依赖 `cfg-if`（`MIT OR Apache-2.0`）、`libloading`（`ISC`）与 Windows 平台的 `windows-link`（`MIT OR Apache-2.0`）。

## 模块导航

| 文件 | 职责 |
| :--- | :--- |
| `src/ir.rs` | 扁平 IR 指令集、参数槽、字符串驻留表与 `FallbackReason` |
| `src/lower.rs` | `CompiledProgram -> FlatProgram` 降级与无副作用画面剥离 |
| `src/ta.rs` | 零冗余分配的 `ta.*` 指标状态机（与上游逐位一致） |
| `src/broker.rs` | `CompactBroker` 定长零堆分配撮合核心与 `PriceTick` |
| `src/cpu.rs` | 扁平 IR 解释器、`std::thread::scope` 批量并行执行器与上游对照接口 |
| `src/cuda/layout.rs` | K 线 / 参数 SoA 布局、`GpuSummary`（120 B `#[repr(C)]` ABI）与 VRAM 自动分批规划 |
| `src/cuda/cache.rs` | 纯 Rust FIPS 180-4 SHA-256 与二层（内存 + 磁盘原子写）PTX 缓存 |
| `src/cuda/kernel-prelude.cu` | 零外部 `#include` 的双精度 CUDA C++ 撮合核心与 34 种 `ta.*` SoA 状态机 |
| `src/cuda/codegen.rs` | `FlatProgram -> CUDA C++` 直线核函数生成器（参数全走 SoA 实参） |
| `src/cuda/arbiter.rs` | Praxis fail-closed CPU 抽样仲裁与 `(param_idx, first_diverging_bar)` 前缀二分定位 |
| `src/cuda/runtime.rs` | `cudarc` 动态探测、NVRTC 编译、显存自动分批调度与无卡透明回退 |
| `src/bin/pine_bench.rs` | CPU / CUDA 真机基准与全量 19 条 TV 策略一致性核对命令行（`pine-bench`） |
| `src/lib.rs` | 对外统一 API（`BacktestEngine`、`BacktestResult`、`TradeRecord`、`cuda`） |

## 命令

### 单元测试与等价性验证（无需 GPU）

```bash
cd packages/pine-engine
cargo test --release --locked
cargo test --release --locked --features cuda
```

### 真机 CUDA 基准命令（Windows RTX 4070 Ti + CUDA 13.4）

```bash
# 1. 双均线基准（4320 bars × 729 组参数：CPU 基线 + CUDA 冷编译 + CUDA 热缓存 + 逐组核对）
cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario dual-ma --bars 4320 --params 729

# 2. 10 万根 K 线 × 1 万组参数 VRAM 自动分批压测（12 GB 显存零 OOM，带 Praxis CPU 抽样仲裁）
cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario stress --bars 100000 --params 10000

# 3. 全部 19 条 TradingView 内置策略 CUDA vs CPU 逐指标核对
cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario tv-all --bars 2000
```

## 验证覆盖

1. **阶段 P 形式化证明向量对照**（`tests/vectors_parity.rs`）：以 `CompactBroker` 与上游 `Broker` 双向核对全部 6 条核心撮合向量（多空平仓、反手、保证金拒单、4 倍强平、破产封顶）。
2. **19 个内置 TradingView 策略逐笔对照**（`tests/tv_strategies_parity.rs`）：直接解析仓库 [`src/analysis/pine/tv-strategies.ts`](../../src/analysis/pine/tv-strategies.ts) 的全部 19 条策略，验证 100% 走 Flat IR（零回退）并与上游 `Session` 逐笔成交、净值曲线完全一致。
3. **随机策略大规模差分测试**（`tests/random_differential.rs`）：1,000 条随机生成的 Pine 策略 × 100 组参数组合并行跑满，与上游 `Session` 逐笔比对零偏差。
4. **阶段 B 生成 CUDA C++ 核函数等价性与防御验证**（`tests/cuda_codegen_parity.rs`）：用 `g++ -O2 -ffp-contract=off -std=c++17` 直接编译并运行 `emit_cuda_kernel` 产出的同一份 CUDA C++ 源码，验证 V1–V6、全部 19 条 TradingView 内置策略、36 组双均线参数网格与 CPU/上游逐指标一致，同时覆盖 12 GB 显存 `100k × 10k` 自动分批、二层 PTX 缓存命中、Praxis 故障注入 `(param_idx, first_diverging_bar)` 定位与无卡自动回退。
