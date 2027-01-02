# @katanaview/pine-wasm

Pine Script v6 引擎，编成 WebAssembly。传脚本和 K 线，回诊断或输出（plot 的值、策略的成交）。在本机算，不联网、不读文件。

## 来历与许可证

引擎是 [degenview/degenview](https://github.com/degenview/degenview) 的 Rust 实现，`GPL-3.0-only`，取自提交 `7e9e0de`（2026-11-19）。
这个包整个是 `GPL-3.0-only`（[LICENSE](LICENSE) 是上游的全文）；GPL-3.0 第 13 条允许它和仓库其余的 AGPL-3.0 部分合在一起用。
它不进 MIT 的包（`@katana-ui/*`、`widget-sdk`）。用户 2026-11-19 定用它（#2151）。

`upstream/src/` 是上游的源码原样，路径照上游的 `src/`：

| 搬了 | 上游路径 |
| --- | --- |
| Pine 引擎：词法、语法、编译器、解释器、内置函数、`strategy.*` 撮合、调试器、性能分析器、成交量足迹 | `src/pine/`（不含 `corpus/`） |
| 引擎用到的数据模型 | `src/model/market/{kline,source,cmc}.rs`、`market/timeframe/`、`market/bucket/`、`chart/kind.rs`、`chart/synthetic/`、`forecast/volume_profile.rs` |
| 数字格式、分配计数 | `src/format.rs`、`src/alloc_count.rs` |
| 自带的 20 个 Pine 指标（一目均衡、MACD、VWAP、随机指标…，上游原创，GPL-3.0-only） | `src/model/pine/bundled/` |
| 时段统计：缺口回补率、前日高低突破率、星期几的表现，带样本数 | `src/model/session_stats/` |
| 编辑器的符号解析（跳转定义、改名） | `src/pine_studio/editor/symbols.rs` |

没搬：

- `src/pine/corpus/`：它的回归语料是 295 个 TradingView 社区脚本，是别人的作品。
- 上游的界面（egui）、存储、行情服务、Pine Studio。上游 `src/pine/` 里的测试文件搬了，但它们依赖没搬的模块，这里不跑（`cargo test` 不在门禁里）。

## 本地改动

对着上游升级时重做这几处，别的保持原样：

- `upstream/src/pine/debug/expression.rs`：`CALL_SITE_BASE` 原来是 `1 << 40`（`usize`），32 位的 wasm 上溢出编不过，改成按指针宽度取 40 或 30。
- `request.security` 读其他品种时按宿主给的收盘时刻（`Kline.close_time`）判断一根收没收盘（`runtime/security_call.rs` 的 `serve_foreign`）。上游按开盘时间所在日历格子的结束判断，不在 UTC 零点开的日线会提前一段时间被看到。
- `request.security_lower_tf` 同周期读别的品种时用那个品种的 K 线（`security_call.rs`）：上游拿图上这根顶。
- 一根的收盘时刻，月线按月历（`time/bucket.rs` 的 `bar_close`，`security_call.rs`、`time_close` 都走它）：一个月记作 30 天直接相加，二月会读到三月头几天，三月合不出当季的值。
- `request.security` 读其他品种时按（品种, 周期）分开缓存（`security_call.rs` 的 `request_key` 与 `serve_intrabars`）：循环里换品种不共用一份。
- 保证金与亏光（#3254 的 Pine 一路，规则与出处见 `docs/architecture/adr/0066-pine-margin-and-ruin.md`）：`upstream/src/pine/strategy/broker.rs` 加了入场资金检查、Margin call 强平、权益到 0 就停；`strategy/mod.rs` 的设置加 `margin_long`、`margin_short`，报告加 `ruin`、`rejected`；`compiler/mod.rs` 读这两个参数，并把 `strategy()` 的 12 个设置参数一起在编译期算（字面量、常量、`math.*`、`input.*` 默认值），算不出的给 PINE7010 警告；`check/ignored_features.rs` 去掉「没有保证金模型」的提醒。`strategy.margin_liquidation_price` 还没接。
- `compiler/mod.rs` 把 `max_lines_count`、`max_labels_count`、`max_boxes_count` 压到 500，`max_polylines_count` 压到 100（[TradingView 的上限](https://www.tradingview.com/pine-script-docs/writing/limitations/)）：上游照收任意大的数。
- `upstream/src/pine/debug/mod.rs`：`Resume`、`DebugControl`、`DebugOptions`、`Debugger`、`Stop`、`StopView`、`DebugExpression` 原来只在测试里导出，改成一直导出，给 `src/debug.rs` 用。
- 时钟：`upstream/` 里用 `std::time::Instant`、`SystemTime` 的文件（超时、性能分析、`timenow`）改成 `crate::clock`（`src/clock.rs`，我们写的）。原生目标还是 `std` 的；`wasm32-unknown-unknown` 上由宿主给（`katana.now_ms`、`katana.epoch_ms`）。
- `check/argument_rules.rs` + `check/tradingview_parameters.txt`（回移自上游 `degenview` `9bd9a892be`）：内置函数收到不认识的具名参数时在编译期报 `PINE3077` 并指到参数所在行（如 `strategy.entry(..., when=false)`）；保留本地 `ta.*` 的 `series`/`source` 与 `ta.stoch` 的 `peak`/`valley` 别名，声明函数 `indicator()`/`strategy()`/`library()` 继续走 `PINE9001`。
- `ta.*` 的具名参数按 [Pine v6 形参名](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.cmo) 绑定（`builtins/ta/call.rs`、`runtime/call_routes.rs`）。`ta.cmo(series=close, length=2)` 与 `ta.cmo(close, 2)` 等价。首个输入序列兼容 `series` 和 `source`，`ta.stoch` 的 `high`、`low` 也接受 `peak`、`valley`。
- [MACD 的三个长度](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.macd) 都要求 `simple int`。`check/type_checker.rs` 依据[迁移指南](https://www.tradingview.com/pine-script-docs/migration-guides/to-pine-version-6/#mutable-variables-are-always-series)按声明追踪重赋值。未重赋值的 `var int n = 2` 保留初值的限定符，能传给 MACD 和自定义 `simple int` 参数。初值是序列或有重赋值时，编译器拒绝该参数。自定义函数转传时若无法静态判别，运行时在 MACD 长度发生变化时停止并报告参数名。
- `builtins/ta/mod.rs` 为每个 `ta.macd` 调用保留三条 EMA 的状态。每根只推进一次，前 N 个有效值的简单平均仍作种子。遇到 `na` 时三条输出保持上次的值，信号线不重复计入上一根。自带 MACD 指标也直接用 `ta.macd`。
- `ta.supertrend` 按根更新真实波幅的 RMA 和上下轨。前 `atrPeriod - 1` 根返回 `[na, 1]`，第 `atrPeriod` 根用简单平均初始化 ATR，方向为 1。方向 −1 表示上升。旧脚本的 `plot(ta.supertrend(...))` 画趋势线，解构时仍返回 `[线, 方向]`。
- **用户脚本的历史成交可能变化。** 撮合器和 `math.round_to_mintick` 共用 `pine/mod.rs` 的 `PriceTick::snap`。价格除以最小跳动得到跳数 `q`，取最近整跳，正负半跳都向上。为补偿浮点误差，低于半跳的差值在 `max(1e-6, abs(q) × 4 × 2^-52)` 跳以内也向上。容差达到 0.05 跳时停用补偿。最小跳动为 0.000001 时，16500.0000065 对齐到 16500.000007。`profit`、`loss` 按每笔入场价算出触发价后同样处理。收盘时已触发的[止损单](https://www.tradingview.com/pine-script-docs/concepts/strategies/#stop-and-stop-limit-orders)默认在下一根开盘成交，即使反向跳空也不再等触价。尚未入场的仓位不继承入场前的触发。止损限价单激活后仍须满足限价。
- 开启 [`process_orders_on_close`](https://www.tradingview.com/pine-script-docs/concepts/strategies/#process_orders_on_close) 时，收盘新挂的单在收盘价满足条件时当根成交，不回看盘中高低点。比如持多时收盘 12 挂卖限价 11，开启时按 12 平仓。默认模式下若下一根开盘 9、最高 9.5，卖限价单仍等待 11 或更高的价格。
- [`strategy.exit`](https://www.tradingview.com/pine-script-docs/concepts/strategies/#exits-for-multiple-entries) 按 `(id, from_entry)` 更新。指定来源时按进场 ID 选中当时的持仓和挂单。同名改挂保留保护，撤单后新建不继承。省略来源或传空串时，本批指令还覆盖本批所有新开仓，`entry` 写在 `exit` 前后均可。前批的通用指令只延伸到受保护仓位的加仓。引擎只在整批撮合结束后判断一次失效，指令能覆盖的持仓和挂单都消失时才移除它。`qty_percent` 按每笔分别计算，同一条有效指令对每笔只减一次。
- `src/model/alert.rs` 是替身，不是上游文件：上游的 `model::alert::message` 连着整套告警模型。现在 `alert()` 的消息原样交回，`{{ticker}}` 这类占位符不展开。
- `src/model/indicators.rs` 是替身：只有自带指标用到的 `Family` 枚举（照上游原样），上游目录的其余部分连着它的内置指标与脚本库。
- `src/lib.rs`、`src/output.rs`、`src/editor.rs`、`src/model/*.rs` 是我们写的：把上游文件按它的模块路径接成一个 crate，加一层导出（`pine_alloc`、`pine_run`、`pine_bundled`、`pine_free`、`pine_free_result`）；`output.rs` 把上游的输出类型手写映射成 JSON（上游类型没有 serde）。
- 上游文案里的产品名在导出层换成中性说法（`output.rs` 的 `neutral`）：诊断的文字、自带指标的源码注释。上游文件本身没动。
- 时段统计与符号解析已经编进去，但还没有导出函数（它们的输入输出没有现成的序列化，接分析工具与脚本编辑器时再写）。

## 怎么用

```ts
import { loadPine } from '@katanaview/pine-wasm'

const pine = await loadPine(wasmBytes) // 浏览器 fetch、Node 读文件，字节由宿主给
const result = pine.run({ source, bars, intervalMs: 300_000, ticker: 'BTCUSDT', tick: 0.1 })
```

`result.ok` 为假时看 `diagnostics`（编译不过或运行时出错，带行列；上游文案里的产品名已换成中性说法）或 `error`。
成功时交回：声明（标题、画在哪、precision、脚本类型）、输入参数表（`input.*`，`run` 的 `inputs` 按 id 传值）、
plot（逐根的值与颜色，`offset` 不套：往后挪出最后一根的部分画到未来，由宿主挪）、水平线、标记（plotshape / plotchar，只给出现的那几根）、填充、背景色、柱色、蜡烛，
线、标签、框、表格、折线、线填充会完整交回，箭头仍只交个数（`unrendered.arrows`），以及策略的成交数与期末权益。
颜色一律 `#rrggbbaa`。一根 K 线的时长固定用 `intervalMs`，不按相邻两根的间隔推。
实时增量还没接出来（#2151）。
策略结果的 `intents` 只列最后一根收盘时新发或替换且未撤销的委托，包含收盘即成交的单。`pending` 仍列撮合后留下的全部挂单。
`request.security` 本品种的高周期由引擎从 `bars` 合；其他品种的数据引擎不取：返回的 `requests` 列出要的（品种, 一根的秒数），宿主取了放进 `run` 的 `series` 再跑一遍。本品种的更细周期没有接。
`inspect(request, { line, bar })` 在第 bar 根第 line 行执行前停下，交回那时的局部、全局、持久变量（`src/debug.rs`）。上游的 `DebugSession` 靠另开线程等人操作，wasm 没有线程，这里每次从头跑到断点；单步、监视表达式、条件断点的界面还没做。
脚本里 `log.info / warning / error` 写的消息在结果的 `logs`（级别、第几根、源码行、正文；没写过不带这个字段），跟 TradingView 一样只留最近 10000 条，挤掉的条数在 `logsDropped`；运行时出错的结果带出错前写的。`request` 里写的记在请求那一根开始处的图上 K 线（上游不记图上序号）。`run` 传 `logs: false` 不记（铺参数用），`targets` 不记。
`run` 传 `profile: true` 时多交回性能分析：跑了几根、总耗时、逐行的执行次数与耗时占比（上游的性能分析器）。
`pine.bundled()` 给出自带的 20 个指标脚本（用到名字、说明）；`BUNDLED_SOURCES` 同步给出它们的源码（不用等 wasm，单测对过两边一致）。

## 构建

`wasm/pine.wasm` 提交在仓库里（跑测试的机器不一定有 Rust）。改了 `upstream/` 或 `src/*.rs` 以后：

```bash
rustup target add wasm32-unknown-unknown   # 一次
pnpm --filter @katanaview/pine-wasm build:wasm
```

目标是 `wasm32-unknown-unknown`（2026-12-27 起；原来是 `wasm32-wasip1`，换掉是因为那天的构建机没有这个目标，换回去要同时改 `src/clock.rs` 和加载器）。裸目标的 `std` 没有时钟，一调就崩（2026-11-19 试过），所以引擎读的时钟改走 `src/clock.rs`，宿主在 `src/index.ts` 里给两个函数（单调时钟、墙上时钟）。
除此以外不向宿主要任何东西（之前的 WASI 版要六个：时钟、随机数、环境变量、标准输出、退出）；随机数没了以后哈希表的遍历次序固定。

## 量出来的数（2026-11-19，云端 2 核，Node 22，rustc 1.97.0）

- 体积：1,851,930 字节（`opt-level = 3`、LTO、去符号）；gzip -9 后 621,666 字节。比 `"s"` 大约两成，常用脚本快两到四成，结果逐字节相同（2026-12-28 实测）。
- `ta.rsi(close, 14)` 加 `ta.ema(close, 21)`，5000 根：第一次 118 ms，之后 10 次的中位数 35.9 ms（含把输出译成 JSON 交回）。
- 自带的 20 个指标，5000 根，10 次的中位数：最快 ATR 37.9 ms，最慢均线带 144 ms，一目均衡表 132 ms，MACD 80 ms，其余在 45 到 126 ms 之间。
- 均线交叉策略（`strategy.entry` / `strategy.close`），5000 根：65.7 ms（第一版导出时量的）。
- `ta.rsi` 与照定义另写的 Wilder RSI 逐根比（4986 根）最大差 4.26e-14。单测里是 2000 根、阈值 1e-9。
- 对图表包的 JS 内置指标（同一份 5000 根）：RSI 最大差 3.6e-14；MACD 三条线最大差 1.5e-10（500 根暖机之后）；EMA 逐位一样。开头暖机期两边的指数均线取法不同，MACD 第 25 根差 328（见 `src/analysis/pine/parity.test.ts`）。

速度的数字换机器要重量。
