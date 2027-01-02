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

## 阶段 C：原生 NAPI-RS 绑定与本机服务接口（#3957）

- **构建原生模块**（默认编入 `node,cuda`，运行期动态加载 NVIDIA 驱动与 NVRTC，无 GPU 时自动回退多线程 Rust CPU）：

```bash
pnpm --filter @katanaview/pine-engine build:native
```

- **仅编译 CPU 原生模块**：

```bash
pnpm --filter @katanaview/pine-engine build:native:cpu
```

- **本机服务流式接口**：`POST /research/pine-sweep`（`application/x-ndjson`），接收平铺 K 线、去重后的 Pine 源码表与作业列表，按前端请求的 `order` 分块异步计算并推送 `{ type: 'start' | 'cell' | 'done' }`，连接断开即刻触发 Rust 协作式取消令牌。
- **前端透明替换**：仅在 `src/analysis/pine/sweep.ts` 背后优先接入本机服务；未连本机服务、未构建原生模块（HTTP 503）或半路断连时，自动对未送达单元无缝回退至浏览器 Pine WASM Worker 池（`CUDA → 原生多线程 Rust CPU → 浏览器 WASM`）。

## 阶段 D：3+ 参数高维网格与单遍滚动/锚定 Walk-Forward 验证

- Rust 模块：`src/walk_forward.rs`（`expand_cartesian_grid`、`sweep_grid_nd`、`generate_folds`、`run_walk_forward`）。
- N-API 导出：`runGridNd(...)`、`runWalkForward(...)`（libuv 线程池异步运行，支持协作取消）。
- 本机服务接口：
  - `POST /research/pine-grid`：任意 3–16 维参数笛卡尔积批量寻优与 Top-K 上游 `Session` 复核。
  - `POST /research/pine-walk-forward`：一次编译、全折复用 PTX 缓存的滚动（`rolling`）与锚定（`anchored`）样本外验证，支持独立 OOS（`standalone`）与预热连续 OOS（`continuous_from_train`），输出逐折 IS/OOS 指标、拼接 OOS 收益率与最大回撤、Pardo WFE 与参数稳定性。
- Windows（RTX 4070 Ti）真机 CLI 基准：
  ```powershell
  # 3 参数网格（4320 根 × 1000 组 = 10×10×10）
  cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario grid-3d --bars 4320 --params 1000
  # 3 参数滚动验证（4320 根，训练 1500 根，验证 500 根，每折 729 组 = 9×9×9）
  cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario walk-forward --bars 4320 --params 729 --train 1500 --test 500 --wf-mode rolling
  ```

## V1 生产交互闭环与 VBT Pro 高频轻量量化核心

- **Module A — TradingView 交互策略测试器闭环**（`src/report.rs`、`src/cpu.rs`、`src/broker.rs`）：
  - **脚本静态内省与 GPU 兼容诊断**（`introspect_script` / `POST /research/pine-introspect`）：一次返回语法/语义诊断、策略声明与默认设置、全量 `input.*` 定义（含 `sweepable` 标记）、Flat-IR/CUDA 加速等级与不可降级时的可操作中文优化提示。
  - **免改源码运行时属性覆盖**（`StrategyOverrides` / `BacktestEngine::with_overrides`）：运行时原子覆写初始资金、仓位模式/手数、手续费类型/费率、滑点、加仓次数、收盘撮合、保证金与限价穿透，无需改写 Pine 源码即可与上游字面量声明逐笔一致。
  - **预热与测试区间分离**（`TestWindow`）：支持按 K 线索引或毫秒时间戳指定 `[active_start, active_end)`，预热段完整推进 `ta.*` / `var` / 历史缓冲但禁止下单，并严格阻断 `active_end` 之后的未来数据泄露。
  - **三列绩效报告与月度收益表**（`run_full_backtest` / `POST /research/pine-backtest`）：输出 `All` / `Long` / `Short` 三列交易统计、与前端 `backtest-stats.ts` R1–R8 逐项对齐的风险指标（含 Calmar、SQN、Recovery Factor）、Buy & Hold 基准（R7）、采用 `half_even` 舍入的月度复利收益表、逐笔已平仓/期末未平仓/保证金拒单明细与资金/回撤曲线。
- **Module B — VBT Pro 高频轻量量化核心**（`src/vbt.rs`、`src/broker.rs`）：
  - **可选引擎级附加出场与限价穿透**（`ExitOverlayConfig`）：默认全部关闭以保持纯 Pine 100% 上游等价；按需开启固定止损（`slStopPct`）、固定止盈（`tpStopPct`）、带激活阈值的移动止损（`tslStopPct` + `tslActivationPct`）、时间止损（`tdStopBars`）及限价穿透跳数（`fillLimitsTicks` / `backtestFillLimitsAssumption`）。
  - **1 策略 × N 标的并行批量扫描**（`run_multi_symbol_scan` / `POST /research/pine-multi-symbol`）：多线程并行回测多标的并汇总盈利占比、收益率分位数、夏普均值/中位数与最佳/最差标的，支持协作取消。
  - **抗过拟合三件套**：
    - **CPCV + PBO**（`run_cpcv` / `POST /research/pine-cpcv`）：支持 `purgeBars` 与 `embargoBars` 的组合净化交叉验证与过拟合概率 PBO、中位 logit。
    - **确定性 Monte Carlo + 成本压力测试**（`run_monte_carlo` + `run_cost_stress` / `POST /research/pine-robustness`）：基于 `SplitMix64` 的交易序列重排与 Bootstrap 置信区间，叠加多倍率手续费与额外滑点压力矩阵。
    - **参数高原平滑度分析**（`analyze_grid_plateau` / `POST /research/pine-plateau`）：识别 N 维参数网格中的孤岛尖峰与稳定高原。
  - **轻量多曲线组合净值合成**（`combine_portfolios` / `POST /research/pine-portfolio-combine`）：支持等权（`equal_weight`）、自定义权重（`custom_weights`）与逆波动率（`inverse_volatility`），自动按时间戳并集对齐，输出合成曲线、风险指标、相关性矩阵与分散度比率。
