# @katanaview/pine-wasm

Pine Script v6 引擎，编成 WebAssembly。传脚本和 K 线，回诊断或输出（plot 的值、策略的成交）。在本机算，不联网、不读文件。

## 来历与许可证

引擎是 [degenview/degenview](https://github.com/degenview/degenview) 的 Rust 实现，`GPL-3.0-only`，取自提交 `9bd9a892be`（2026-12-31，`v0.6.0-rc.64`）。
这个包整个是 `GPL-3.0-only`（[LICENSE](LICENSE) 是上游的全文）；GPL-3.0 第 13 条允许它和仓库其余的 AGPL-3.0 部分合在一起用。
它不进 MIT 的包（`@katana-ui/*`、`widget-sdk`）。用户 2026-11-19 定用它（#2151）。

`upstream/` 按上游的 workspace 目录结构保留源码：

| 搬了 | 上游路径 |
| --- | --- |
| Pine 引擎 crate（`degenview-pine`）：词法、语法、编译器、解释器、内置函数、`strategy.*` 撮合与绩效报告、调试器、性能分析器、成交量足迹 | `crates/pine/`（不含 `corpus/`） |
| K 线与合成图 crate（`degenview-bars`） | `crates/bars/` |
| 市场基础类型、盘口与时间桶 crate（`degenview-market-core`） | `crates/market-core/` |
| 告警基础类型 crate（`degenview-alert-core`） | `crates/alert-core/` |
| 数字格式 | `src/format.rs` |
| 自带的 22 个 Pine 指标（一目均衡、MACD、RSI、VWAP、随机指标、副图品种…，上游原创，GPL-3.0-only） | `src/model/pine/bundled/` |
| 时段统计：缺口回补率、前日高低突破率、星期几的表现，带样本数 | `src/model/session_stats/` |
| 编辑器的符号解析（跳转定义、改名） | `src/pine_studio/editor/symbols.rs` |

没搬：

- `crates/pine/src/corpus/`：它的回归语料是社区脚本，是别人的作品。
- 上游的界面（egui）、存储、行情服务、Pine Studio。上游 `crates/pine/` 的全部单元测试已接入 `.github/workflows/pine-rust.yml` 门禁。

## 本地改动

对着上游升级时重做这几处，别的保持原样：

- `upstream/crates/pine/src/debug/expression.rs`：`CALL_SITE_BASE` 原来是 `1 << 40`（`usize`），32 位的 wasm 上溢出编不过，改成按指针宽度取 40 或 30。
- `request.security` 读其他品种时按宿主给的收盘时刻（`Kline.close_time`）判断一根收没收盘（`runtime/security_call.rs` 的 `serve_foreign`）。上游按开盘时间所在日历格子的结束判断，不在 UTC 零点开的日线会提前一段时间被看到。
- `request.security_lower_tf` 同周期读别的品种时用那个品种的 K 线（`security_call.rs`）：上游拿图上这根顶。
- 一根的收盘时刻，月线按月历（`time/bucket.rs` 的 `bar_close`，`security_call.rs`、`time_close` 都走它）：一个月记作 30 天直接相加，二月会读到三月头几天，三月合不出当季的值。
- `request.security` 读其他品种时按（品种, 周期）分开缓存（`security_call.rs` 的 `request_key` 与 `serve_intrabars`）：循环里换品种不共用一份。
- 保证金与亏光（#3254 的 Pine 一路，规则与出处见 `docs/architecture/adr/0066-pine-margin-and-ruin.md`）：在 `upstream/crates/pine/src/strategy/broker/` 与 `strategy/mod.rs` 保留入场保证金检查、Margin call 强平（上游原生 `margin.rs` 加上 `"Margin call"` `exit_id` 导出兼容）、权益到 0 就停（`ruin`）及拒单日志（`rejected`）；`compiler/mod.rs` 读取 `margin_long` / `margin_short` 并在编译期折叠 `strategy()` 声明参数，算不出的给 `PINE7010` 警告。`strategy.margin_liquidation_price` 与报告里的 `margin_liquidation_price` 已随上游接通。
- `compiler/mod.rs` 把 `max_lines_count`、`max_labels_count`、`max_boxes_count` 压到 500，`max_polylines_count` 压到 100（[TradingView 的上限](https://www.tradingview.com/pine-script-docs/writing/limitations/)）：上游照收任意大的数。
- `upstream/crates/pine/src/debug/mod.rs`：`Resume`、`DebugControl`、`DebugOptions`、`Debugger`、`Stop`、`StopView`、`DebugExpression` 保持公开导出，给 `src/debug.rs` 用。
- 时钟：上游 `degenview-pine` 的 `profile/clock.rs` 在 `wasm32` 目标上改为调用宿主注入的 `katana.now_ms` / `katana.epoch_ms`（见 `src/index.ts`），原生目标继续走 `std::time`。
- `ta.*` 的具名参数按 [Pine v6 形参名](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.cmo) 绑定，首个输入序列兼容 `series` 和 `source`，`ta.stoch` 的 `high`、`low` 也接受 `peak`、`valley`。内置函数收到不认识的具名参数按上游最新实现编译报错 `PINE3077` 并指到源码行。
- [MACD 的三个长度](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.macd) 都要求 `simple int`。`check/type_checker.rs` 保留 `var` 未重赋值时的 `simple` 限定符追踪，自定义函数转传时若运行时长度变化则停止并报告参数名。
- `strategy.intents` 与 `broker/targets.rs`（原提交 `315fb025`）：保留最后一根收盘新发委托 `intents` 与单步目标仓位推演 `targets()`。
- **用户脚本的历史成交可能变化（上游 `9bd9a892be` 实测 TradingView 对齐）。** 2026-12 上游对照真实 TradingView 引擎完成了四项撮合与取整修正，本次同步采用上游经 TradingView 实证的实现并取消此前基于旧版 `7e9e0de` 的本地估算补丁：
  1. `math.round_to_mintick`（`round_to_tick`）：正负半跳均**远离零**进位（`1.005 -> 1.01`、`-1.005 -> -1.01`），浮点平局容差 `1e-10`（此前本地 `PriceTick::snap` 为向正无穷进位且容差 `1e-6`）。
  2. 撮合挂单按跳取整（`on_tick`）：买止损 / 卖限价**向上**取跳，卖止损 / 买限价**向下**取跳，K 线 OHLC 就近取跳。
  3. `strategy.exit`（`exits.rs`）：默认按 `FIFO` 平最早的入场批次；多条出场按挂单顺序预留可平仓数量（`opened_quantity * qty_percent / 100`）；尚未覆盖任何持仓的出场在对应待成交入场改挂后继续保留；无持仓且无挂单的通用出场在撮合后清理。
  4. 止损单按下一根开盘与四段价格路径判触价，不再跨反向跳空预锁上一根收盘触发；反手单的固定单笔手续费（`CashPerOrder`）按平仓与新开仓数量比例拆分到已平仓与未平仓损益（总权益不变）。
- `src/model/alert.rs`、`src/model/indicators.rs`、`src/i18n.rs` 是轻量替身，避免把上游整套 UI/告警/多语言依赖拉进 wasm 包。
- `src/lib.rs`、`src/output.rs`、`src/editor.rs`、`src/model/mod.rs` 把上游 crate 接成对外导出（`pine_alloc`、`pine_run`、`pine_bundled`、`pine_targets`、`pine_inspect`、`pine_free`、`pine_free_result`）；`output.rs` 新增导出上游的买入持有收益（`buy_and_hold_return`）、夏普比率（`sharpe_ratio`）、索提诺比率（`sortino_ratio`）、卡玛比率、盈亏比、恢复因子、年化收益/波动率、Omega 比率、无风险利率与强平价，并在导出层将上游产品名替换为中性说法、把强平 `exit_id` 兼容映射为 `"Margin call"`。

## 怎么用

```ts
import { loadPine } from '@katanaview/pine-wasm'

const pine = await loadPine(wasmBytes) // 浏览器 fetch、Node 读文件，字节由宿主给
const result = pine.run({ source, bars, intervalMs: 300_000, ticker: 'BTCUSDT', tick: 0.1 })
```

`result.ok` 为假时看 `diagnostics`（编译不过或运行时出错，带行列；上游文案里的产品名已换成中性说法）或 `error`。
成功时交回：声明（标题、画在哪、precision、脚本类型）、输入参数表（`input.*`，`run` 的 `inputs` 按 id 传值）、
plot（逐根的值与颜色，`offset` 不套：往后挪出最后一根的部分画到未来，由宿主挪）、水平线、标记（plotshape / plotchar，只给出现的那几根）、填充、背景色、柱色、蜡烛，
线、标签、框、表格、折线、线填充会完整交回，箭头仍只交个数（`unrendered.arrows`），以及策略的成交、权益曲线、风险收益指标（夏普、索提诺、买入持有对比等）与保证金/强平信息。
颜色一律 `#rrggbbaa`。一根 K 线的时长固定用 `intervalMs`，不按相邻两根的间隔推。
实时增量还没接出来（#2151）。
策略结果的 `intents` 只列最后一根收盘时新发或替换且未撤销的委托，包含收盘即成交的单。`pending` 仍列撮合后留下的全部挂单。
`request.security` 本品种的高周期由引擎从 `bars` 合；其他品种的数据引擎不取：返回的 `requests` 列出要的（品种, 一根的秒数），宿主取了放进 `run` 的 `series` 再跑一遍。本品种的更细周期没有接。
`inspect(request, { line, bar })` 在第 bar 根第 line 行执行前停下，交回那时的局部、全局、持久变量（`src/debug.rs`）。
脚本里 `log.info / warning / error` 写的消息在结果的 `logs`（级别、第几根、源码行、正文；没写过不带这个字段），跟 TradingView 一样只留最近 10000 条，挤掉的条数在 `logsDropped`；运行时出错的结果带出错前写的。
`run` 传 `profile: true` 时多交回性能分析：跑了几根、总耗时、逐行的执行次数与耗时占比。
`pine.bundled()` 给出自带的 22 个指标脚本（用到名字、说明）；`BUNDLED_SOURCES` 同步给出它们的源码（不用等 wasm，单测对过两边一致）。

## 构建

`wasm/pine.wasm` 提交在仓库里（跑测试的机器不一定有 Rust）。改了 `upstream/` 或 `src/*.rs` 以后：

```bash
rustup target add wasm32-unknown-unknown   # 一次
pnpm --filter @katanaview/pine-wasm build:wasm
```

目标是 `wasm32-unknown-unknown`。裸目标的 `std` 没有时钟，引擎时钟在 `wasm32` 下由宿主通过 `katana.now_ms`、`katana.epoch_ms` 提供，不依赖 WASI。

## 构建产物与验证（2027-01-02，同步上游 `9bd9a892be`）

- 体积：3,093,255 字节（`opt-level = 3`、LTO、去符号）；gzip -9 后 1,043,437 字节。
- Rust 单元测试：`katana-pine-wasm` 96/96 通过，上游 `degenview-pine --lib` 1,989/1,989 通过（5 ignored）。
- 统一撮合差分验证：`packages/pine-engine` 6 条核心撮合向量、19 个 TradingView 策略、100,000 组随机策略并行差分（1,990,396 笔成交）与 WASM 侧上游 `Session` 零偏差。
