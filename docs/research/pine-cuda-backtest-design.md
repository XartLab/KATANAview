# 一页大白话说明（先读这一页）

- **做了什么**：把现有的网页版 Pine 回测引擎拆成「脚本只编译一次、多组参数并行跑」的落地设计，先落地多核 CPU 原生执行器，再按最小步接上本机显卡加速，让参数地图和批量回测变快，同时保证与现有引擎逐笔一致。
- **得出哪几条结论**：
  1. 全链路只用 Rust 维护一份交易和撮合语义，不写第二套口子、不引入外部脚本语言。
  2. 显卡算出来的批量结果只当建议，用户在界面里点中哪一组参数，永远由 CPU 权威引擎重算完整成交与图表标记；没有显卡或驱动异常的电脑自动走 CPU，界面不弹任何提示。
  3. 交付按「一件事一个小 PR」推进：先合 CPU 多线程执行器（#3963），再做最小步显卡均线交叉对账（4320 根 K 线、729 组参数与 CPU 逐笔一致），再接入参数扫描入口并实测 729 组二次运行耗时，最后接前后两段拆分结果。
- **产品采纳哪几条**：
  - 采纳：纯 Rust 扁平指令表 + 多线程 CPU 批量执行器（已在 PR #3963 实现并核对逐笔一致）。
  - 采纳：显卡结果只作建议 + 抽样对账不符即整批退回 CPU + 选中参数交 CPU 重算。
  - 采纳：无显卡静默走 CPU，不把显卡做成需要用户安装、选择或查看的功能项。
  - 采纳：后续需要界面露出的能力一律使用 `XartLab/KatanaUI` 现成组件，不从零手写按钮、滑块、表格或图表。
- **产品不采纳哪几条及原因**：
  - **产品不采纳**任何把多阶段功能打包成单个大 PR 一次性合入的做法（原因：变动面过大难以逐项验收，改为一件事一个小 PR）。
  - **产品不采纳**任何在主界面新增独立研究面板、新增 GPU 开关/状态胶囊/徽章/灯条、改动 3D 参数地形默认形态、改动 TradingView 涨跌配色、删减已有动效样式或对图表价格做「少重绘」节流的做法（原因：违反产品负责人既定界面底线，本条线不做新界面）。

---

# Rust + CUDA 并行 Pine Script v6 回测引擎设计

- 作者: 2233admin
- 会话: KATANAview Rust CUDA Backtesting Engine
- 关联任务书：#3957（Rust + CUDA 回测：同一份 Pine 脚本一次铺几万组参数）
- 基线提交：`main` @ `d23690879315a1a20f0f498b9a0f3eb4800f601b`
- 参照协议：`XartLab/Praxis` `docs/ACCELERATOR_PROTOCOL.md`（加速器结果视为不可信建议，CPU 为最终裁判，抽样对账失败整批作废）
- 形式化验证工具：`anthropics/rattle` 中的 AnTT（Apache-2.0，仅用于离线规格与证明，不进入产品构建与依赖）

---

## 0. 总体架构与硬性约束

本设计把现有 Pine v6 解释器（[packages/pine-wasm/upstream](../../packages/pine-wasm/upstream/src/pine/mod.rs)）的编译产物 `CompiledProgram`（[program.rs](../../packages/pine-wasm/upstream/src/pine/compiler/program.rs) L334–351）作为唯一前端，降维（lowering）为扁平、固定状态、零动态分配的中间表示 `FlatProgram`，供三个层次共享：

1. **P（形式化验证层）**：在 `docs/research/pine-cuda-proofs/` 下用 AnTT 证明 6 条核心性质，并通过共享对账用例与 Rust 核心逐步比对。
2. **A（扁平 IR + Rust 原生多线程 CPU 执行器）**：独立 Rust 包 `packages/pine-engine`（许可证 `AGPL-3.0-only`，复用 `packages/pine-wasm` 上游编译器与撮合对照，依 [check-license.mjs](../../scripts/check-license.mjs) L25 所记 GPL-3.0 第 13 条兼容规则）。一份脚本编译一次，多组参数并行执行；同时充当 GPU 批计算的 CPU 裁判（arbiter）。
3. **B（运行时 CUDA 代码生成与 `cudarc` 执行器）**：从 `FlatProgram` 直接生成 CUDA C++ kernel 源码，通过 `cudarc` 动态加载 NVRTC 与驱动 API（无 CUDA 的机器正常编译启动并自动退回 CPU），按脚本内容哈希缓存 PTX，参数作为 kernel 入参传递，换参数不重编译。
4. **C（本机服务接口 + 前端无缝切换）**：沿用 [packages/data-engine](../../packages/data-engine/Cargo.toml) 的 N-API 原生包接法，前端仅替换 [sweep.ts](../../src/analysis/pine/sweep.ts) 背后的执行实现，保持可取消、逐格回传，CUDA → Rust CPU → 浏览器 WASM 三档自动调度。
5. **D（多维参数与滚动验证）**：支持 3 个及以上参数联合扫描与样本内选参 + 样本外验证（Walk-Forward）一次铺完。

> **硬件实测诚实声明**：当前设计与离线开发沙箱无 RTX 4070 Ti GPU 与 CUDA 运行时，文档中所有显存估算均为基于字节布局公式的静态推导，**不含任何虚构或估算的真机吞吐数字**；所有真机数字将在 B 阶段交付可直接运行的 CLI 命令，由目标机（RTX 4070 Ti 12 GB / CUDA 13.4 / Windows / 驱动 621）实测回填。

---

## 1. 中间表示（Flat IR）指令表

### 1.1 值表示与浮点/整数契约

现有引擎的值模型定义在 [value.rs](../../packages/pine-wasm/upstream/src/pine/runtime/value.rs) L24–35（`RuntimeValue`），其核心语义约束如下：

- **NA 语义**：`RuntimeValue::is_na()`（[value.rs](../../packages/pine-wasm/upstream/src/pine/runtime/value.rs) L58–60）把 `RuntimeValue::Na` 与 IEEE-754 `f64::NAN` 统一视为 `na`。在 Flat IR 中，所有数值寄存器采用 `f64`，并以规范化 quiet NaN（`0x7ff8_0000_0000_0000`）表示 `na`。
- **布尔值表示**：寄存器编码为 `0.0`（`false`）、`1.0`（`true`）、`NaN`（`na`）。与 [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L414–419 对齐：`na` 在逻辑运算与条件分支中按 `false` 处理（`Self::truth`），而在比较运算中任何含 `na` 的操作数均直接返回 `false`（[operators.rs](../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) L95–97）。
- **整数精确语义**：Pine 整数在 [operators.rs](../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) L53–67 使用 `i64` 回绕加减乘及防溢出取模（`y == 0 || (x == i64::MIN && y == -1) => Na`）。Flat IR 在编译期类型已知为纯整数且存在取模/大整数运算时使用独立 `i64` 寄存器槽（`IntReg`），普通 K 线指标与价格路径全部使用 `f64` 寄存器槽（`FloatReg`），确保 `bar_index`、`time` 及整数步长无精度损失。
- **浮点与 FMA 约束**：
  - NVRTC 编译强制关闭 FMA 融合（`--fmad=false`），CPU 与 GPU 均遵循 IEEE-754 binary64 最近偶数舍入。
  - `+`、`-`、`*`、`/`、`sqrt` 要求 CPU 与 GPU 逐位一致（0 ULP）。
  - 超越函数（`math.exp`、`math.log`、`math.log10`、`math.pow`、`math.sin`、`math.cos`、`math.tan`、`math.asin`、`math.acos`、`math.atan`）因 libm 与 CUDA device math 实现差异，允许 ≤ 4 ULP 偏差；该类脚本在 CPU 裁判抽样对账时仍以最终逐笔成交价格与盈亏一致为硬门禁，若微小 ULP 差异翻转分支导致成交不同，裁判按失败处理并整批回退 CPU。
- **价格最小变动价位对齐（`PriceTick::snap`）**：严格复刻 [mod.rs](../../packages/pine-wasm/upstream/src/pine/mod.rs) L32–56：按十进制 tick 缩放，容差 `tol = max(1e-6, |q| * 4 * f64::EPSILON)`，若 `tol >= 0.05` 则不吸附。`mintick` 推断复刻 [running.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/running.rs) L119–136（取最后 200 根 K 线 OHLC 最多 8 位小数）。

### 1.2 扁平指令集（`FlatOp`）

`FlatProgram` 由固定长度指令数组 `Vec<FlatOp>` 构成，单根 K 线从 `pc = 0` 执行到 `pc = ops.len()`，无堆分配、无递归调用、无哈希表查找。

| 类别 | 指令（`FlatOp`） | 操作数与语义 | 对应上游源码位置 |
|---|---|---|---|
| **常量与入参** | `LoadConstF64 { dst, val }` | 将编译期浮点/整型/布尔常量载入寄存器 | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L39–46 |
| | `LoadInput { dst, input_idx }` | 读取当前参数组第 `input_idx` 个标量参数（`input.int/float/bool/source`） | [call_routes.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_routes.rs) L249–260 |
| **行情与序列** | `LoadMarket { dst, field }` | 读取只读共享行情：`Open/High/Low/Close/Volume/Hl2/Hlc3/Ohlc4/Hlcc4/BarIndex/Time/TimeClose/Mintick/BarSeconds` | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L280–311, [market_values.rs](../../packages/pine-wasm/upstream/src/pine/builtins/market_values.rs) L1–90 |
| | `LoadTimePart { dst, part }` | 从 `bar.open_time`（UTC）提取 `year/month/dayofmonth/hour/minute/second/dayofweek/weekofyear` | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L285–286 |
| | `LoadMarketHist { dst, field, offset_reg }` | 读取 `open[k]` 等行情历史；负偏移报错（`PINE4006`），越界或 `na` 返回 `na` | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L422–458 |
| | `PushSeries { series_id, src }` | 将本根计算值写入固定容量环形历史槽 `series_id` | [running.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/running.rs) L320 |
| | `LoadSeriesHist { dst, series_id, offset_reg }` | 从环形历史槽读取前 `k` 根的值；`k == 0` 读当前值，越界返 `na` | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L456–460 |
| **持久变量** | `LoadVar { dst, var_id }` | 读取 `var` 持久槽（跨 K 线保持） | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) L167–172 |
| | `StoreVar { var_id, src }` | 写入 `var` 持久槽 | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) L170–172 |
| | `InitVarOnce { var_id, init_end_pc }` | 若 `var_init_mask[var_id]` 已置位则跳至 `init_end_pc`，否则执行初始化并置位 | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) L167–169 |
| **算术与比较** | `BinOp { dst, op, lhs, rhs }` | `Add/Sub/Mul/Div/Mod/Pow`；除 0 与模 0 返 `na`；任一操作数 `na` 返 `na` | [operators.rs](../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) L52–92 |
| | `IntBinOp { dst, op, lhs, rhs }` | 纯 `i64` 回绕 `Add/Sub/Mul` 与安全 `Mod` | [operators.rs](../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) L53–67 |
| | `CmpOp { dst, op, lhs, rhs }` | `Eq/Ne/Lt/Le/Gt/Ge`；任一 `na` 返 `false`（`0.0`） | [operators.rs](../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) L94–114 |
| | `UnaryOp { dst, op, src }` | `Neg`（`na -> na`）、`Not`（`!truth(src)`） | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L355–378 |
| | `Select { dst, cond, when_true, when_false }` | 无分支三元选择（两边均纯表达式时使用；含副作用或状态调用时降维为 `JumpIfFalse`） | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L57–72 |
| **标量与数学** | `IsNa { dst, src }` / `Nz { dst, src, repl }` | `na(x)` 与 `nz(x, y)`（`y` 缺省为 `0.0`） | [call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L35–36 |
| | `FixNan { dst, slot_id, src }` | 若 `src` 非 `na` 则更新持久槽并返回，否则返回上次非 `na` 值 | [call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L64 |
| | `Cast { dst, kind, src }` | `int(x)` / `float(x)` / `bool(x)` | [call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L37–39 |
| | `MathUnary { dst, func, src }` | `sqrt/abs/floor/ceil/round/sign/log/log10/exp/sin/cos/tan/asin/acos/atan/todegrees/toradians/round_to_mintick` | [math.rs](../../packages/pine-wasm/upstream/src/pine/builtins/math.rs) L7–104 |
| | `MathBinary { dst, func, a, b }` | `math.min/math.max/math.pow`（多参 `min/max/avg` 编译期展开为二元链） | [math.rs](../../packages/pine-wasm/upstream/src/pine/builtins/math.rs) L62, L89–101 |
| **控制流** | `Jump { target_pc }` | 无条件跳转（用于 `if/else`、`switch`、循环回边、`break`/`continue`） | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) L174–218 |
| | `JumpIfFalse { cond, target_pc }` | 若 `!truth(cond)` 则跳转（同时实现 `and`/`or` 短路求值） | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L396–420 |
| | `LoopBudgetTick` | 每次回边计数，防死循环（单根指令上限对齐引擎预算） | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) L73 |
| **内置指标（固定状态）** | `TaTr { dst, handle_na }` | 真实波幅；`handle_na == false` 时第 0 根严格返回 `na` | [market_values.rs](../../packages/pine-wasm/upstream/src/pine/builtins/market_values.rs) L41–43 |
| | `TaWindow { dst, kind, slot_id, src, len_reg, aux_reg }` | 定长环形缓冲窗口算子：`Sma/Wma/Stdev/Variance/Dev/Highest/Lowest/HighestBars/LowestBars/Change/Mom/Roc/Rising/Falling/Median/Range/Cmo/Cci/Swma/PercentRank/Linreg/MathSum/Wpr/Mfi/Vwma` | [ta/mod.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/mod.rs) L55–90, L124–160; [ta/call.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/call.rs) L27–46 |
| | `TaRecursive { dst, kind, slot_id, src, len_reg }` | O(1) 递推状态算子：`Ema/Rma/Rsi/Atr/Cum/BarsSince/Max/Min`（首窗按上游精确种子规则初始化，见 `SeededEma`） | [ta/mod.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/mod.rs) L28, L132–143 |
| | `TaCross { dst, kind, slot_id, a, b }` | `Cross/Crossover/Crossunder`（仅保存前一根 `(prev_a, prev_b)`） | [ta/mod.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/mod.rs) L69–71 |
| | `TaComposite { dst0, dst1, dst2, kind, slot_id, args... }` | 复合/多输出指标：`Macd(line,sig,hist)`、`Bb(mid,up,dn)`、`Kc(mid,up,dn)`、`Stoch`、`Sar`、`Supertrend(val,dir)`、`Dmi(+di,-di,adx)`、`PivotHigh/PivotLow` | [ta/mod.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/mod.rs) L27–51, L102–121; [call_routes.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_routes.rs) L113–129, L295–305 |
| **策略状态查询** | `ReadStrategyMetric { dst, metric }` | 读取 `position_size/position_avg_price/equity/netprofit/openprofit/initial_capital/closedtrades/opentrades/wintrades/losstrades/grossprofit/grossloss/max_drawdown/max_runup` | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L309–440 |
| | `DefaultEntryQty { dst, price_reg }` | 对应 `strategy.default_entry_qty(price)` | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L76–83 |
| **撮合与风控指令** | `PlaceEntry { kind, id_sym, is_long, qty, limit, stop, oca_sym, oca_kind }` | 对应 `strategy.entry` / `strategy.order`；订单 ID 与 OCA 名在编译期驻留为 `u16` 符号表索引 | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L491–536, [broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L599–650 |
| | `PlaceExit { id_sym, from_entry_sym, qty, qty_pct, profit_ticks, limit, loss_ticks, stop }` | 对应 `strategy.exit`（不含已报 `PINE9005` 的 trailing stop） | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L538–602, [broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L1298–1430 |
| | `PlaceClose { id_sym, qty, qty_pct }` / `PlaceCloseAll` | 对应 `strategy.close` / `strategy.close_all` | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L56–62, L604–619 |
| | `CancelOrder { id_sym }` / `CancelAll` | 对应 `strategy.cancel` / `strategy.cancel_all` | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L63–75 |
| | `SetRiskRule { rule_kind, val_reg, limit_type }` | 对应 6 个 `strategy.risk.*` 函数 | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L95–155 |

> **关键设计决定**：上游 `Broker` 中所有挂单与持仓按字符串 `id` / `from_entry` / `oca_name` 匹配。在 Flat IR 降维阶段，若脚本内所有订单 ID 与 OCA 名均为编译期可枚举字符串（覆盖全部 19 个内置 TradingView 策略及绝大多数实盘策略），将其驻留为静态字符串表 `id_sym: u16`（`0` 表示 `None`），从而彻底消除热循环与 GPU kernel 内的任何字符串分配与字节比较；若脚本动态拼接订单 ID（如 `str.tostring(bar_index)`），降维器直接判为「走 CPU」。

---

## 2. 每个交易与执行状态排布（SoA 布局与显存预算）

### 2.1 单根 K 线执行时序（严格复刻上游）

上游会话在一根历史 K 线上的执行顺序固定为四步（[running.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/running.rs) L268–330）：

1. **撮合旧挂单**：`broker.process(candle, bar_index, mintick)`（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L670–720）：
   - `roll_day` 换日重置日内成交计数与日内峰值，统计连续亏损日（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L675）。
   - 若已亏光（`ruin.is_some()`）或无持仓且无挂单则早退。
   - 开盘检查 `check_ruin(open)` → `touch(open)` → `fill_market_orders(open)` → `at_vertex(open)`（保证金强平 + 亏光）。
   - 沿 3 段盘中路径 `price_path`（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L746–753：`|open - high| < |open - low|` 走 `[O, H, L, C]`，否则 `[O, L, H, C]`）逐段执行 `fill_segment` 循环（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L725–743：按 `(distance, sequence)` 最小者优先触发，详见 `consider` L1351–1358），每段端点执行 `touch(end)` 与 `at_vertex(end)`。
   - `finish_batch()`（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L800–817）把本根新开仓位绑定到覆盖它们的 `Exit` 单，并记录 `last_close = Some(close)`。
2. **执行脚本指令流**：从 `pc = 0` 执行 `FlatProgram`（只读当前及之前 K 线和第 1 步后的 broker 状态），产生的新订单挂入挂单槽（按 `kind + id_sym` 替换同键挂单，见 [broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L599–650）。
3. **收盘撮合与风控收口**：`finish_strategy_bar(candle)`（[running.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/running.rs) L300）：
   - 若 `process_orders_on_close == true`，调用 `fill_orders_at_close`（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L755–769）。
   - 调用 `broker.finish_bar`（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L300–310）：先 `record_equity(bar.close)`，再 `check_risk`（[broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L537–594：`max_drawdown` / `max_cons_loss_days` → `Halt::Forever`；`max_intraday_loss` / `max_intraday_filled_orders` → `Halt::ForTheDay`）；若风控触发平仓则撤销旧权益点并按平仓后状态重记（见 [ADR 0066](../architecture/adr/0066-pine-margin-and-ruin.md) 第 11 条）。
4. **提交历史缓冲**：更新所有需要历史索引的 `Series` 环形槽。

### 2.2 共享只读数据与线程私有 SoA 状态排布

GPU 端按「1 线程 = 1 组参数」排布（`tid = blockIdx.x * blockDim.x + threadIdx.x`），所有数组按步长 `S = align_up(batch_size, 32)` 存储，使同一个 Warp 内 32 条线程访问同一字段时落在连续 256 字节缓存行上，实现完全合并访存（coalesced global memory access）。

#### (A) 所有参数组共享的只读行情数组（每批仅上传一次）

```text
BarsSoA (长度 B = bar_count，全局只读，可常驻 L2):
  open[B]:       f64    (8 B/bar)
  high[B]:       f64    (8 B/bar)
  low[B]:        f64    (8 B/bar)
  close[B]:      f64    (8 B/bar)
  volume[B]:     f64    (8 B/bar)
  open_time[B]:  i64    (8 B/bar)
  close_time[B]: i64    (8 B/bar)
  day_num[B]:    i64    (8 B/bar，按时区预计算，省去设备端时区查表)
  合计：64 bytes / bar（100,000 根 K 线仅占 6.4 MB）
```

#### (B) 每组参数的标量账户与风控状态（`BrokerScalarSoA`，每字段长度 `S`）

逐字段对应 [broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L180–209：

| 字段 | 类型 | 对应上游字段 | 字节/组 |
|---|---|---|---|
| `net_profit` | `f64` | `Broker::net_profit` (L184) | 8 |
| `gross_profit` / `gross_loss` | `2 × f64` | `closed_trades` 聚合统计 ([strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L422–437) | 16 |
| `peak_equity` / `trough_equity` / `max_dd` / `max_dd_pct` / `max_runup` / `max_runup_pct` | `6 × f64` | `Broker::extremes` (L189) | 48 |
| `last_close` / `mark` / `ruin_shortfall` | `3 × f64` | `Broker::last_close` (L190), `mark` (L203), `ruin.short` (L205) | 24 |
| `day_start_eq` / `day_peak_eq` / `day_last_eq` | `3 × f64` | `Day::{start_equity, peak_equity, last_equity}` (L83–85) | 24 |
| `day_number` | `i64` | `Day::number` (L82) | 8 |
| `risk_max_pos` / `risk_max_dd_val` / `risk_intraday_val` | `3 × f64` | `RiskRules` (L62–64) | 24 |
| `closed_count` / `win_count` / `loss_count` / `even_count` | `4 × u32` | `closed_trades` 计数 | 16 |
| `open_count` / `order_count` / `rejected_count` | `3 × u32` | `open_trades.len()`, `orders.len()`, `rejected.len()` | 12 |
| `next_seq` / `batch_start` / `next_entry_key` | `3 × u32` | `Broker::{next_sequence, batch_start, next_entry}` (L192–194) | 12 |
| `day_fills` / `cons_loss_days` / `ruin_bar` | `3 × u32` | `Day::fills` (L86), `consecutive_loss_days` (L198), `ruin.bar` | 12 |
| `risk_max_intraday_fills` / `risk_max_cons_loss_days` | `2 × u32` | `RiskRules` (L65–66) | 8 |
| `flags`（位掩码：`has_last_close`, `is_ruined`, `halt_state[2]`, `risk_dir[2]`, `risk_dd_type[2]`, `risk_intraday_type[2]`） | `u32` | `halt`, `ruin.is_some()`, `RiskRules` 枚举位 | 4 |
| **小计** | | | **216 bytes** |

> 扫描模式（Sweep）不需要在显存中保存每根 K 线的 `equity_curve: Vec<f64>` 和全量 `closed_trades: Vec<Trade>`：净盈亏、胜率、笔数、最大回撤（金额与百分比）、最大浮盈、亏光信息全部在线 O(1) 增量维护；仅当用户点击单个参数点时由现有权威引擎重算完整逐笔明细与权益曲线。

#### (C) 未平仓交易槽（`OpenTradesSoA`，固定上限 `MAX_OPEN = max(pyramiding, 1)`，默认最多支持 32 层金字塔）

逐字段对应 [strategy/mod.rs](../../packages/pine-wasm/upstream/src/pine/strategy/mod.rs) L64–82，索引为 `slot * S + tid`：

| 字段 | 类型 | 对应上游 `OpenTrade` 字段 | 字节/槽 |
|---|---|---|---|
| `entry_price` | `f64` | `entry_price` (L76) | 8 |
| `quantity` | `f64` | `quantity` (L72) | 8 |
| `initial_quantity` | `f64` | `initial_quantity` (L73) | 8 |
| `entry_commission` | `f64` | `entry_commission` (L77) | 8 |
| `highest_price` | `f64` | `highest_price` (L80) | 8 |
| `lowest_price` | `f64` | `lowest_price` (L81) | 8 |
| `entry_key` / `entry_seq` / `entry_bar` | `3 × u32` | `entry_key` (L65), `entry_sequence` (L67), `entry_bar` (L74) | 12 |
| `entry_id_sym` / `is_long` / `pad` | `u16 + u8 + u8` | `entry_id` (L66), `is_long` (L71) | 4 |
| **每未平仓槽小计** | | | **64 bytes** |

#### (D) 挂单槽（`OrdersSoA`，固定上限 `MAX_ORDERS` 由编译期静态分析脚本内去重后的 `(OrderKind, id_sym)` 个数决定，上限 16）

逐字段对应 [broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) L106–128，索引为 `slot * S + tid`：

| 字段 | 类型 | 对应上游 `Order` 字段 | 字节/槽 |
|---|---|---|---|
| `quantity` / `qty_percent` / `limit` / `stop` / `profit_ticks` / `loss_ticks` | `6 × f64`（`NaN` 表示 `None`） | L110–117 | 48 |
| `sequence` / `entry_key` | `2 × u32` | L118–119 | 8 |
| `binding_mask` / `reduced_mask` | `2 × u32`（位图替代 `Vec<Binding>`，覆盖 ≤ 32 层未平仓） | `bindings: Vec<Binding>` (L120, L140–148) | 8 |
| `id_sym` / `from_entry_sym` / `oca_sym` | `3 × u16` | L108, L115, L127 | 6 |
| `kind_and_flags`（`OrderKind[3]`, `is_long[1]`, `oca_kind[2]`） | `u16` | L107, L109, L127 | 2 |
| **每挂单槽小计** | | | **72 bytes** |

> 若 `pyramiding > 32` 或脚本内独立挂单键超过 16，降维器不截断、不放宽，直接回退 CPU 路径并给出原因。

#### (E) 指标与变量状态槽（`ScriptStateSoA`）

- **标量 `var` / `FixNan` / 递推 TA 槽**：按脚本静态计数 `N_scalar` 分配 `N_scalar * 8 * S` 字节（纯 `f64`，典型双均线策略仅 4–8 个槽，32–64 bytes/组）。
- **窗口型 TA / `Series[]` 环形缓冲**：
  - 若窗口长度来自输入参数，编译期取本批参数扫描范围的 `max_len`（例：快慢均线最长 200），按 `(max_len + 1) * 8 * S` 分配环形槽；
  - 对纯 `ta.sma` / `ta.ema` / `ta.rma` / `ta.wma` 等可 O(1) 递推或前缀和的算子，若输入源直接是共享行情（如 `close`、`hl2`、`ta.tr`），窗口读取直接回溯只读 `BarsSoA[bar - k]`，**零每线程环形缓冲开销**！
- **结果输出数组（`SweepResultSoA`）**：每组回传 `net_profit, gross_profit, gross_loss, max_drawdown, max_drawdown_pct, max_runup, total_trades, win_trades, loss_trades, open_trades, ruined_bar, final_equity`（固定 96 bytes/组）。

### 2.3 显存预算与自动分批公式

单组参数占用字节数由编译期精确算出：

```text
bytes_per_param = 216
                + 64 * max_open_slots
                + 72 * max_order_slots
                + 8  * num_scalar_slots
                + 8  * sum_ring_capacities
                + 96 (output)
```

- **示例推算（静态公式推算，非实测值）**：典型双均线策略（`pyramiding = 1` → `max_open = 1`，`max_orders = 4`，`num_scalar = 8`，`sum_rings = 0` 因为 EMA/SMA 直接读共享 `close`）单组仅需 `216 + 64 + 288 + 64 + 96 = 728 bytes`。10,000 组参数的状态总计约 `7.28 MB`，加 100,000 根 K 线 `6.4 MB`，总显存需求约 `13.7 MB`，远低于 RTX 4070 Ti 的 12 GB 显存；即使含 4 个长度 500 窗口环形缓冲的重指标策略（约 `16.7 KB/组`），10,000 组也仅约 `167 MB`。
- **显存不足自动分批**：启动前通过 CUDA 驱动 API 查询 `free_vram`（预留 20% 给驱动上下文与碎片），计算：
  ```text
  avail = floor(free_vram * 0.80) - bars_bytes - kernel_overhead
  batch_size = clamp(floor(avail / bytes_per_param), 1, total_params)
  ```
  按 `batch_size` 切片循环下发，每批完成立即流式回传并支持中途取消；若连 `batch_size == 1` 都不足，显式返回 `GpuOutOfMemory` 并自动回退 CPU，绝不卡死。

---

## 3. Pine 语法翻译、剥离与 CPU 回退矩阵

所有判断以现有编译器与路由表为唯一依据（[ast.rs](../../packages/pine-wasm/upstream/src/pine/syntax/ast.rs)、[call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L34–139、[strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L15–30）。

### 3.1 完整分级矩阵

| Pine 语法 / 内置家族 | 上游源码依据 | 处理策略 | 说明与回退原因 |
|---|---|---|---|
| `strategy()` 声明与全部编译期设置（`initial_capital`, `default_qty_*`, `commission_*`, `slippage`, `pyramiding`, `margin_long/short`, `process_orders_on_close`） | [program.rs](../../packages/pine-wasm/upstream/src/pine/compiler/program.rs) L104, [strategy/mod.rs](../../packages/pine-wasm/upstream/src/pine/strategy/mod.rs) L23–41 | **直接翻译** | 直接复用上游编译好的 `StrategySettings` |
| `input.int/float/bool/source/string`（用于策略参数或固定选项） | [program.rs](../../packages/pine-wasm/upstream/src/pine/compiler/program.rs) L27–70 | **直接翻译** | 数值/布尔/source 映为 `LoadInput`；字符串选项若仅用于静态分支（如 `maType == "EMA"`）在常量传播中折叠 |
| 标量变量声明 `=`、`var`、赋值 `:=`、`+=/-=/*=/=/%=`、元组解构 `[a, b] = ...` | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) L167–210 | **直接翻译** | 块作用域遮蔽在降维期做静态词法重命名（α-renaming），消除运行时 `Shadowed` 栈 |
| `if / else`、`switch`、三元 `?:`、`for i = a to b by s`、`while`、`break/continue` | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) L174–218 | **直接翻译** | 降维为 `Jump`/`JumpIfFalse` + `LoopBudgetTick` |
| 非递归用户自定义函数（UDF）与无引用类型方法 | [program.rs](../../packages/pine-wasm/upstream/src/pine/compiler/program.rs) L344 | **编译期内联后翻译** | 按 `CompiledProgram::resolutions` 在降维期静态内联，每个调用点分配独立 TA 状态槽，与上游 `site_key` 语义一致 |
| 行情变量 `open/high/low/close/volume/hl2/hlc3/ohlc4/hlcc4/bar_index/time/time_close/syminfo.mintick/year..weekofyear` 与历史引用 `expr[n]` | [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) L280–353, L422–458 | **直接翻译** | 常量/有界偏移映为共享 `BarsSoA` 或 `Series` 环形槽；动态无界偏移回退 CPU |
| 算术/比较/逻辑运算符、`na`、`nz`、`fixnan`、`int/float/bool` 强转、`math.*`（除 `math.random`） | [operators.rs](../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) L8–114, [math.rs](../../packages/pine-wasm/upstream/src/pine/builtins/math.rs) L26–51 | **直接翻译** | 严格保留除零→`na`、含 `na` 比较→`false`、`and/or` 短路 |
| 核心 `ta.*`（`sma/ema/rma/wma/stdev/variance/dev/highest/lowest/highestbars/lowestbars/change/mom/roc/rising/falling/rsi/atr/tr/macd/bb/kc/stoch/sar/supertrend/cross/crossover/crossunder/pivothigh/pivotlow/barssince/cum/dmi/cci/cmo/swma/wpr/mfi/vwma/linreg/max/min/math.sum`） | [ta/mod.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/mod.rs) L55–90, [call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L61–77, [ta/call.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/call.rs) L27–46 | **直接翻译** | 覆盖全部 19 个内置 TradingView 策略（[tv-strategies.ts](../../src/analysis/pine/tv-strategies.ts)） |
| 交易与风控调用：`strategy.entry/order/exit/close/close_all/cancel/cancel_all/default_entry_qty`、`strategy.risk.*`、聚合账户属性（`position_size/position_avg_price/equity/netprofit/openprofit/...`） | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L15–30, L389–440 | **直接翻译** | ID 静态可驻留且无 trailing stop；动态拼接 ID 回退 CPU |
| **纯视觉/画图/告警/日志语句**：`plot`、`hline`、`plotshape`、`plotchar`、`plotcandle`、`fill`、`bgcolor`、`barcolor`、`alert`、`alertcondition`、`log.*`、`color.*` | [outputs/visuals.rs](../../packages/pine-wasm/upstream/src/pine/outputs/visuals.rs) L1–60, [call_routes.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_routes.rs) L177–199, L214–246 | **静态剥离（Dead Visual Stripping）** | 仅当参数表达式无状态副作用（不改 `var`、不调 `strategy.*`）时整条移除；若参数内嵌有状态 `ta.*` 且该值被后续交易逻辑引用（极罕见），保留子表达式求值仅丢弃绘图动作 |
| **画图对象句柄**：`line.*`、`label.*`、`box.*`、`table.*`、`polyline.*`、`linefill.*` | [outputs/drawings/mod.rs](../../packages/pine-wasm/upstream/src/pine/outputs/drawings/mod.rs) | **可证明死代码则剥离，否则回退 CPU** | 若句柄从未流入交易判断（例如 `line.get_price` 未被读回）则剥离；若读回画图对象属性驱动下单，明确报「脚本使用画图对象状态驱动交易，走 CPU」 |
| **动态集合与堆对象**：`array.*`、`map.*`、`matrix.*`、用户 `type`（UDT）、`for ... in` 集合遍历 | [value.rs](../../packages/pine-wasm/upstream/src/pine/runtime/value.rs) L5–21, [call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L92–94 | **明确回退 CPU** | 报 `FallbackReason::CollectionOrObject(name)` |
| **动态字符串操作**：`str.*`、字符串拼接 `+`（非死日志/绘图参数内） | [operators.rs](../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) L11–13, [call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L95–103 | **明确回退 CPU** | 死绘图/告警参数中的 `str.tostring` 随语句一并剥离；影响交易逻辑的字符串操作报 `FallbackReason::DynamicString` |
| **跨标的/跨周期/足迹请求**：`request.security`、`request.footprint` 等 | [call_binding/mod.rs](../../packages/pine-wasm/upstream/src/pine/runtime/call_binding/mod.rs) L80 | **明确回退 CPU** | 报 `FallbackReason::ExternalRequest(name)` |
| **逐笔历史查询**：`strategy.closedtrades.<prop>(n)`、`strategy.opentrades.<prop>(n)` | [strategy/builtins.rs](../../packages/pine-wasm/upstream/src/pine/strategy/builtins.rs) L158–277 | **明确回退 CPU** | 扫描模式不保留全量 `closed_trades` 历史表，报 `FallbackReason::TradeHistoryQuery(name)` |
| **其他未覆盖项**：`varip`、`math.random`、递归函数、超大容量 `pyramiding > 32`、动态无界 `ta` 长度、`ta.pivot_point_levels`、`ta.mode`、`ta.rci`、`ta.alma`、`ta.percentile_*`、`ta.valuewhen`、`ta.correlation`、`ta.vwap`、`runtime.error` | [ta/call.rs](../../packages/pine-wasm/upstream/src/pine/builtins/ta/call.rs) L28–44 | **明确回退 CPU** | 不硬翻、不静默降精度，返回结构化原因码 `FallbackReason` |

### 3.2 内置 19 个 TradingView 策略覆盖核查

经静态扫描 [tv-strategies.ts](../../src/analysis/pine/tv-strategies.ts) 全部 19 个内置策略，其调用集合仅为：
`ta.atr`, `ta.crossover`, `ta.crossunder`, `ta.ema`, `ta.highest`, `ta.lowest`, `ta.macd`, `ta.mom`, `ta.pivothigh`, `ta.pivotlow`, `ta.rsi`, `ta.sar`, `ta.sma`, `ta.stdev`, `ta.stoch`, `ta.supertrend`, `ta.tr` 与 `strategy.entry/exit/cancel/risk.allow_entry_in/risk.max_intraday_filled_orders/risk.max_intraday_loss/position_size/position_avg_price`。**19/19 全部落在直接翻译子集内**，无需回退 CPU。

---

## 4. 形式化验证方案（AnTT）与 Rust 函数映射

### 4.1 独立目录与信任边界（TCB）

- 证明文件与独立对账测试向量存放在 `docs/research/pine-cuda-proofs/`（独立目录，**不纳入 `Cargo.toml` 或 `package.json` 构建依赖**）。
- 验证工具为 [anthropics/rattle](https://github.com/anthropics/rattle) 中的 `antt` 检查器（Apache-2.0），验收命令为 `antt check --no-cache src`，要求 **0 `sorry` / 0 洞 / 0 未声明公理**；若遇 AnTT 表达力或工具链阻塞，如实记录卡点，不用增加测试替代证明。
- **显式信任边界（无法且不在 AnTT 层证明的部分）**：
  1. IEEE-754 binary64 浮点运算舍入行为（AnTT 模型在定点/有理数/整数缩放价位上证明代数与状态机不变量，避免在依赖类型中形式化整套 IEEE-754 硬件浮点标准）；
  2. NVRTC 编译器（CUDA C++ → PTX）、NVIDIA 驱动（PTX → SASS）与 GPU 硬件执行；
  3. 上述信任边界全部由第 5 节的 **Praxis CPU 裁判抽样对账** 兜底——任何浮点边界翻转或编译器/驱动异常均被裁定作废并退回权威 CPU。

### 4.2 六条待证性质与 Rust 函数一一映射

| 编号 | 待证性质（AnTT 定理） | 数学/逻辑陈述 | 对应上游参考函数（`packages/pine-wasm/upstream`） | 对应新引擎 Rust 函数（`packages/pine-engine`） |
|---|---|---|---|---|
| **P1** | **IR 单步语义确定性与类型保持** (`ir_step_deterministic`, `ir_step_bounds`) | 给定良构 `FlatProgram` 与合法寄存器状态，单步转移 `step_ir(prog, st) -> st'` 唯一确定、PC 不越界、寄存器读写不越界、零未初始化读 | [statements.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/statements.rs) `run_statement_unscoped` (L161–220), [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) `eval` (L32–130) | `ir::exec::step_op` / `ir::exec::exec_bar` |
| **P2** | **撮合单步核心语义** (`broker_step_order_lifecycle`) | 单步撮合满足：(a) `place` 仅替换同 `(kind, id)` 挂单；(b) `reach`/`stop_hit`/`consider` 选出最小 `(distance, sequence)` 触发器；(c) 手续费非负且在平仓结算；(d) 反手先平反向再检保证金开新仓；(e) 保证金不足拒绝入场或按 4× 截断公式从最老持仓强平；(f) 亏光后不再新增开仓 | [broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) `place` (L599–650), `process` (L670–720), `execute_entry` (L862–969), `open` (L972–1011), `close`/`settle` (L1099–1192), `can_afford` (L354–381), `margin_call` (L386–420), `check_ruin`/`go_broke` (L443–478), `consider`/`reach`/`stop_hit` (L1351–1384) | `broker::step_place`, `broker::step_segment`, `broker::execute_entry`, `broker::settle_close`, `broker::margin_call`, `broker::check_ruin` |
| **P3** | **账目守恒不变量** (`accounting_conservation`, `ruin_floor`) | 对任意合法单步序列，在每个结算点均有：`equity(p) = initial_capital + realized_net_profit + open_profit(p) - open_entry_commission`，且 `realized_net_profit = Σ closed_trade.profit`，且亏光夹紧后 `net_profit ≥ -initial_capital` | [broker.rs](../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs) `open_profit` (L276–284), `equity` (L286–289), `settle` (L1140–1192), `go_broke` (L455–478); [ADR 0066](../architecture/adr/0066-pine-margin-and-ruin.md) 第 6、11 条 | `broker::equity_at`, `broker::settle_close`, `broker::go_broke` |
| **P4** | **无未来函数 / 因果性** (`no_lookahead`) | 对任意两段行情 `bars_1`, `bars_2`，若对所有 `0 ≤ k ≤ n` 有 `bars_1[k] == bars_2[k]`，则第 `n` 根结束时的全部寄存器、指标状态与撮合状态完全一致（仅依赖 `0..=n`） | [running.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/running.rs) `replay_history` (L67–90), [expressions.rs](../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) `eval_history` (L422–458, 禁止负偏移 `PINE4006`) | `ir::exec::run_bars`, `ir::exec::load_market_hist` |
| **P5** | **参数组间无干扰** (`batch_param_independence`) | 在批量执行 `run_batch(prog, bars, params)` 中，将任意其他槽位 `j ≠ i` 的参数替换为任意合法值 `params'[j]`，槽位 `i` 在每根 K 线上的状态与最终输出严格不变（SoA 索引 `slot * S + tid` 单射不混叠） | 批执行新引入性质（对应单实例隔离语义） | `exec::cpu::run_batch`, `cuda::layout::soa_index` |
| **P6** | **IR → CUDA 翻译语义保持** (`codegen_soundness`) | 对 `FlatOp` 核心指令子集，抽象翻译函数 `emit_cuda(op)` 产出的内核表达式片段在核心语义模型 `eval_cuda_stmt` 下产生的下一状态与 `step_ir(op)` 逐字段等价 | 新引入翻译层 | `cuda::codegen::emit_op` |

### 4.3 模型与 Rust 代码的跨实现一致性

为防止「证明模型与 Rust 实现漂移」，P 与 A 共享一份确定性对账用例集（覆盖普通开平、限价/止损触发、同 K 线多触发距离排序、反手、手续费、滑点、保证金拒绝、4× 强平与亏光夹紧）：AnTT 侧可执行规范与 Rust `packages/pine-engine` 及上游 `packages/pine-wasm` 三方逐根输出状态摘要，要求全量一致。

---

## 5. CPU 裁判协议、原生接口与多维扫描

### 5.1 Praxis 加速器协议落地（对照 `XartLab/Praxis` `docs/ACCELERATOR_PROTOCOL.md`）

1. **只作建议**：CUDA 批次与扁平 IR 批处理只输出参数地形的汇总格（净盈亏、笔数、最大回撤等）。用户在界面选中任意参数点时，永远交给现有 `packages/pine-wasm` 权威引擎重算完整逐笔成交与图表标记。
2. **每批抽样对账（Fail-Closed）**：每批 GPU 结果返回后，确定性抽取 `k = min(batch_size, max(8, ceil(sqrt(batch_size))))` 组（固定包含第 0 组、最后一组、净盈亏最高组、最大回撤最深组及确定性哈希样本），在 Rust CPU 执行器上独立重跑。
3. **不符即整批作废**：若任一样本的净盈亏、闭仓笔数、最大回撤或亏光 K 线号超出容差（纯算术脚本 0 差异；含超越函数脚本按逐笔成交笔数与价位严格一致、盈亏相对误差 `< 1e-9`），立即丢弃整批 GPU 结果，回退 Rust CPU 重算，并向上层返回精确诊断：
   `ArbiterMismatch { param_idx, bar_idx, gpu_value, cpu_value }`（通过在 CPU 上定位首个状态分歧的 `bar_idx`）。

### 5.2 三档自动调度与 `sweep.ts` 接口保持

- 前端 [sweep.ts](../../src/analysis/pine/sweep.ts) 保持现有输入输出类型与流式回调契约，新增后端路由顺序：**本机 CUDA（若动态加载成功且脚本可翻译）→ 本机 Rust 多线程 CPU（可翻译走 `FlatProgram`，不可翻译走原生多核 `Session` 并行）→ 浏览器 WASM（无本机服务时兜底）**，全自动切换不弹窗让用户选。
- 取消令牌（`AbortSignal` / Rust `AtomicBool`）在每批与每根检查点响应，保证中途取消立即停止并释放显存。

### 5.3 D 阶段：三参数以上与滚动验证

- 扫描规格从固定 2 维网格扩展为通用 `N` 维参数轴（支持笛卡尔积或采样预算上限），统一打平为一维 `param_sets` 交由同一批执行引擎。
- 滚动验证（Walk-Forward）：输入 `train_bars`、`test_bars`、`step_bars` 与目标指标，在一次调用内先并行跑完所有折叠的样本内窗口选出每折最优参数，再在紧接的样本外窗口上单次核验并拼接样本外净值与保留率（IS → OOS retention），彻底避免跨进程反复上传 K 线与重复编译。

---

## 6. 附带核查：`tv-strategies.test.ts`「波动扩张收盘（长 2、倍数 1）」红测根因

### 6.1 实测复现与取证结论

针对 [tv-strategies.test.ts](../../src/analysis/pine/tv-strategies.test.ts) 中 `tv-volty-expan-close`（「波动扩张收盘（长 2、倍数 1）」第一笔成交缺失）的排查，直接在沙箱内分别运行了：
1. 原生 Rust `katana_pine_wasm::run_json`（基于 `main` @ `d236908` 编译）；
2. 已提交的二进制产物 [packages/pine-wasm/wasm/pine.wasm](../../packages/pine-wasm/wasm/pine.wasm)（2,015,300 字节，通过独立 `wasmi` 解释器直接执行导出的 `run` 函数）。

**结论：既不是 Windows 平台问题，也不是撮合引擎 bug，也不是 `pine.wasm` 产物过期；而是 PR #3754 修复 `ta.tr` 第 0 根语义后的旧测试夹具过期问题，且最新 `main`（`d236908` / PR #3958）已更新测试夹具，两侧当前完全通过。**

### 6.2 精确时间线与逐根演算

1. **上游引擎修复**：提交 `cd32b67`（PR #3754，合入 `60e7b90`）修正了 [market_values.rs](../../packages/pine-wasm/upstream/src/pine/builtins/market_values.rs) L41–43，使 `ta.tr`（默认 `handle_na = false`）在第 0 根 K 线因没有前收盘价而返回 `RuntimeValue::Na`（与 Pine v6 官方手册一致），不再返回 `high - low = 1.0`。随后的提交 `d1b4bdc` 与 `315fb02`（PR #3885）已用该修复重新构建并提交了 `packages/pine-wasm/wasm/pine.wasm`（实测 `wasmi` 执行 `ta.tr` 输出 `[null, 1.0, 1.0]`，`ta.sma(ta.tr, 2)` 输出 `[null, null, 1.0]`）。
2. **旧夹具为何「第一笔成交没出来」**：在 `d236908` 之前，该测试喂入 4 根 K 线 `fromCloses([10, 10, 12, 12])` 并断言 `entryBar: 2, entryPrice: 11`。按修复后的 `ta.tr`：
   - Bar 0（O/H/L/C = 10/10.5/9.5/10）：`ta.tr = na`，`atrs = ta.sma(ta.tr, 2) = na` → 不挂单；
   - Bar 1（10/10.5/9.5/10）：`ta.tr = 1.0`，窗口含 `na` 故 `atrs = na` → 不挂单；
   - Bar 2（O/H/L/C = 10/12.5/9.5/12，按 `fromCloses` 规则开盘取前收 10、高低外扩 0.5）：`ta.tr = max(12.5-9.5, |12.5-10|, |9.5-10|) = 3.0`，`atrs = ta.sma(ta.tr, 2) = (1.0 + 3.0) / 2 = 2.0`，多空突破止损分别挂在 `12 + 2.0 = 14.0` 与 `12 - 2.0 = 10.0`；
   - Bar 3（12/12.5/11.5/12）：盘中最高 12.5、最低 11.5 均未触及两档突破止损价 → `trades = []`（第一笔成交不出现），无论在 Windows 还是 Linux、原生 Rust 还是 `pine.wasm` 上结果完全一致。
3. **当前 `main`（`d236908`）验证结果**：PR #3958 已将 [tv-strategies.test.ts](../../src/analysis/pine/tv-strategies.test.ts) L397–407 更新为 5 根 K 线 `fromCloses([10, 10, 10, 12, 12])`，断言 `entryBar: 3, entryPrice: 11`。在原生 Rust 与 `wasmi` 运行 `pine.wasm` 两侧均得到逐字段一致的成交：
   `entry_id = "VltClsLE"`, `long = true`, `entry_bar = 3`, `entry_price = 11.0`, `entry_point = [2, 11.0]`, `exit_bar = null`, `profit = 1.0`。若 Windows 本机仍红，请先 `git pull` 至 `d236908` 或更高版本，确认未停留在旧测试提交上。

---

## 7. 交付拆分与下一步执行计划

按 #3957 约定分五个可独立合入的小 PR 推进（当前先交本设计 PR，随即并行启动 P 与 A）：

1. **设计 PR（本文档）**：`docs/research/pine-cuda-backtest-design.md`。
2. **PR P（AnTT 形式化证明）**：`docs/research/pine-cuda-proofs/`，6 条性质全部通过 `antt check --no-cache src` + 共享对账向量。
3. **PR A（Flat IR + Rust 多线程 CPU 执行器）**：`packages/pine-engine/`，编译一次跑多组，全量对账 19 个 TV 策略与 1,000 随机策略 × 100 组参数。
4. **PR B（NVRTC CUDA 生成 + `cudarc` + Praxis 裁判）**：`packages/pine-engine/` 增补 GPU 后端、自动分批与 Windows RTX 4070 Ti 可直接运行的基准 CLI。
5. **PR C & D（本机服务绑定 + `sweep.ts` 三档接入 + 多维/滚动验证）**：拉取最新 `main` 后接通本机服务与前端。
