# `@katanaview/pine-engine`

Pine Script v6 扁平中间表示（Flat IR）与原生多线程 Rust 回测执行器（对应 [#3957](https://github.com/XartLab/KATANAview/issues/3957) 与 [#3987](https://github.com/XartLab/KATANAview/issues/3987)）。

## 职责与边界

- **一份撮合源码编两套目标（网页 WASM + 本机原生）**：`src/broker.rs` 不再维护第二套独立撮合实现，而是直接复用 [`packages/pine-wasm`](../pine-wasm/README.md) 的 `pine::strategy::broker::Broker` 单一源码；后续新增 `strategy.*` 规则（如移动止损、资金费、A 股交易规则）只需改这一处即可同时作用于网页端与原生多线程端。
- **一次编译、多次执行**：将 `katana-pine-wasm` 产出的 `CompiledProgram` 一次性降级为定长扁平指令表 `FlatProgram`，剥离无副作用的画面/告警语句（`plot`/`hline`/`bgcolor`/`barcolor`/`fill`/`plotshape`/`alert` 等），把 `input.*` 绑定到参数槽，运行时仅替换参数即可并行扫数万组参数。
- **为何保留独立的 `src/ta.rs` 与 `src/cpu.rs`（而非直接解释上游 AST）**：上游 `Session` 面向通用脚本执行，每根 K 线需维护动态 `Value` 栈、作用域哈希表与通用调用路由；参数地图需要每秒执行数万次标量指标计算，因此 `src/ta.rs` 保留零堆分配标量指标状态机、`src/cpu.rs` 保留扁平指令循环，并由 CI 中的 100,000 组随机策略差分测试持续兜底逐笔等价。
- **透明 CPU 回退**：遇到暂不支持降级的 Pine 语法（如 `request.security`、`array.*`/`map.*`/`matrix.*`、用户自定义函数/类型、`varip`、循环等），显式返回 `FallbackReason` 并无缝回退到上游 `Session` 多线程执行，保证任何合法 Pine 脚本均可得出正确结果。
- **纯 Rust 零额外第三方依赖**：仅复用 `katana-pine-wasm` 已锁定的 `serde`、`serde_json`、`thiserror` 与标准库 `std::thread::scope`，不引入新许可证依赖。

## 模块导航

| 文件 | 职责 |
| :--- | :--- |
| `src/ir.rs` | 扁平 IR 指令集、参数槽、字符串驻留表与 `FallbackReason` |
| `src/lower.rs` | `CompiledProgram -> FlatProgram` 降级与无副作用画面剥离 |
| `src/ta.rs` | 零冗余分配的 `ta.*` 指标状态机（与上游逐位一致，由 100k 差分测试守护） |
| `src/broker.rs` | 统一撮合适配层：直接包装 `katana_pine_wasm::pine::strategy::broker::Broker` |
| `src/cpu.rs` | 扁平 IR 解释器、`std::thread::scope` 批量并行执行器与上游对照接口 |
| `src/lib.rs` | 对外统一 API（`BacktestEngine`、`BacktestResult`、`TradeRecord`） |

## 命令

```bash
cd packages/pine-engine
cargo test --release --locked
```

## 验证覆盖（已接入 `.github/workflows/pine-rust.yml` CI）

1. **核心撮合向量对照**（`tests/vectors_parity.rs`）：以统一 `Broker` 与上游 `Session` 双向核对全部 6 条核心撮合向量（多空平仓、反手及 `CashPerOrder` 比例拆费、保证金拒单、4 倍强平、破产封顶）。
2. **19 个内置 TradingView 策略逐笔对照**（`tests/tv_strategies_parity.rs`）：直接解析仓库 [`src/analysis/pine/tv-strategies.ts`](../../src/analysis/pine/tv-strategies.ts) 的全部 19 条策略，验证 100% 走 Flat IR（零回退）并与上游 `Session` 逐笔成交、净值曲线完全一致。
3. **随机策略大规模差分测试**（`tests/random_differential.rs`）：1,000 条随机生成的 Pine 策略 × 100 组参数组合（100,000 组 / 1,990,396 笔成交）并行跑满，与上游 `Session` 逐笔比对零偏差。
