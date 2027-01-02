# `@katanaview/pine-engine`

Pine Script v6 扁平中间表示（Flat IR）与原生多线程 Rust 回测执行器（对应 [#3957](https://github.com/XartLab/KATANAview/issues/3957) 阶段 A）。

## 职责与边界

- **一次编译、多次执行**：将 [`packages/pine-wasm`](../pine-wasm/README.md) 产出的 `CompiledProgram` 一次性降级为定长扁平指令表 `FlatProgram`，剥离无副作用的画面/告警语句（`plot`/`hline`/`bgcolor`/`barcolor`/`fill`/`plotshape`/`alert` 等），把 `input.*` 绑定到参数槽，运行时仅替换参数即可批量执行数万组参数。
- **逐笔等价撮合**：`CompactBroker` 以零逐根堆分配、定长槽位复刻上游 [`packages/pine-wasm/upstream/src/pine/strategy/broker.rs`](../pine-wasm/upstream/src/pine/strategy/broker.rs) 的全部撮合语义（四段价格路径、半跳精度补偿、市价/止损/限价/止损限价、OCA `Cancel`/`Reduce`、出场绑定、4 倍强平、破产亏损封顶、风控规则）。
- **透明 CPU 回退**：遇到暂不支持降级的 Pine 语法（如 `request.security`、`array.*`/`map.*`/`matrix.*`、用户自定义函数/类型、`varip`、循环等），显式返回 `FallbackReason` 并无缝回退到上游 `Session` 多线程执行，保证任何合法 Pine 脚本均可得出正确结果。
- **纯 Rust 零额外第三方依赖**：阶段 A 仅复用 `katana-pine-wasm` 已锁定的 `serde`、`serde_json`、`thiserror` 与标准库 `std::thread::scope`，不引入新许可证依赖。

## 模块导航

| 文件 | 职责 |
| :--- | :--- |
| `src/ir.rs` | 扁平 IR 指令集、参数槽、字符串驻留表与 `FallbackReason` |
| `src/lower.rs` | `CompiledProgram -> FlatProgram` 降级与无副作用画面剥离 |
| `src/ta.rs` | 零冗余分配的 `ta.*` 指标状态机（与上游逐位一致） |
| `src/broker.rs` | `CompactBroker` 定长零堆分配撮合核心与 `PriceTick` |
| `src/cpu.rs` | 扁平 IR 解释器、`std::thread::scope` 批量并行执行器与上游对照接口 |
| `src/lib.rs` | 对外统一 API（`BacktestEngine`、`BacktestResult`、`TradeRecord`） |

## 命令

```bash
cd packages/pine-engine
cargo test --release
```

## 验证覆盖

1. **阶段 P 形式化证明向量对照**（`tests/vectors_parity.rs`）：以 `CompactBroker` 与上游 `Broker` 双向核对全部 6 条核心撮合向量（多空平仓、反手、保证金拒单、4 倍强平、破产封顶）。
2. **19 个内置 TradingView 策略逐笔对照**（`tests/tv_strategies_parity.rs`）：直接解析仓库 [`src/analysis/pine/tv-strategies.ts`](../../src/analysis/pine/tv-strategies.ts) 的全部 19 条策略，验证 100% 走 Flat IR（零回退）并与上游 `Session` 逐笔成交、净值曲线完全一致。
3. **随机策略大规模差分测试**（`tests/random_differential.rs`）：1,000 条随机生成的 Pine 策略 × 100 组参数组合并行跑满，与上游 `Session` 逐笔比对零偏差。
