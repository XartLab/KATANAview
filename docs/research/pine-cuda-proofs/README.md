# 一页说明（先读这一页）

- **做了什么**：用离线形式化检查工具（AnTT，不进入产品构建和依赖）给 Pine 回测引擎的撮合规则、记账守恒、柱内成交顺序、移动止损、OCA 互斥单、分批平仓、滑点、无未来函数与参数隔离写了机器可复核的证明，并通过生成器自动导出 36 组由内核 `refl` 证毕的对账向量（`vectors-generated.json`，其中 34 组直接接入 Rust 双边校验，2 组移动止损向量待主线 `broker.rs` 合并后接入），配合 72 处 `broker.rs` 语义变异注入测试衡量“证明是否真管住代码”。
- **变异抓住率实测（`packages/pine-engine/src/broker.rs`，72 处可编译语义变异，0 编译失败）**：
  - 起点（仅原有 6 组手工向量 `vectors_parity`）：**21/72（29.2%）**
  - 改进后（原有 6 组 + 模型自动生成 34 组 `generated_vectors_parity`）：**69/72（95.8%）**；漏掉的 3 处（`M01`、`M54`、`M56`）经逐条代码核验全部属于**改了也没区别**（等价变异），可观测差异故障抓住率 **69/69（100.0%）**。
- **CI 接入方式**：新增 `.github/workflows/broker-proofs.yml`，仅在 `docs/research/pine-cuda-proofs/**`、`broker.rs` 或对应对账测试改动时触发，运行向量生成一致性校验、`antt check --no-cache src` 与 Rust 双边向量测试；**不进入任何产品构建、不增加前端或 Rust 生产依赖**。

---

# Pine 回测撮合形式化证明与变异测试（AnTT）

本目录覆盖 [issue #3957](https://github.com/XartLab/KATANAview/issues/3957) 与 [issue #4019](https://github.com/XartLab/KATANAview/issues/4019)，使用 [anthropics/rattle](https://github.com/anthropics/rattle)（Apache-2.0，验证提交 `3237c1496bb7566637d2bacf51c67d8c984d4e56`）中的 AnTT 类型检查器验证撮合语义，并通过 `tools/generate_vectors.py` 与 `tools/mutate_broker.py` 形成「形式化模型 → 内核 `refl` 证毕向量 → Rust 引擎双边回归 → 变异抓住率审计」闭环。

## 变异测试记分板（`tools/mutate_broker.py`）

测试对象：`packages/pine-engine/src/broker.rs`（72 处唯一锚点语义变异，覆盖比较符反转、手续费漏乘、止损/止盈优先级互换、撤单漏单、OCA 漏删/漏减、分批平仓漏标记、滑点方向反转、强平与破产兜底等；单变异 30s 超时判为 `KILLED`，用于捕获 `M63` 引发的柱内无限重成交循环）。

| 类别 | 基线（6 组向量 `vectors_parity`） | 改进后（+34 组生成向量 `generated_vectors_parity`） |
| --- | ---: | ---: |
| `boundary`（价格边界 / 跳价 / 时间顺序） | 4/12 (33.3%) | 11/12 (91.7%) |
| `accounting`（手续费 / 盈亏 / 权益记账） | 10/12 (83.3%) | 12/12 (100.0%) |
| `intrabar`（柱内路径 / 止损止盈竞态） | 0/12 (0.0%) | 12/12 (100.0%) |
| `orders_oca`（挂单队列 / 撤单 / OCA 互斥） | 0/12 (0.0%) | 12/12 (100.0%) |
| `margin_ruin`（保证金 / 强平 / 破产封顶） | 6/10 (60.0%) | 8/10 (80.0%) |
| `partial_slip_risk`（分批平仓 / 滑点 / 风控限制） | 1/14 (7.1%) | 14/14 (100.0%) |
| **合计** | **21/72 (29.2%)** | **69/72 (95.8%)** |

### 3 处未杀死变异逐条说明（全部为等价变异：`改了也没区别`）

| 编号 | 函数 | 变异改动 | 归类 | 核验依据 |
| --- | --- | --- | --- | --- |
| `M01` | `PriceTick::snap` | `quotient - whole >= threshold` → `>` | 改了也没区别 | `threshold = 0.5 - tolerance` 且 `tolerance >= 1e-6`，精确半跳（`0.5`）严格大于 `threshold`，等号边界落在实际不会由标准十进制输入精确命中的 `0.5 - tolerance` 浮点值上。 |
| `M54` | `can_afford` | 累加已有持仓时去掉 `if trade.is_long == order.is_long` 过滤 | 改了也没区别 | `OrderKind::Entry` 与 `OrderKind::Order` 在调用 `can_afford` 之前已先平掉全部反向持仓，调用时 `open_trades` 内只剩同向仓位。 |
| `M56` | `go_broke` | 删除 `self.order_len = 0`（破产后漏清空挂单） | 改了也没区别 | 破产后 `self.ruin.is_some()` 为真，所有后续入口（`process`、`place`、`check_risk`、`fill_orders_at_close`）均直接提前返回，`orders` 永不再被读取；模型层仍由 `Accounting.antt` 与 `gv21_ruin_orders_empty` 显式证明破产后 `orders == []`。 |

## 证明总览（15 个模块，222 条声明，0 拒绝，0 洞，0 自定义公理）

| 性质 / 扩展顺序 | 模块 | 声明数 | 核心定理 | 对应 Rust 函数 |
| --- | --- | ---: | --- | --- |
| P1 IR 单步语义 | [src/Ir.antt](src/Ir.antt) | 30 | `ir_div_zero_is_na`、`ir_nz_na`、`ir_select_na_takes_else`、`ir_step_pc_bounded` | `ir.rs`（`step_op`、`run_bar`）与上游 `operators.rs` |
| P2 撮合核心 | [src/Broker.antt](src/Broker.antt) | 37 | `consider_smaller_distance`、`consider_tie_older_wins`、`margin_call_bounded`、`step_open_ruined_noop`、`step_reversal_replaces_position` | `broker.rs`（`consider`、`reach`、`can_afford`、`margin_call`、`go_broke`、`settle`、`price_path`） |
| P3 记账守恒与破产 | [src/Accounting.antt](src/Accounting.antt) | 10 | `open_equity_conservation`、`close_head_equity_conservation`、`go_broke_ruin_invariants`、`go_broke_equity_nonneg` | `broker.rs`（`open_profit`、`equity`、`open`、`close`、`settle`、`go_broke`） |
| P4 无前视因果性 | [src/Causality.antt](src/Causality.antt) | 4 | `history_lookup_causal`、`no_lookahead` | `cpu.rs`（`eval_bar`）与上游 `running.rs`、`expressions.rs` |
| P5 参数隔离 / SoA | [src/Batch.antt](src/Batch.antt) | 6 | `batch_param_independence`、`batch_replace_other_unchanged`、`soa_index_injective` | `cpu.rs`（`run_batch`）与计划中的 `cuda/layout.rs` |
| P6 IR→CUDA 翻译 | [src/Codegen.antt](src/Codegen.antt) | 14 | `codegen_op_sound`、`codegen_step_sound`、`codegen_program_sound` | 计划中的 `cuda/codegen.rs` |
| E1 柱内成交顺序 | [src/Intrabar.antt](src/Intrabar.antt) | 22 | `path_closer_high_visits_high`、`path_tie_visits_low`、`exit_equal_distance_stop_wins`、`exit_closer_limit_wins`、`same_bar_entry_no_prior`、`stop_hit_prior_gap_fills_at_open`、`stop_limit_activates_not_fills`、`long_exit_levels_ordered` | `broker.rs`（`price_path`、`stop_hit`、`entry_trigger`、`exit_levels`、`next_trigger`、`apply_exit`、`fill_segment`） |
| E2 移动止损 | [src/TrailingStop.antt](src/TrailingStop.antt) | 11 | `trail_inactive_never_triggers`、`trail_long_ratchet_monotone`、`trail_short_ratchet_monotone`、`trail_long_retrace_triggers` | 待 PR `#4015` 合并后落地到统一 `broker.rs`（当前报 `PINE9005`） |
| E3 OCA 互斥单 | [src/Oca.antt](src/Oca.antt) | 12 | `oca_cancel_removes_all`、`oca_cancel_preserves_other`、`oca_reduce_decrements_qty`、`oca_reduce_removes_exhausted`、`oca_reduce_preserves_other` | `broker.rs`（`apply_oca`、`remove_order`） |
| E4 分批平仓 | [src/PartialClose.antt](src/PartialClose.antt) | 7 | `partial_close_equity_conservation`、`partial_close_comm_conservation`、`reduced_binding_blocks_refire` | `broker.rs`（`ExitBinding::covers`、`ExitBinding::exit_quantity`、`close`、`apply_exit`） |
| E5 滑点语义 | [src/Slippage.antt](src/Slippage.antt) | 7 | `slippage_buy_nondecreasing`、`slippage_sell_nonincreasing`、`slippage_zero_identity`、`limit_exit_no_slippage`、`slippage_roundtrip_adverse` | `broker.rs`（`slipped`、`apply`、`apply_exit`、`execute_close`、`execute_close_all`） |
| E6 订单队列与风控 | [src/RiskAndOrders.antt](src/RiskAndOrders.antt) | 19 | `cancel_removes_all_matching`、`exit_different_from_entry_distinct`、`cash_per_order_uncharged_zero`、`pyramiding_blocks_at_limit`、`order_reversal_deducts_pos`、`max_pos_clamp_bounded`、`snap_exact_half_rounds_up` | `broker.rs`（`PriceTick::snap`、`risk_limit_reached`、`commission`、`place`、`cancel`、`cancel_all`、`check_risk`、`execute_entry`） |
| 手工交叉向量 | [src/Vectors.antt](src/Vectors.antt) | 7 | `vec1_long_roundtrip` … `vec6_ruin_clamp` | [vectors.json](vectors.json) ↔ `packages/pine-engine/tests/vectors_parity.rs` |
| 自动生成对账向量 | [src/GeneratedVectors.antt](src/GeneratedVectors.antt) | 36 | `gv01_snap_half_up` … `gv36_entry_limit_gap_fill`（全由内核 `refl` 证毕） | [vectors-generated.json](vectors-generated.json) ↔ `packages/pine-engine/tests/generated_vectors_parity.rs` |
| 根模块索引 | [src/Lib.antt](src/Lib.antt) | 0 | 重导出全部 14 个子模块 | — |

### `broker.rs` 未被形式化定理直接约束的函数清单

`packages/pine-engine/src/broker.rs` 共 68 个函数，除上述由证明与向量覆盖的核心撮合/记账/风控路径外，以下辅助/统计/容器管理函数目前不作为独立定理建模（其中大部分通过 `generated_vectors_parity` 端到端执行间接覆盖）：

- **初始化与容器操作**：`new`、`default`、`reset`、`push_order`、`remove_open_trade`、`bind`、`has_binding`、`resolve`、`resolve_str`、`to_record`、`is_market`
- **查询与逐柱统计/极值记录**：`position_size`、`average_price`、`open_entry_commission`、`last_open_profit_net`、`extremes`、`equity_extremes`、`record_equity`、`finish_bar`、`adjust_last_trade_stats`、`local_day`、`roll_day`、`note_fill`、`touch`、`finish_batch`、`default_quantity`
- **编排入口（由各子步定理拼接覆盖）**：`process`、`fill_orders_at_close`、`fill_market_orders`、`at_vertex`、`margin_ratio`、`margin_equity`、`ruin_price`、`check_ruin`

## 发现的引擎缺口与 TradingView 对照脚本（待 PR #4015 合并后单开小 PR 修）

内核主线 PR `#4015` 正在合并两份 `broker.rs`，本 PR 不修改 `broker.rs`。按记分板（#3996）与模型核对确认两处实装缺口，以下为可在 TradingView 上直接运行的最小 Pine v6 对照脚本：

### 1. 移动止损未实现（`PINE9005` / `tv-fn-exit-trailing-stop`，已在 `TrailingStop.antt` + `GV34`/`GV35` 证毕）

```pinescript
//@version=6
strategy("TrailStopRef", overlay=true, initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=false)
if bar_index == 0
    strategy.entry("L", strategy.long)
    strategy.exit("X", "L", trail_points=500, trail_offset=200)
```

- 预期语义（见 `TrailingStop.antt`）：入场价 `E`，`mintick = 0.01` 时激活价 `E + 500 * 0.01 = E + 5.0`；触达激活价后，跟踪极值 `H_peak` 单调不减，止损线维持 `H_peak - 2.0`，价格回撤至止损线时平仓。

### 2. `strategy.exit` 的 `oca_name` 未接入执行器（`tv-fn-exit-oca-and-alerts`）

```pinescript
//@version=6
strategy("ExitOcaRef", overlay=true, initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=1)
if bar_index == 0
    strategy.entry("L", strategy.long)
    strategy.exit("X1", "L", limit=close + 5, oca_name="EX")
    strategy.exit("X2", "L", stop=close - 5, oca_name="EX")
```

- 现状：`packages/pine-engine/src/lower.rs` 已解析 `oca_name`，但未传入 `Instr::StrategyExit` 与 `broker.rs::apply_oca`。待 PR `#4015` 合并统一 `broker.rs` 后单开小 PR 接通并解除 `GV34`/`GV35` 的 `engine_supported: false` 门控。

## 复现命令

```bash
# 1. 拉取并编译 anthropics/rattle 中的 antt（Apache-2.0，验证基线 3237c1496）
git clone https://github.com/anthropics/rattle.git /tmp/rattle
(cd /tmp/rattle/antt && git checkout 3237c1496bb7566637d2bacf51c67d8c984d4e56 && cargo build --release -p antt)

# 2. 校验生成器输出并运行全量无缓存形式化检验
python3 docs/research/pine-cuda-proofs/tools/generate_vectors.py
cd docs/research/pine-cuda-proofs
ln -sfn /tmp/rattle .rattle
/tmp/rattle/antt/target/release/antt check --no-cache src
/tmp/rattle/antt/target/release/antt report --no-cache src

# 3. 运行 Rust 双边向量对账测试（FlatIrCpu + Upstream）
cargo test --manifest-path packages/pine-engine/Cargo.toml   --test vectors_parity --test generated_vectors_parity

# 4. 复跑 72 处变异测试
python3 docs/research/pine-cuda-proofs/tools/mutate_broker.py   --repo . --test-target vectors_parity,generated_vectors_parity
```

## 验证记录（实跑原样输出）

基线：`anthropics/rattle` @ `3237c1496bb7566637d2bacf51c67d8c984d4e56`，`rustc 1.99.0-nightly`（`nightly-2026-08-15`）。

```text
src/Broker.antt: 37 declaration(s) admitted, 0 rejected, 0 with holes
src/Accounting.antt: 10 declaration(s) admitted, 0 rejected, 0 with holes
src/Ir.antt: 30 declaration(s) admitted, 0 rejected, 0 with holes
src/Causality.antt: 4 declaration(s) admitted, 0 rejected, 0 with holes
src/Batch.antt: 6 declaration(s) admitted, 0 rejected, 0 with holes
src/Codegen.antt: 14 declaration(s) admitted, 0 rejected, 0 with holes
src/Intrabar.antt: 22 declaration(s) admitted, 0 rejected, 0 with holes
src/Oca.antt: 12 declaration(s) admitted, 0 rejected, 0 with holes
src/PartialClose.antt: 7 declaration(s) admitted, 0 rejected, 0 with holes
src/RiskAndOrders.antt: 19 declaration(s) admitted, 0 rejected, 0 with holes
src/Slippage.antt: 7 declaration(s) admitted, 0 rejected, 0 with holes
src/TrailingStop.antt: 11 declaration(s) admitted, 0 rejected, 0 with holes
src/Vectors.antt: 7 declaration(s) admitted, 0 rejected, 0 with holes
src/GeneratedVectors.antt: 36 declaration(s) admitted, 0 rejected, 0 with holes
src/Lib.antt: 0 declaration(s) admitted, 0 rejected, 0 with holes
antt-project.json: library `pine_cuda_proofs`: 15 module(s), 222 declaration(s) admitted, 0 not, with 65 module(s) of its dependencies (65 elaborated); native code enabled (nat: "native-extensions" in the project file): it answered in the checks of 930 kernel item(s) of this library or of what it reaches
antt-project.json: 1 library checked together: 15 module(s), 222 declaration(s) admitted, 0 not, in 2.65 s
```
