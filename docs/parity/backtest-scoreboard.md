# 回测对齐记分牌

本记分牌按 [Issue #3986](https://github.com/XartLab/KATANAview/issues/3986)、[Issue #3995](https://github.com/XartLab/KATANAview/issues/3995) 与 [开发循环](../contributing/dev-loop.md) 建立，只负责出题、记分、存失败现场与试验流水账，不改动任何回测引擎代码。

- **全量运行**：`pnpm scoreboard:backtest`（等价于 `node scripts/backtest-scoreboard.mjs`；无 Node 环境用 `python3 scripts/backtest-scoreboard/run_wasmtime.py`）
- **重跑真实策略集**：`pnpm scoreboard:backtest --corpus --write`（按清单拉取 GitHub 公开 Pine 策略至系统临时缓存重跑，不提交脚本正文）
- **单格重跑**：`pnpm scoreboard:backtest --case=<编号>`（只跑这一格，直接打印第一处不同在哪根 K 线）
- **失败现场目录**：[backtest-failures/index.json](./backtest-failures/index.json)（每个红格自动存一份脚本、K 线、我方成交、应有成交与第一处分歧）
- **试验流水账**：[backtest-trials-summary.md](./backtest-trials-summary.md)（只追加原始记录见 [backtest-trials.jsonl](./backtest-trials.jsonl)，统一开发循环记录见 [docs/trials](../trials/README.md)）
- **本次实测运行器**：`python3 scripts/backtest-scoreboard/run_wasmtime.py (wasmtime)`（直接加载 `packages/pine-wasm/wasm/pine.wasm`）
- **记分原则**：四栏（**能跑 / 算得对 / 点得到 / 够快**）分开记，**不合成总分**；引擎忽略（含静默忽略与告警忽略）的参数算 `红`；官方文档未写清且未实导对账的标 `待核对`，不标 `绿`；需真实浏览器或本机原生硬件复测的标 `未验`。红格统一归入四类：`规则理解错` / `引擎没写` / `界面没接` / `资料没写清`。TradingView 规则题按真实 Pine v6 公开脚本中的使用频率从高到低排序，不照手册目录排（当前方向不兼容 v4/v5 老脚本）。

## 置顶指标：真实 Pine v6 策略能跑几成（GitHub 公开 v6 策略 272 份，来自 171 个仓库）

按 [Issue #3995](https://github.com/XartLab/KATANAview/issues/3995) 与产品方向（当前仅测 Pine v6，不统计 v4/v5）独立抽样（每仓库最多 3 份，仓库内仅存网址与文件版本号见 `scripts/backtest-scoreboard/real-pine-corpus.json`，不提交任何脚本正文）。
- **一条命令重跑**：`pnpm scoreboard:backtest --corpus --write`（无 Node 环境用 `python3 scripts/backtest-scoreboard/run_wasmtime.py --corpus --write`）
- **实测明细（不含脚本正文）**：[backtest-real-corpus.json](./backtest-real-corpus.json)
- **口径说明**：`能跑` 与 `算得对` 分开记；凡触发引擎报错、告警忽略参数（`PINE7001`/`PINE7003`/`PINE7005`）或静默忽略参数（0 告警，如 `when=` / `fill_orders_on_standard_ohlc=` / 未知命名参数），一律算 `红`。

| 版本 | 份数 | 原样无报错跑通 | 严格能跑（无参数忽略） | 能跑 | 算得对 | 点得到 | 够快 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **真实 Pine v6 策略** | 272 | 244/272（89.7%） | 195/272（71.7%） | 绿 195 / 红 77（71.7%） | 红 77 / 未验 195 | 未验 | 未验 | 报错 28；静默忽略参数 12（算红）；告警忽略参数 37（算红） |

### 真实策略失败与参数忽略原因归类排序（按出现份数降序）

| 排名 | 失败 / 标红原因 | 份数 | 占比 | 代表样本（仓库/路径@提交） |
| --- | --- | --- | --- | --- |
| 1 | PINE7001/7003/7005: 参数被引擎告警忽略 | 37 | 13.6% | `Al0010/grid-spot-algorithm-trading/main.pine@fbf8662`；`aleks-drozy/fyp-trading-strategy/FYP_Bot_1.pine@16bc76e` |
| 2 | 静默忽略参数（0 告警，如 strategy(fill_orders_on_standard_ohlc=)） | 10 | 3.7% | `equitymarkets/pine_script_quant_trading/EA/EA.pine@235489d`；`equitymarkets/pine_script_quant_trading/EA/EA_2.pine@235489d` |
| 3 | PINE9005: strategy.exit 移动止损未实现 | 5 | 1.8% | `ady95/tradingview-pinescript-tutorial/chapter11/ai_strategy_v2.pine@6762cc8`；`Bala-Nallamilli/pinescripts-bots/v2.2.pine@541c7ae` |
| 4 | PINE3010: input 默认值要求编译期常量 | 3 | 1.1% | `Jarvis-jpg/flask-trading-bot/SevenSYS_NEWS_INTEGRATED.pine@7bfd119`；`penguin72487/tradebot/Taker/HullTaker.pine@5a47f41` |
| 5 | PINE3050: 未定义内置颜色/常量 | 2 | 0.7% | `atanasvasilevjourney/trading-engine/pine/strategy_template.pine@0a0a62c`；`homestudiorecordz-debug/AI-Trading-Krypto-Futures-/trading_bot/tradingview/OpenClaw_STC_SuperTrend_5m.pine@d870baa` |
| 6 | PINE4008: 未定义变量或内置指标（如 ta.vwap） | 2 | 0.7% | `Jarvis-jpg/flask-trading-bot/SevenSYS.pine@7bfd119`；`jpantsjoha/pinescript-vscode-extension/examples/mysample.v6.pine@fc78608` |
| 7 | PINE4021: request.security 跨更细周期未提供细粒度 K 线 | 2 | 0.7% | `mreyesllc89-creator/master/Fresh_Breaks/xpw_orientation_tdi_v2.4_strategy_Fresh.pine@cd321d9`；`revanthpobala/pinescript-vscode-extension/testing/futes.pine@a833725` |
| 8 | 静默忽略参数（0 告警，如 strategy.close_all(disable_alert=)） | 1 | 0.4% | `Akula-Sonu28/Spot-signal/pine/strategy_supertrend.pine@880a763` |
| 9 | CE10190: Cannot shadow the built-in variable "low" because it has alr | 1 | 0.4% | `casoon/pine-scripts/archive/strategies/commodity_pulse_matrix/commodity_pulse_matrix_v4_strategy.pine@4b0bee2` |
| 10 | PINE3040: Library 'TradingView/ta/12' was not found. | 1 | 0.4% | `daffatahtaa/Weighted-System/src/pinescript/weighted_system.pine@91def8a` |
| 11 | 静默忽略参数（0 告警，如 strategy.exit(trail_offset=)） | 1 | 0.4% | `Finnlayy/Sigma/data/strategies/tv_92ab3dcc5509/code.pine@e3498a7` |
| 12 | CE10190: Cannot shadow the built-in function "fill". | 1 | 0.4% | `gopinath0332-del/mcx-comm/tradingview/crude_oil_mini_orb.pine@769c259` |
| 13 | PINE3001: 脚本缺少或重复声明 strategy()/indicator() | 1 | 0.4% | `im-habib/FinDRL/xdu/PineStratigy/stratigies.pine@29f9187` |
| 14 | PINE2013: Expected end of statement; found unexpected token. | 1 | 0.4% | `jaichaturvedi88/share-market-tools/_research-resources/backtest/tv-strategies/MACD.pine@88b1686` |
| 15 | PINE2008: Expected ')'. | 1 | 0.4% | `Jarvis-jpg/flask-trading-bot/SevenSYS_EMERGENCY_FIXED.pine@7bfd119` |
| 16 | PINE3053: 'ta.adx' is not a function this engine runs. Did you mean 't | 1 | 0.4% | `klonikar/trading_utils/rsi_htf_strategy2.pine@56d656a` |
| 17 | PINE3053: 'ta.obv' is not a function this engine runs. Did you mean 't | 1 | 0.4% | `penguin72487/tradebot/trade/SSI.pine@5a47f41` |
| 18 | PINE8007: Evaluation deadline exceeded. | 1 | 0.4% | `sappbr/pine-code/strategies/NQ Scalper Pro v01.pine@2c37268` |
| 19 | PINE2003: Expected an expression. | 1 | 0.4% | `Snappni/multi-asset-quant-platform/apps/server/src/pine-corpus/trailing_call_comma.pine@391b3bc` |
| 20 | PINE4030: Not enough data to calculate Pivot Points. Lower the Pivots  | 1 | 0.4% | `SynergOps/AlgoTrading/DeMark/pivots-demark.pine@7d27e71` |
| 21 | PINE3053: 'ta.stochrsi' is not a function this engine runs. | 1 | 0.4% | `tirthdhameliya501-wq/abc/NIFTY50_Strategy.pine@1626088` |
| 22 | PINE3040: Library 'TradingView/ta/10' was not found. | 1 | 0.4% | `TK-5-7-6/Ea/TradingViews/KritStrat.pine@a5e6c88` |
| 23 | PINE4013: table.cell position is outside the table's 6×2 grid. | 1 | 0.4% | `ycchew/CQ_breakout_strategy/strategies/qullamaggie_pine_v6.pine@626a865` |

## 新线程接手顺序（不靠聊天记录）

1. 先看置顶「真实策略能跑几成」与失败原因排行，再翻 [试验记录](../trials/README.md) 和 [流水账汇总](./backtest-trials-summary.md) 避开已证伪路线。
2. 从 [失败现场索引](./backtest-failures/index.json) 或下方按真实脚本使用率排好序的记分牌里挑靠前的红格（引擎线程挑 `引擎没写`，界面线程挑 `界面没接`）。
3. 跑 `pnpm scoreboard:backtest --case=<编号>` 看第一处不同在哪根 K 线，再对照失败现场 JSON 动手修。
4. 修完重跑该格、全量记分牌与 `--corpus` 确认无回退，再用 `--log-trial` 往流水账追加一行（走不通的也记）。

## TradingView Pine Script v6 & 策略测试器（共 90 项，含红格 39 项）

| 维度 | 统计（分开记，不合成总分） |
| --- | --- |
| 能跑 | 绿 64 / 红 26 |
| 算得对 | 绿 48 / 红 30 / 待核对 7 / 未验 5 |
| 点得到 | 红 24 / 未验 66 |
| 够快 | 未验 90 |
| 红格与待核对归类 | 引擎没写 30 / 界面没接 8 / 资料没写清 7 |

### 按真实脚本使用频率排序的 Pine 规则题（共 76 项，不照手册目录排）

| 序 | 真实脚本使用率 | 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 98.2% (267/272) | `tv-broker-next-bar-open` | 默认延迟一根成交（收盘下单 -> 下根开盘价成交） | [官方链接](https://www.tradingview.com/support/solutions/43000786181-broker-emulator/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 6 项手算断言通过 |
| 2 | 98.2% (267/272) | `tv-fn-entry-market-reversal` | strategy.entry() 市价开仓与自动反手 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 10 项手算断言通过 |
| 3 | 58.5% (159/272) | `tv-var-position` | strategy.position_size / position_avg_price / position_entry_name | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 4 | 56.2% (153/272) | `tv-broker-ruin` | 账户权益跌破 0 爆仓停机（Ruined） | [官方链接](https://www.tradingview.com/support/solutions/43000681727-margin-calls/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| 5 | 56.2% (153/272) | `tv-decl-initial-capital` | strategy(initial_capital) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 6 | 54.8% (149/272) | `tv-decl-qty-percent-of-equity` | strategy(default_qty_type=strategy.percent_of_equity, default_qty_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-qty-percent-of-equity.json) | 点得到：src/panels/backtest/TesterCosts.tsx 无按权益百分比下单覆盖项 |
| 7 | 54% (147/272) | `tv-fn-close-partial-and-comment` | strategy.close() 指定 id、部分平仓 qty / qty_percent、comment | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 6 项手算断言通过 |
| 8 | 53.3% (145/272) | `tv-broker-intrabar-ohlc-path` | 历史 K 线盘中 OHLC 路径假设（open 近高则 O->H->L->C，近低则 O->L->H->C） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 9 | 53.3% (145/272) | `tv-fn-exit-limit-stop` | strategy.exit() 价格止盈 limit / 止损 stop / from_entry / comment_profit / comment_loss | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 10 | 50.7% (138/272) | `tv-broker-gap-fill` | 跳空开盘穿透限价单与止损单（按跳空后开盘价成交） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 11 | 40.4% (110/272) | `tv-decl-pyramiding` | strategy(pyramiding) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-pyramiding.json) | 点得到：src/panels/backtest/TesterCosts.tsx 无金字塔加仓上限覆盖项 |
| 12 | 40.1% (109/272) | `tv-decl-commission-percent` | strategy(commission_type=strategy.commission.percent, commission_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 13 | 30.5% (83/272) | `tv-decl-slippage` | strategy(slippage) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 14 | 23.9% (65/272) | `tv-decl-process-orders-on-close` | strategy(process_orders_on_close=true) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-process-orders-on-close.json) | 点得到：回测面板无收盘即成交开关 |
| 15 | 21% (57/272) | `tv-decl-calc-on-every-tick` | strategy(calc_on_every_tick=true) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 未验 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-calc-on-every-tick.json) | 算得对：按官方文档 calc_on_every_tick 仅对实时 K 线逐笔重算生效，历史 K 线无差异；实时逐笔回测未在无头 WASM 环境中验证；点得到：回测面板无实时逐笔重算开关 |
| 16 | 19.1% (52/272) | `tv-var-openprofit-equity-no-comm` | strategy.openprofit / openprofit_percent / equity（无手续费） | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 17 | 19.1% (52/272) | `tv-var-openprofit-equity-with-comm` | strategy.openprofit 与 equity 含入场手续费口径 | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：实测引擎 openprofit=3.0 未扣入场费 5.0 而 equity=998.0 扣了入场费，导致 equity != initial_capital + netprofit + openprofit；官方文档未明写开仓手续费是否计入 openprofit，需用 TradingView 实导 CSV 核对 |
| 18 | 16.9% (46/272) | `tv-broker-margin-reject-and-call` | 保证金不足拒单与强平（Margin Call） | [官方链接](https://www.tradingview.com/support/solutions/43000681727-margin-calls/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 19 | 16.9% (46/272) | `tv-decl-margin-long` | strategy(margin_long) | [官方链接](https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 20 | 16.5% (45/272) | `tv-fn-request-security` | request.security() 跨周期引用（1H 图引用 1D 前一日收盘价，不未来函数） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/other-timeframes-and-data/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 21 | 15.1% (41/272) | `tv-decl-margin-short` | strategy(margin_short) | [官方链接](https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 22 | 14.3% (39/272) | `tv-fn-close-all` | strategy.close_all() 平掉全部持仓与 comment | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 23 | 12.5% (34/272) | `tv-var-trade-counts` | strategy.closedtrades / opentrades / wintrades / losstrades / eventrades | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| 24 | 11.8% (32/272) | `tv-decl-qty-fixed` | strategy(default_qty_type=strategy.fixed, default_qty_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-qty-fixed.json) | 点得到：src/panels/backtest/TesterCosts.tsx 仅支持覆盖本金/手续费/滑点，无下单数量类型 UI 覆盖 |
| 25 | 10.7% (29/272) | `tv-decl-currency` | strategy(currency) 与跨币种换算 | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 待核对 | 红 | 未验 | 资料没写清 | [现场](./backtest-failures/tv-decl-currency.json) | 算得对：引擎记录了 strategy.account_currency 字符串，但跨币种汇率换算（convert_to_account）为空壳且无汇率数据源；需实测跨币种标的对账；点得到：回测面板无基础货币选择项 |
| 26 | 6.6% (18/272) | `tv-decl-calc-on-order-fills` | strategy(calc_on_order_fills=true) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-calc-on-order-fills.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `calc_on_order_fills` is ignored. The script runs once per bar, so an order placed after a fill cannot fill again within that bar.）；算得对：手算断言不符: trades[0].exit_bar=2 (expected 1)；点得到：回测面板无成交后重算开关 |
| 27 | 6.6% (18/272) | `tv-fn-exit-trailing-stop` | strategy.exit() 移动止损 trail_price / trail_points / trail_offset / comment_trailing | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-exit-trailing-stop.json) | 能跑：执行报错: PINE9005: strategy.exit trailing stops are not supported yet.；算得对：脚本未跑通 |
| 28 | 6.2% (17/272) | `tv-fn-exit-trailing-silent-offset` | strategy.exit() 单独传入 trail_offset / comment_trailing（静默忽略检测） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-exit-trailing-silent-offset.json) | 能跑：引擎静默忽略参数（无告警）：strategy.exit(..., trail_offset=200, comment_trailing="TR") 被引擎静默忽略且无告警；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
| 29 | 5.1% (14/272) | `tv-fn-entry-alert-params` | strategy.entry() alert_message 与 disable_alert | [官方链接](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-entry-alert-params.json) | 能跑：引擎忽略参数（PINE7001: strategy.entry(): `alert_message` is ignored. Order fill alerts are not sent.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警与 webhook 未接入回测/运行中心 |
| 30 | 4.8% (13/272) | `tv-var-profit-summary` | strategy.netprofit / grossprofit / grossloss 及 *_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 6 项手算断言通过 |
| 31 | 4.4% (12/272) | `tv-decl-fill-orders-on-standard-ohlc` | strategy(fill_orders_on_standard_ohlc=true) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-fill-orders-on-standard-ohlc.json) | 能跑：引擎静默忽略参数（无告警）：compiler/mod.rs 接受 fill_orders_on_standard_ohlc 参数但不读取也不发告警，引擎静默忽略；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：回测面板无标准 OHLC 撮合选项（Heikin Ashi 图表场景） |
| 32 | 4.4% (12/272) | `tv-fn-exit-profit-loss-ticks` | strategy.exit() 跳数止盈 profit / 止损 loss（按 syminfo.mintick） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 33 | 4% (11/272) | `tv-ct-pnl-fields` | strategy.closedtrades.size / profit / profit_percent / commission | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 34 | 4% (11/272) | `tv-ot-entry-fields` | strategy.opentrades.entry_bar_index / entry_time / entry_price / entry_id / entry_comment | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| 35 | 3.7% (10/272) | `tv-fn-entry-limit-stop` | strategy.entry() 限价单 limit 与止损突破单 stop | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 7 项手算断言通过 |
| 36 | 3.3% (9/272) | `tv-decl-commission-cash-per-contract` | strategy(commission_type=strategy.commission.cash_per_contract, commission_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-commission-cash-per-contract.json) | 点得到：src/panels/backtest/TesterCosts.tsx 不支持每份固定手续费覆盖 |
| 37 | 3.3% (9/272) | `tv-ct-exit-fields` | strategy.closedtrades.exit_bar_index / exit_time / exit_price / exit_id / exit_comment | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| 38 | 2.9% (8/272) | `tv-fn-close-immediately-and-alerts` | strategy.close() immediately=true / alert_message / disable_alert | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-close-immediately-and-alerts.json) | 能跑：引擎忽略参数（PINE7001: strategy.close(): `immediately` is ignored. The position closes on the next bar's open, as with any market order.）；算得对：手算断言不符: trades[0].exit_bar=3 (expected 2) |
| 39 | 2.6% (7/272) | `tv-fn-exit-oca-and-alerts` | strategy.exit() oca_name / alert_* / disable_alert | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-exit-oca-and-alerts.json) | 能跑：引擎忽略参数（PINE7001: strategy.exit(): `oca_name` is ignored. Orders are never grouped; each fills on its own.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警未接入 |
| 40 | 2.6% (7/272) | `tv-ct-entry-fields` | strategy.closedtrades.entry_bar_index / entry_time / entry_price / entry_id / entry_comment | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| 41 | 2.2% (6/272) | `tv-decl-qty-cash` | strategy(default_qty_type=strategy.cash, default_qty_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-qty-cash.json) | 点得到：src/panels/backtest/TesterCosts.tsx 无按金额下单覆盖项 |
| 42 | 2.2% (6/272) | `tv-fn-exit-partial-qty-percent` | strategy.exit() 分批平仓 qty 与 qty_percent | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| 43 | 1.8% (5/272) | `tv-decl-use-bar-magnifier` | strategy(use_bar_magnifier=true) | [官方链接](https://www.tradingview.com/support/solutions/43000669285-what-is-bar-magnifier-backtesting-mode/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-use-bar-magnifier.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `use_bar_magnifier` is ignored. Orders fill on the chart's own bars; intrabar data does not refine the fills.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：回测面板无 Bar Magnifier 细粒度盘中数据选项 |
| 44 | 1.8% (5/272) | `tv-fn-cancel` | strategy.cancel(id) 撤销指定未成交挂单 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 45 | 1.1% (3/272) | `tv-decl-commission-cash-per-order` | strategy(commission_type=strategy.commission.cash_per_order, commission_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-commission-cash-per-order.json) | 点得到：src/panels/backtest/TesterCosts.tsx 仅支持百分比手续费覆盖，不支持每笔固定费用 |
| 46 | 1.1% (3/272) | `tv-decl-risk-free-rate` | strategy(risk_free_rate) | [官方链接](https://www.tradingview.com/support/solutions/43000681694-sharpe-ratio/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-risk-free-rate.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `risk_free_rate` is ignored. The report's risk-adjusted ratios do not use a risk-free rate.）；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
| 47 | 1.1% (3/272) | `tv-fn-close-all-immediately-and-alerts` | strategy.close_all() immediately=true / alert_message / disable_alert | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-close-all-immediately-and-alerts.json) | 能跑：引擎忽略参数（PINE7001: strategy.close_all(): `immediately` is ignored. The position closes on the next bar's open, as with any market order.）；算得对：手算断言不符: trades[0].exit_bar=3 (expected 2) |
| 48 | 1.1% (3/272) | `tv-var-max-drawdown-runup` | strategy.max_drawdown / max_drawdown_percent / max_runup / max_runup_percent | [官方链接](https://www.tradingview.com/support/solutions/43000681690-max-drawdown-intrabar/) | 绿 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-max-drawdown-runup.json) | 算得对：手算断言不符: plot(mru)[-1]=0.0 (expected 200); plot(mrup)[-1]=0.0 (expected 20); plot(mdd)[-1]=0.0 (expected 100); plot(mddp)[-1]=0.0 (expected 10) |
| 49 | 1.1% (3/272) | `tv-fn-order-no-pyramiding-no-reversal` | strategy.order() 不受 pyramiding 限制、不自动反手 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 50 | 1.1% (3/272) | `tv-risk-max-intraday-filled-orders` | strategy.risk.max_intraday_filled_orders(count) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 51 | 0.7% (2/272) | `tv-decl-close-entries-rule-any` | strategy(close_entries_rule="ANY") | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-close-entries-rule-any.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `close_entries_rule` is ignored. Trades are always closed in the order they were opened (FIFO).）；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
| 52 | 0.7% (2/272) | `tv-fn-cancel-all` | strategy.cancel_all() 撤销全部未成交挂单 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| 53 | 0.7% (2/272) | `tv-fn-default-entry-qty` | strategy.default_entry_qty(fill_price) | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 1 项手算断言通过 |
| 54 | 0.7% (2/272) | `tv-fn-entry-oca-cancel` | strategy.entry() OCA 分组（strategy.oca.cancel） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 55 | 0.7% (2/272) | `tv-ot-pnl-fields` | strategy.opentrades.size / profit / profit_percent / commission | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：opentrades.profit(0) 是否扣除入场手续费在官方文档未写清，需与 TradingView 实导结果核对；size 与 commission 已手算校验 |
| 56 | 0.4% (1/272) | `tv-decl-backtest-fill-limits-assumption` | strategy(backtest_fill_limits_assumption) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-backtest-fill-limits-assumption.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `backtest_fill_limits_assumption` is ignored. A limit order fills as soon as price reaches it, with no extra ticks required.）；算得对：手算断言不符: open=1 (expected 0)；点得到：回测面板无限价单穿透跳数验证开关 |
| 57 | 0.4% (1/272) | `tv-var-max-contracts-held` | strategy.max_contracts_held_all / _long / _short（金字塔同时持仓） | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-max-contracts-held.json) | 算得对：手算断言不符: plot(all)[-1]=3.0 (expected 5); plot(lng)[-1]=3.0 (expected 5) |
| 58 | 0.4% (1/272) | `tv-risk-max-drawdown` | strategy.risk.max_drawdown(value, type) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| 59 | 0.4% (1/272) | `tv-risk-max-intraday-loss` | strategy.risk.max_intraday_loss(value, type) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| 60 | 0.4% (1/272) | `tv-var-avg-losing-trade-sign` | strategy.avg_losing_trade / avg_losing_trade_percent 正负号口径 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：引擎源码注释明写「inferred; the reference does not give the sign」且返回负数 -10.0；TradingView 参考手册未明写 avg_losing_trade 正负号，需实导 TradingView 数值核对 |
| 61 | 0.4% (1/272) | `tv-var-avg-trade-and-win` | strategy.avg_trade / avg_winning_trade 及 *_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 62 | 0% (0/272) | `tv-decl-calc-bars-count` | strategy(calc_bars_count) | [官方链接](https://www.tradingview.com/pine-script-docs/language/declaration-statements/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-calc-bars-count.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `calc_bars_count` is ignored. The script always runs over the whole history.）；算得对：手算断言不符: plot(seen)[-1]=4.0 (expected 2) |
| 63 | 0% (0/272) | `tv-fn-convert-currency` | strategy.convert_to_account() / strategy.convert_to_symbol() | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-convert-currency.json) | 能跑：引擎忽略参数（PINE7005: strategy.convert_to_account() is not supported. No exchange rates are available: the amount is returned unchanged, which is right only while the account and the symbol share a currency.）；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
| 64 | 0% (0/272) | `tv-fn-order-alert-params` | strategy.order() alert_message 与 disable_alert | [官方链接](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-order-alert-params.json) | 能跑：引擎静默忽略参数（无告警）：strategy.order(..., disable_alert=true) 被引擎静默忽略且无任何告警；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警未接入 |
| 65 | 0% (0/272) | `tv-fn-silent-ignore-unknown-kwarg` | strategy.entry(..., nonsense=1) 未知命名参数必须报错、不得静默忽略（#3995） | [官方链接](https://www.tradingview.com/pine-script-docs/migration-guides/to-pine-version-6/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-silent-ignore-unknown-kwarg.json) | 能跑：引擎静默忽略参数（无告警）：引擎未报错且照常执行（closed=1, open=0）；算得对：手算断言不符: 引擎未报错且照常执行（closed=1, open=0） |
| 66 | 0% (0/272) | `tv-fn-silent-ignore-when` | strategy.entry(..., when=false) 禁止悄悄忽略条件开仓（#3995） | [官方链接](https://www.tradingview.com/pine-script-docs/migration-guides/to-pine-version-6/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-silent-ignore-when.json) | 能跑：引擎静默忽略参数（无告警）：参数被静默忽略并照常开仓（closed=1, open=0，预期 0 或报错）；算得对：手算断言不符: 参数被静默忽略并照常开仓（closed=1, open=0，预期 0 或报错） |
| 67 | 0% (0/272) | `tv-risk-alert-message` | strategy.risk.* alert_message 参数 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-risk-alert-message.json) | 能跑：引擎忽略参数（PINE7001: strategy.risk.max_drawdown(): `alert_message` is ignored. Order fill alerts are not sent.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警未接入 |
| 68 | 0% (0/272) | `tv-var-margin-liquidation-price` | strategy.margin_liquidation_price | [官方链接](https://www.tradingview.com/support/solutions/43000681727-margin-calls/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-margin-liquidation-price.json) | 能跑：引擎忽略参数（PINE7003: `strategy.margin_liquidation_price` is not supported. It is not modelled here, so it is always `na`.）；算得对：手算断言不符: plot(liq)[-1]=None (expected non-null) |
| 69 | 0% (0/272) | `tv-var-opentrades-capital-held` | strategy.opentrades.capital_held（保证金占用） | [官方链接](https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/) | 绿 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-opentrades-capital-held.json) | 算得对：手算断言不符: plot(ch)[-1]=202.0 (expected 101) |
| 70 | 0% (0/272) | `tv-ct-excursion-fields` | strategy.closedtrades.max_runup / max_runup_percent / max_drawdown / max_drawdown_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 71 | 0% (0/272) | `tv-fn-entry-oca-reduce` | strategy.entry() OCA 分组（strategy.oca.reduce） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 72 | 0% (0/272) | `tv-ot-excursion-fields` | strategy.opentrades.max_runup / max_runup_percent / max_drawdown / max_drawdown_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 73 | 0% (0/272) | `tv-risk-allow-entry-in` | strategy.risk.allow_entry_in(strategy.direction.long / short / all) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| 74 | 0% (0/272) | `tv-risk-max-cons-loss-days` | strategy.risk.max_cons_loss_days(count) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| 75 | 0% (0/272) | `tv-risk-max-position-size` | strategy.risk.max_position_size(contracts) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 1 项手算断言通过 |
| 76 | 0% (0/272) | `tv-var-closedtrades-first-index` | strategy.closedtrades.first_index（含超 9000 笔滚动窗口） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：少于 9000 笔时返回 0，但引擎 builtins.rs 硬编码恒返回 0，未验证超 9000 笔滚动丢弃边界 |

### 策略测试器报表与交互项（共 12 项）

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-report-key-stats` | 报告总览指标卡（Total P&L、Max drawdown、Profitable trades、Profit factor） | [官方链接](https://www.tradingview.com/support/solutions/43000681733-overview-tab/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：需对照 TradingView 策略报告导出 CSV 逐项核对（含未平盈亏与回撤分母口径） |
| `tv-report-equity-and-buy-hold` | 权益曲线与买入持有基准对比（Equity chart & Buy & Hold） | [官方链接](https://www.tradingview.com/support/solutions/43000681736-buy-hold-equity/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：KATANAview 以首根开盘全仓买入估算 Buy&Hold，需与 TradingView 首笔交易起算/首根起算口径核对 |
| `tv-report-list-of-trades` | 交易列表（List of trades：序号、方向、时间、信号、价格、仓位、净盈亏、Run-up、Drawdown、累计盈亏） | [官方链接](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：字段结构已对齐，逐笔列计算待用 TradingView 导出 CSV 端到端比对 |
| `tv-report-sharpe-sortino` | 风险收益比（Sharpe Ratio & Sortino Ratio） | [官方链接](https://www.tradingview.com/support/solutions/43000681694-sharpe-ratio/) | 绿 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-sharpe-sortino.json) | 算得对：口径未对齐：KATANAview 一律用北京时间日收益且忽略脚本 risk_free_rate；TradingView 跨 2 个月以上改用月收益并读取 strategy(risk_free_rate) |
| `tv-report-performance-summary` | 绩效明细表（Gross profit/loss、Avg P&L、Commission paid、ROIC、Largest %、CAGR、Intrabar vs Close-to-Close MDD、Max run-up） | [官方链接](https://www.tradingview.com/support/solutions/43000681683-performance-summary-tab/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-performance-summary.json) | 能跑：缺少部分 TradingView 官方指标：未区分 Intrabar 与 Close-to-Close 最大回撤，缺 Largest profit as % of gross profit 与分多空三列明细；算得对：因缺失指标及 CAGR 按交易日外推口径与 TradingView 不同，暂无法对齐；点得到：src/panels/backtest/TesterPerformance.tsx 缺 All / Long / Short 三列绩效摘要表与双口径回撤 |
| `tv-report-performance-analysis-tabs` | 绩效分析子页（Breakdown / Periodical / Benchmarking / Margin usage / Growth & decline） | [官方链接](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-performance-analysis-tabs.json) | 能跑：仅有月度收益、基准曲线与永续保证金通道，缺 Breakdown 按信号拆解与 Growth & decline 交替涨跌周期图；算得对：子视图未全量实现；点得到：src/panels/backtest/ 缺少 Breakdown 与 Growth & decline 绩效分析子页 |
| `tv-report-trades-analysis-tabs` | 交易分析子页（Distribution / Streaks / Time patterns） | [官方链接](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-trades-analysis-tabs.json) | 能跑：tester-model.ts 有分布分布桶，缺连胜/连亏 Streaks 图与按小时/星期/月份 Time patterns 胜率拆解；算得对：Streaks 与 Time patterns 未实现；点得到：src/panels/backtest/ 缺少 Streaks 与 Time patterns 交易分析子页 |
| `tv-report-properties-override` | 策略属性覆盖面板（Properties tab：全部策略声明参数在线覆盖） | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-properties-override.json) | 能跑：TesterCosts.tsx 仅支持覆盖本金、百分比手续费、滑点，不支持覆盖默认下单量类型/数值、金字塔、杠杆、限价验证与重算时机；算得对：多数 Properties 项无覆盖链路；点得到：src/panels/backtest/TesterCosts.tsx 缺少完整 TradingView Properties 表单 |
| `tv-report-deep-backtesting` | 深度回测（Deep Backtesting：自定义起止日期突破图表 K 线根数限制） | [官方链接](https://www.tradingview.com/support/solutions/43000666199-what-is-deep-backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-deep-backtesting.json) | 能跑：当前仅基于图表已加载的 K 线回测，未实现突破图表上限的全历史服务器端/本地仓库深度拉取回测；算得对：未实现；点得到：回测面板有区间截取（BacktestSpanBar），但无突破图表根数的 Deep Backtesting 模式 |
| `tv-report-order-execution-delay` | 订单执行延迟（Order execution delay） | [官方链接](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-order-execution-delay.json) | 能跑：pine.wasm 撮合器不支持配置订单执行延迟；算得对：未实现；点得到：回测面板无订单执行延迟设置 |
| `tv-report-strategy-alerts` | 策略告警（Strategy Alerts 与 Webhook 占位符） | [官方链接](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-report-strategy-alerts.json) | 能跑：pine.wasm 忽略全部 alert_message 与 disable_alert，无策略成交告警推送；算得对：未实现；点得到：无策略订单成交告警绑定入口 |
| `tv-report-csv-export` | 策略报告导出 CSV（List of trades / Performance Summary） | [官方链接](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：导出列与 TradingView 分标签 CSV 格式不完全一致，待定是否需要提供 TV 兼容导出列 |

### 速度基准（共 2 项）

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-speed-single-10k` | 单次回测延迟（10,000 根 1h K 线，SMA 交叉策略，中位耗时） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：速度基准行，不作数值对齐断言；够快：wasmtime 沙箱实测中位数 1377.6 ms（10000 根，42 笔成交，需本机 Node/原生引擎复测） |
| `tv-speed-grid-20x10k` | 参数网格扫描耗时（10,000 根 1h K 线 × 20 组参数 4×5） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：速度基准行，不作数值对齐断言；够快：wasmtime 沙箱实测总耗时 25745.8 ms（20/20 组，均 1287.3 ms/组，需本机 Node/原生引擎复测） |

## MetaTrader 5 策略测试器与 MQL5 回测规则（共 50 项，含红格 40 项）

| 维度 | 统计（分开记，不合成总分） |
| --- | --- |
| 能跑 | 绿 12 / 红 38 |
| 算得对 | 绿 6 / 红 35 / 待核对 4 / 未验 5 |
| 点得到 | 红 38 / 未验 12 |
| 够快 | 未验 50 |
| 红格与待核对归类 | 引擎没写 39 / 界面没接 1 / 资料没写清 1 |

### A. 建模精度与价格驱动

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-mode-open-prices` | Open prices only（仅开盘价模式：信号在下一根开盘成交） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `mt5-mode-1m-ohlc` | 1 minute OHLC（用 1 分钟四价驱动高周期策略并按委托价成交挂单） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/test_preparation) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-mode-1m-ohlc.json) | 能跑：pine.wasm 与 pine-engine 仅按主图周期单根 OHLC 撮合，无独立 1 分钟子周期四价驱动（use_bar_magnifier 亦报 PINE7001）；算得对：引擎未实现 1 分钟子周期四价撮合；点得到：回测面板无建模精度下拉框 |
| `mt5-mode-every-tick` | Every tick（由 1 分钟历史按波浪规则生成模拟逐笔流） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/tick_generation) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-mode-every-tick.json) | 能跑：引擎仅接受 OHLCV 数组，无基于 1 分钟 K 线生成模拟逐笔（Bid + 固定点差）的生成器；算得对：未实现模拟逐笔引擎；点得到：回测面板无 Every tick 模式开关 |
| `mt5-mode-real-ticks` | Every tick based on real ticks（真实逐笔历史与 TKC 缓存回放） | [官方链接](https://www.mql5.com/en/docs/runtime/testing) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-mode-real-ticks.json) | 能跑：回测引擎不支持导入或回放真实历史逐笔（Bid/Ask/Last）与 CopyTicks 缓存；算得对：未实现真实逐笔回放；点得到：回测面板无真实逐笔数据源选项 |
| `mt5-mode-math-calc` | Math calculations（不加载行情、仅跑 OnInit/OnTester/OnDeinit 的纯数学寻优） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-mode-math-calc.json) | 能跑：回测与优化必须绑定图表 K 线数据，不支持无行情纯数学优化模式；算得对：未实现纯数学寻优模式；点得到：优化面板无纯数学计算模式 |
| `mt5-mode-pips` | Profit in pips for faster calculation（跳过汇率/隔夜息/手续费/保证金的纯点数速算模式） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-mode-pips.json) | 能跑：不支持按纯点数速算跳过货币折算与保证金校验；算得对：未实现点数速算模式；点得到：回测面板无点数速算开关 |
### B. 订单执行、点差、延迟与成交策略

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-exec-pending-sltp` | 挂单（Limit/Stop）与止盈止损（SL/TP）在 OHLC 模式下按委托价成交 | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_features) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `mt5-exec-trailing-stop` | 移动止损（Trailing Stop：浮盈达阈值后止损价随有利行情单向跟进、不回退） | [官方链接](https://www.metatrader5.com/en/terminal/help/trading/general_concept) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-exec-trailing-stop.json) | 能跑：执行报错: PINE9005: strategy.exit trailing stops are not supported yet.；算得对：脚本未跑通；点得到：回测面板退出试算不支持按点数移动止损，Pine 侧 trail_points/trail_offset 亦未生效 |
| `mt5-exec-bid-ask-spread` | 买卖双价（Bid/Ask）撮合与逐分钟历史浮动点差 | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/tick_generation) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-exec-bid-ask-spread.json) | 能跑：回测引擎仅按单一 OHLC 价撮合，不区分买用 Ask、卖用 Bid，也不加载每分钟历史点差；算得对：未实现 Bid/Ask 与浮动点差撮合；点得到：回测成本设置无点差字段 |
| `mt5-exec-last-trigger-bidask-fill` | 交易所模式：Last 价格触发止损单、Bid/Ask 盘口成交 | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_features) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-exec-last-trigger-bidask-fill.json) | 能跑：不支持触发价（Last）与成交价（Bid/Ask）分离的交易所撮合规则；算得对：未实现 Last/Bid/Ask 分离撮合；点得到：界面无交易所 vs OTC 撮合切换 |
| `mt5-exec-delay` | 网络执行延迟模拟（Zero / 自定义毫秒延迟 / Random delay 随机延迟） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-exec-delay.json) | 能跑：引擎与回测设置仅支持按 tick 滑点，不支持毫秒级或随机下单延迟模拟；算得对：未实现网络延迟模拟；点得到：回测设置面板无延迟模拟选项 |
| `mt5-exec-fill-policy` | 成交策略（FOK / IOC / BOC / Return）与订单有效期（GTC / GTD） | [官方链接](https://www.metatrader5.com/en/terminal/help/trading/general_concept) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-exec-fill-policy.json) | 能跑：不支持 FOK/IOC 部分成交撤余、BOC 仅挂单以及盘末自动撤销的 GTD 有效期；算得对：未实现成交策略与订单有效期规则；点得到：界面无成交策略配置 |
### C. 账户体系、交易条件与保证金风控

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-acct-netting-partial` | 净额持仓模式（Netting：加仓合并均价，部分反向平仓按持仓均价算已实现盈亏） | [官方链接](https://www.metatrader5.com/en/terminal/help/trading/general_concept) | 绿 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-acct-netting-partial.json) | 算得对：手算断言不符: plot(np)[-1]=6.0 (expected 4); plot(avg)[-1]=102.66666666666667 (expected 102)；点得到：回测面板无 Netting 均价平仓 vs FIFO 逐笔平仓切换 |
| `mt5-acct-hedging` | 对冲持仓模式（Hedging：同品种同时持有多空独立仓位与 Hedged Margin） | [官方链接](https://www.metatrader5.com/en/terminal/help/trading/general_concept) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-acct-hedging.json) | 能跑：回测引擎仅支持单方向持仓（反向开仓自动冲销），不支持同品种多空独立锁仓与对冲保证金；算得对：未实现 Hedging 账户模式；点得到：界面无 Netting / Hedging 切换 |
| `mt5-acct-deposit-leverage` | 自定义初始资金与账户杠杆/保证金比例（20% 保证金 = 5 倍杠杆开仓） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `mt5-acct-stopout-full-liquidation` | Stop Out 强平规则（权益/保证金触及强平线时撤全部挂单并全额平仓） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/mt5-acct-stopout-full-liquidation.json) | 点得到：回测面板无自定义 Margin Call / Stop Out 比例或金额强平阈值 |
| `mt5-acct-unrealized-margin-mode` | 自由保证金浮动盈亏 4 种计入模式（不计 / 计盈亏 / 仅计盈 / 仅计亏） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-acct-unrealized-margin-mode.json) | 能跑：引擎无 4 种自由保证金浮盈浮亏口径配置；算得对：未实现 4 种自由保证金口径；点得到：界面无自由保证金口径选项 |
| `mt5-acct-commission-percent` | 单笔手续费扣减（按成交额百分比双边计费） | [官方链接](https://www.metatrader5.com/en/terminal/help/trading/market_watch) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `mt5-acct-commission-tiered` | 按手数/成交量分档的阶梯手续费表（如 0–10 手 vs 11–20 手不同费率） | [官方链接](https://www.metatrader5.com/en/terminal/help/trading/market_watch) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-acct-commission-tiered.json) | 能跑：仅支持单一固定/按比例/按单费率，不支持按手数或月度成交量阶梯分档手续费；算得对：未实现阶梯费率；点得到：成本面板无阶梯费率配置 |
| `mt5-acct-swap-rollover` | 隔夜利息（Swap / 三倍周三息 / 持仓过夜滚存与交易所过夜重置 SL/TP） | [官方链接](https://www.metatrader5.com/en/terminal/help/trading/general_concept) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-acct-swap-rollover.json) | 能跑：引擎不计过夜息/资金费率（BacktestBody.tsx 与 CostLine.tsx 亦标明 fundingLeftOut）；算得对：未实现隔夜息扣减与滚存；点得到：成本设置无隔夜息/资金费率参数 |
| `mt5-acct-custom-broker-limits` | 自定义经纪商交易条件（最大持仓/挂单上限、自定义禁交易时段、品种规格覆盖） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-acct-custom-broker-limits.json) | 能跑：不支持最大同时挂单/持仓数限制、自定义禁交易时段及合约规格覆盖；算得对：未实现自定义经纪商交易条件覆盖；点得到：回测面板无自定义交易条件覆盖页 |
### D. 多品种、多周期与跨币种换算

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-multi-currency-sync` | 多品种同步回测（单账户共享权益与保证金，按真实时间轴同步多品种报价） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_features) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-multi-currency-sync.json) | 能跑：export-model.ts 的 symbolRows 仅汇总多图表各自独立回测，不支持单账户多品种同步撮合与共享保证金；算得对：未实现共享账户多品种同步回测；点得到：回测面板无多品种组合同步回测入口 |
| `mt5-multi-timeframe` | 多周期同步数据访问（在主周期内按时间无未来函数读取其他周期 K 线） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_features) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-multi-timeframe.json) | 能跑：pine.wasm 与 pine-engine 尚未完整支持跨周期行情同步拉取与无未来函数对齐；算得对：未实现多周期行情同步；点得到：回测面板无多周期联动数据配置 |
| `mt5-cross-currency-fx` | 跨币种盈亏与保证金自动汇率折算（自动下载交叉盘历史价格） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_features) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-cross-currency-fx.json) | 能跑：TradingView 套件已实测 strategy.convert_to_account 为恒等占位实现，无交叉盘汇率折算；算得对：未实现自动汇率折算；点得到：界面无存款货币与交叉盘汇率设置 |
| `mt5-market-watch-batch` | 市场报价全部品种一键批测（All Symbols Selected in Market Watch） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/optimization_types) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-market-watch-batch.json) | 能跑：OptimizeView.tsx 与 optimize-store.ts 仅针对当前单图表品种运行，无自选列表全品种一键批测；算得对：未实现自选池一键批测；点得到：优化面板无「所有市场报价品种」模式 |
### E. 参数优化引擎与寻优准则

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-opt-slow-complete` | 慢速完整遍历算法（Slow Complete：穷举全部选中参数组合） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/optimization_types) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：需核对浮点步长舍入与边界包含规则是否与 MT5 完整遍历一致 |
| `mt5-opt-fast-genetic` | 快速遗传算法（Fast Genetic：超大规模自动切换、交叉变异早停与 *.gen 断点续算） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/optimization_types) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-opt-fast-genetic.json) | 能跑：仅实现穷举网格，无遗传算法搜索与世代级断点续算文件；算得对：未实现遗传算法；点得到：优化面板无遗传算法选项 |
| `mt5-opt-criteria-builtin` | 内置优化准则（Balance / Profit Factor / Expected Payoff / Drawdown min / Recovery Factor / Sharpe） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/optimization_types) | 红 | 待核对 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-opt-criteria-builtin.json) | 能跑：optimize-model.ts OBJECTIVES 仅实现 5 项（profit/sharpe/profitFactor/returnToDrawdown/drawdown），缺 Expected Payoff max 与 Recovery Factor max；算得对：MT5 Sharpe 文档写明 Rf=0，KATANAview backtest-stats.ts 默认 DEFAULT_RISK_FREE_PERCENT=2 且按日频计算，口径不同 |
| `mt5-opt-complex-criterion` | 综合评分准则（Complex Criterion max：综合交易笔数/回撤/恢复因子/期望收益/夏普） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/optimization_types) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-opt-complex-criterion.json) | 能跑：未实现 MT5 多维度加权综合准则；算得对：未实现综合评分准则；点得到：优化面板无综合评分选项 |
| `mt5-opt-custom-ontester` | 自定义优化目标与优化帧事件（OnTester / OnTesterInit / OnTesterPass / OnTesterDeinit） | [官方链接](https://www.mql5.com/en/docs/runtime/event_fire) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-opt-custom-ontester.json) | 能跑：策略脚本无法向优化器返回自定义标量目标值，也不支持流式接收每轮优化帧；算得对：未实现自定义目标函数回调；点得到：优化面板无 Custom max 目标 |
| `mt5-opt-2d-3d-viz` | 参数优化结果 2D/3D 曲面图可视化与按条件过滤（无交易/亏损/回撤/恢复因子/夏普） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/strategy_optimization) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：已具备 WebGL 参数地形与少样本标记（MIN_SAMPLE_TRADES=30），但缺 MT5 显式按回撤>50%/恢复因子<1/夏普<0.5 过滤开关 |
| `mt5-opt-cache-xml` | 优化结果磁盘缓存复用（30 天缓存、切换准则免重算、XML 缓存导出与导入） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/strategy_optimization) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-opt-cache-xml.json) | 能跑：use-sweep.ts 仅在内存保留最近 4 组（KEEP=4），无持久化优化缓存与 XML 导入/导出；算得对：未实现持久化优化缓存与跨端导入；点得到：界面无优化缓存管理与 XML 导出/导入 |
### F. 前向测试与样本外防过拟合

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-forward-split-modes` | 前向期切分比例选项（No / 1/2 / 1/3 / 1/4 / Custom 自定义日期） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 红 | 待核对 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-forward-split-modes.json) | 能跑：packages/market/src/backtest-stats.ts 写死 IN_SAMPLE_SHARE=0.7（代码注释亦标明待定 MT5 1/2、1/3、1/4），不支持用户自选前向比例或日期；算得对：KATANAview 采用整段连跑后再切片统计，与 MT5 前向段独立重新开跑的初始资金与跨段持仓口径不同；点得到：优化设置面板无前向期比例/起止日选择器 |
| `mt5-forward-top-passes` | 前向自动筛选复测（完整遍历取前 10%、遗传取前 25%，保底 256 组独立跑前向并对照前后图） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/strategy_optimization) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-forward-top-passes.json) | 能跑：未实现自动挑选前 10%/25%（≥256 组）独立重跑前向并生成 Forward Optimization Graph；仅在 ProofView.tsx 提供人工选新鲜时间段复核；算得对：未实现 MT5 标准的自动 Top-N 前向复测流程 |
### G. 可视化回放与测试日志

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-visual-mode-replay` | 可视化回放模式（Visual Mode：按速度动态播放 K 线、指标、买卖箭头与实时账户浮盈） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/visualization) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-visual-mode-replay.json) | 能跑：回测完成后可在图表一次性叠加买卖箭头，但不支持带策略与自定义指标同步动态回放与暂停单步；算得对：未实现策略测试器动态可视化回放；点得到：回测面板无 Visual Mode 播放条与倍速控件 |
| `mt5-tester-journal` | 测试日志（Tester Journal：完整记录每条委托指令、成交、拒单错误与策略打印日志） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/tester_journal) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-tester-journal.json) | 能跑：回测面板有成交明细 TesterTrades.tsx，但缺少按时间顺序输出每条指令/拒单/脚本打印的测试日志视图；算得对：未实现回测执行日志流；点得到：回测面板无 Journal 日志页签 |
### H. 测试报告统计指标与图表

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-report-history-quality` | 数据质量与元信息（History Quality %、Bars、Ticks、Symbols） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-history-quality.json) | 能跑：报告未计算历史缺失率对应的 History Quality 百分比，也不统计模拟 Tick 数量；算得对：未实现 History Quality 核算；点得到：报告页无数据质量百分比展示 |
| `mt5-report-pnl-pf-payoff` | 核心盈利统计（Total Net Profit / Gross Profit / Gross Loss / Profit Factor / Expected Payoff） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 8 项手算断言通过 |
| `mt5-report-drawdown-6metrics` | 6 项回撤指标（Balance/Equity × Absolute/Maximal/Relative 及出金分段重置） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-drawdown-6metrics.json) | 能跑：backtest-stats.ts 仅输出基于权益的 Maximal 与 Relative 两项，缺少 Balance 三项、相对初始本金的 Absolute 回撤以及出金重置逻辑；算得对：TradingView 套件已实测 pine.wasm 仅按收盘价算回撤，漏算盘中回撤；点得到：报告页无 6 项回撤细分展示 |
| `mt5-report-recovery-sharpe` | Recovery Factor（恢复因子）与 Sharpe Ratio（MT5 口径无风险利率 Rf=0） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 待核对 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-recovery-sharpe.json) | 能跑：backtest-stats.ts 未输出 Recovery Factor（净盈亏 / 最大回撤），且 Sharpe 默认 Rf=2% 并按日频计算；算得对：Sharpe 无风险利率与采样频率口径与 MT5 官方文档（Rf=0）不一致，且缺 Recovery Factor；点得到：报告页无恢复因子指标与 Rf=0 切换 |
| `mt5-report-ahpr-ghpr` | AHPR（算术平均持仓收益率）与 GHPR（几何平均持仓收益率） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-ahpr-ghpr.json) | 能跑：packages/market/src/backtest-stats.ts 未实现 AHPR 与 GHPR；算得对：未实现 AHPR/GHPR 计算；点得到：报告页无 AHPR/GHPR 指标 |
| `mt5-report-lr-zscore` | LR Correlation（净值线性回归相关性）、LR Standard Error 与 Z-Score（连盈连亏检验） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-lr-zscore.json) | 能跑：未实现净值曲线线性回归相关性/标准误及交易序列 Z-Score 统计检验；算得对：未实现 LR 与 Z-Score 统计；点得到：报告页无回归拟合与 Z-Score 展示 |
| `mt5-report-margin-holding-time` | 最低保证金水平（Margin Level %）与持仓时长（Min / Max / Avg Holding Time） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-margin-holding-time.json) | 能跑：报告未统计全程最低 Margin Level % 与完全平仓持仓时长（最小/最大/平均）；算得对：未实现最低保证金水平与持仓时长统计；点得到：报告页无上述指标 |
| `mt5-report-long-short-consec` | 多空拆分胜率（Long/Short Trades won %）与最大连盈/连亏（笔数与金额） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-long-short-consec.json) | 能跑：ReportStats 仅含全量 wins/losses/largestWin/largestLoss，未按多空拆分胜率，也未统计最大连盈/连亏；算得对：未实现多空拆分与连盈连亏统计；点得到：报告页无多空分列与连盈连亏行 |
| `mt5-report-equity-deposit-load` | 测试净值图（Balance 蓝线 + Equity 绿线 + 底部 Deposit Load 保证金负荷柱图） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 红 | 未验 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-equity-deposit-load.json) | 能跑：仅有单条权益曲线与杠杆读数（LeverageText.tsx），缺少 Balance vs Equity 双线对照与底部 Margin/Equity 负荷柱状图；算得对：权益曲线口径见 report-model.ts，缺 Balance 阶梯线与保证金负荷图；点得到：图表区无 Balance/Equity 双线与保证金负荷副图 |
| `mt5-report-mae-mfe-time-charts` | 交易分布散点与时段图（Profit-MAE/MFE 含回归线、持仓时长散点、按小时/星期/月分布） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：尚未实现 MT5 的 MAE/MFE 最小二乘回归线、Correlation(Profits,MAE)/(MFE,MAE) 系数与按月盈亏柱图 |
| `mt5-report-export-html-xlsx` | 测试报告导出（HTML / Open XML Excel 完整图文报告） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/testing_report) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-report-export-html-xlsx.json) | 能跑：export-model.ts 仅支持四段纯文本 CSV 导出，不支持带图表与指标汇总的 HTML 或 Excel 报告导出；算得对：未实现 HTML/Excel 报告导出；点得到：导出菜单无 HTML / Excel 选项 |
### I. 并发代理、云算力与速度基准

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mt5-agents-local-parallel` | 多核本地并发代理（按逻辑核心数并行执行多组优化） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/strategy_optimization) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：需在本机对照验证原生多线程 Rust 执行器与单线程/WASM 逐笔零差异 |
| `mt5-agents-remote-cloud` | 局域网远程代理（MetaTester）与分布式云算力网络（MQL5 Cloud Network） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/metatester) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/mt5-agents-remote-cloud.json) | 能跑：仅支持单机运行，不支持局域网远程节点组网（*.mt5 导入）或云算力网络分布式派发；算得对：未实现远程与云端分布式优化；点得到：界面无远程代理/云算力管理页 |
| `mt5-speed-opt-grid-20x10k` | 参数网格优化吞吐基准（20 组参数 × 10,000 根 1h K 线，对标 MT5 慢速完整网格扫描） | [官方链接](https://www.metatrader5.com/en/terminal/help/algotrading/strategy_optimization) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：速度基准行，不作数值对齐断言；够快：wasmtime 沙箱实测总耗时 23834.2 ms（20/20 组，均 1191.7 ms/组，需本机 Node/原生引擎复测） |

## VectorBT Pro 向量化回测与研究工作流（共 45 项，含红格 37 项）

| 维度 | 统计（分开记，不合成总分） |
| --- | --- |
| 能跑 | 绿 9 / 红 36 |
| 算得对 | 绿 6 / 红 33 / 待核对 4 / 未验 2 |
| 点得到 | 红 34 / 未验 11 |
| 够快 | 未验 45 |
| 红格与待核对归类 | 引擎没写 36 / 界面没接 1 |

### A. 向量化信号、订单与事件回调引擎

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-sig-long-short-reverse` | 信号回测（Portfolio.from_signals 多空开平与反向反手） | [官方链接](https://vectorbt.pro/features/backtesting/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `vbt-engine-from-orders` | 直接订单数组回测（Portfolio.from_orders 显式指定每根下单数量/目标/价格） | [官方链接](https://vectorbt.pro/features/backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-engine-from-orders.json) | 能跑：当前引擎仅支持 Pine 策略信号触发，不支持直接输入离散订单数组（from_orders）重放成交；算得对：未实现直接订单序列回测器；点得到：回测面板无导入订单表/目标仓位序列回测入口 |
| `vbt-engine-from-order-func-callbacks` | 事件驱动编译回调（from_order_func：按实时持仓/现金执行冷却期、持仓上限与自定义撮合） | [官方链接](https://vectorbt.pro/features/backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-engine-from-order-func-callbacks.json) | 能跑：不支持按实时多标的组合现金/总持仓上限编写跨品种事件驱动回调函数；算得对：未实现多资产有状态组合回调框架；点得到：无组合级风控回调或自定义撮合回调配置 |
| `vbt-engine-broadcast-columns` | 多维列广播（单次模拟同时运行多品种 × 多参数分层列 MultiIndex） | [官方链接](https://vectorbt.pro/documentation/fundamentals/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-engine-broadcast-columns.json) | 能跑：pine.wasm 每次调用仅模拟单品种单参数序列，不支持多品种多参数二维数组广播一次算完；算得对：未实现二维矩阵列广播与分层标签保留；点得到：无多品种×多参数矩阵视图 |
| `vbt-engine-multi-action-subbars` | 单根 K 线多笔动作（子 K 线拆分 open/range/close 允许多次开平再重采样还原） | [官方链接](https://vectorbt.pro/features/backtesting/intraday-and-tick-backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-engine-multi-action-subbars.json) | 能跑：未实现单根 K 线自动拆分为 open/range/close 三段子 K 线并回映射重采样；算得对：单根内多动作拆分与重采样引擎未实现；点得到：界面无单根多动作子段回测开关 |
| `vbt-engine-live-chaining-row-stack` | 增量续跑与分段拼接（延续现金/持仓/止损跨批次续跑并用 Portfolio.row_stack 拼接历史） | [官方链接](https://vectorbt.pro/features/backtesting/live-simulation/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-engine-live-chaining-row-stack.json) | 能跑：回测引擎每次从 initial_capital 全量重跑，不支持导出组合状态供下一批新 K 线续跑或 row_stack 拼接；算得对：未实现状态延续与分段组合拼接；点得到：回测面板无分段续跑或滚动拼接工作流 |
### B. 仓位管理、目标权重与资金共享

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-size-fixed-amount` | 固定手数/股数下单（SizeType.Amount / 固定数量不随盈利复利放大） | [官方链接](https://vectorbt.pro/features/backtesting/position-sizing/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `vbt-size-percent-compounding` | 权益百分比复利仓位（Percent of equity：盈利后下一笔按最新权益同比放大） | [官方链接](https://vectorbt.pro/features/backtesting/position-sizing/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `vbt-size-target-percent-rebalance` | 目标权重再平衡（TargetPercent / TargetValue：如 60/40 月度漂移再平衡） | [官方链接](https://vectorbt.pro/features/backtesting/position-sizing/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-size-target-percent-rebalance.json) | 能跑：不支持按目标持仓权重（TargetPercent/TargetValue）自动计算买卖差额并执行组合再平衡；算得对：未实现目标权重再平衡下单语义；点得到：无多资产目标权重与再平衡周期设置 |
| `vbt-size-risk-based-kelly` | 基于止损距离的风险定仓与凯利仓位/回撤降仓（1% Risk / Quarter Kelly / Drawdown Throttle） | [官方链接](https://vectorbt.pro/features/backtesting/position-sizing/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-size-risk-based-kelly.json) | 能跑：内置仓位管理无风险预算（按止损距离反推股数）、分数凯利或回撤节流模式，需用户完全手写脚本；算得对：未提供内置风险定仓与现金封顶校验；点得到：回测面板仓位设置仅含固定/金额/权益比例，无风险占比模式 |
| `vbt-size-cash-sharing-group` | 多策略/多标的共享资金池（group_by + cash_sharing=True 与列执行顺序 call_seq） | [官方链接](https://vectorbt.pro/features/strategies/multi-strategy-portfolios/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-size-cash-sharing-group.json) | 能跑：仅支持单标的独立资金回测，不支持多标的或多策略共享同一现金池与自定义执行顺序；算得对：未实现共享现金池组合会计与先卖后买排序；点得到：无多策略组合资金池管理界面 |
| `vbt-size-partial-fill-reject` | 资金不足部分成交或拒单开关（allow_partial=True/False） | [官方链接](https://vectorbt.pro/features/backtesting/position-sizing/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-size-partial-fill-reject.json) | 能跑：pine.wasm 缺乏严格的可用现金封顶部分成交 vs allow_partial=False 整单拒绝控制开关；算得对：资金不足时的拒单与部分成交语义未按 VBT 规则实现；点得到：回测设置无现金不足拒单/部分成交开关 |
### C. 费用、滑点、杠杆、乘数与组合记账

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-cost-percent-fees-slippage` | 按成交额比例手续费与逆向市价滑点（fees + adverse slippage） | [官方链接](https://vectorbt.pro/features/backtesting/fees-slippage-and-leverage/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `vbt-cost-fixed-per-share-fees` | 固定每单费 + 每股/每张组合费率（fixed_fees + per-share fees） | [官方链接](https://vectorbt.pro/features/backtesting/fees-slippage-and-leverage/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-cost-fixed-per-share-fees.json) | 能跑：pine.wasm 仅支持按比例佣金，cash_per_order/cash_per_contract 均报 PINE7001 且不支持比例+固定费叠加；算得对：固定单笔费与每股费未实现；点得到：回测费用面板仅支持百分比费率，无固定费叠加项 |
| `vbt-cost-slippage-cap-and-arrays` | 按根/按标的动态滑点数组与区间封顶（array slippage + price_area_vio_mode='cap'） | [官方链接](https://vectorbt.pro/features/backtesting/fees-slippage-and-leverage/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-cost-slippage-cap-and-arrays.json) | 能跑：滑点仅支持全局常量跳数，不支持按每根流动性传入动态滑点数组或限制滑点不超出当根 OHLC 范围；算得对：未实现逐根滑点数组与 price_area_vio_mode 边界截断；点得到：界面无动态滑点模型或边界截断开关 |
| `vbt-cost-futures-multiplier-neg-price` | 期货合约乘数与零/负价格兼容（multiplier + 价差/原油负价） | [官方链接](https://vectorbt.pro/features/backtesting/fees-slippage-and-leverage/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-cost-futures-multiplier-neg-price.json) | 能跑：回测器缺少通用合约乘数参数配置与零/负价格行情验证；算得对：未实现可配置合约乘数（如 ES $50/点）与负价组合记账；点得到：回测设置无合约乘数输入框 |
| `vbt-cost-borrow-funding-stress` | 融券/资金费率与执行压力测试网格（get_break_even 盈亏平衡费率 × 延迟矩阵） | [官方链接](https://vectorbt.pro/features/backtesting/execution-stress-testing/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-cost-borrow-funding-stress.json) | 能跑：仅支持单次静态资金费率输入，不支持费用×滑点×下单延迟网格扫测及自动求解盈亏平衡费率（get_break_even）；算得对：未实现执行压力测试网格与盈亏平衡费率求解；点得到：回测面板无费率/延迟敏感性压力测试工具 |
| `vbt-acct-cash-deposits-dividends` | 组合出入金、定投（DCA）与分红现金流记账（cash_deposits 剔除入金干扰收益率） | [官方链接](https://vectorbt.pro/features/strategies/multi-strategy-portfolios/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-acct-cash-deposits-dividends.json) | 能跑：回测账户仅支持期初一次性本金，不支持回测期间定期入金/出金、分红现金流及剔除出入金后的真实收益率计算；算得对：未实现组合现金流记账与时间加权收益调整；点得到：界面无出入金计划或定投配置 |
### D. 止损、止盈、移动止盈、阶梯离场与时间止损

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-stop-sl-tp-bracket` | 止损与止盈括号单（sl_stop + tp_stop：任一触发平仓并清除另一边挂单） | [官方链接](https://vectorbt.pro/features/backtesting/stop-loss-and-take-profit/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `vbt-stop-same-bar-pessimistic` | 同根 K 线同时触达止损与止盈时的悲观优先规则（VBT 默认先判止损成交） | [官方链接](https://vectorbt.pro/features/backtesting/stop-loss-and-take-profit/) | 绿 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-stop-same-bar-pessimistic.json) | 算得对：手算断言不符: plot(np)[-1]=10.0 (expected -5)；点得到：回测面板无同根双触悲观止损优先（pessimistic）切换开关 |
| `vbt-stop-gap-fill-at-open` | 跳空越过止损价按开盘价成交（stop_exit_price='stop' 默认缺口实价成交，不按理想止损价） | [官方链接](https://vectorbt.pro/features/backtesting/stop-loss-and-take-profit/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `vbt-stop-trailing-tp` | 移动止损与移动止盈（tsl_th 盈利激活阈值 + tsl_stop 回撤追踪距离） | [官方链接](https://vectorbt.pro/features/backtesting/stop-loss-and-take-profit/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-stop-trailing-tp.json) | 能跑：执行报错: PINE9005: strategy.exit trailing stops are not supported yet.；算得对：脚本未跑通；点得到：引擎直接报 PINE9005 拒绝移动止损，界面亦无移动止盈阈值设置 |
| `vbt-stop-laddering-partial` | 阶梯分批止盈止损（stop_ladder='uniform'/'weighted'/'adaptive' 多档逐步减仓且保留保护止损） | [官方链接](https://vectorbt.pro/features/backtesting/stop-loss-and-take-profit/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-stop-laddering-partial.json) | 能跑：不支持单参数数组配置多档止盈/止损阶梯自动分批减仓（uniform/weighted/adaptive）；算得对：未实现阶梯离场引擎与剩余仓位保护止损联动；点得到：回测面板无阶梯止盈止损设置 |
| `vbt-stop-time-td-dt` | 时间止损（td_stop 按持仓时长/根数平仓；dt_stop 按日内时刻/月末到期强平） | [官方链接](https://vectorbt.pro/features/backtesting/stop-loss-and-take-profit/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-stop-time-td-dt.json) | 能跑：策略声明与内置风控无内置持仓时长止损（td_stop）或定点/期末时间强平（dt_stop）；算得对：未实现内置时间止损撮合器；点得到：回测设置无时间止损选项 |
| `vbt-stop-limit-and-reverse` | 止损触发转限价与止损反手（stop_order_type='limit' + stop_limit_delta；stop_exit_type='reverse'） | [官方链接](https://vectorbt.pro/features/backtesting/stop-loss-and-take-profit/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-stop-limit-and-reverse.json) | 能跑：止损触发仅支持市价平仓，不支持触发后转为带偏移限价单或单笔止损同时反手开反向仓；算得对：未实现 stop-limit 与 stop-reverse 组合离场；点得到：界面无止损转限价或止损反手开关 |
### E. 日内子周期、逐笔、跨周期对齐与现实回测校验

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-intraday-subbar-stop-resolution` | 用细粒度子周期（如 1m/逐笔）解析高周期信号内的止损止盈先后顺序 | [官方链接](https://vectorbt.pro/features/backtesting/intraday-and-tick-backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-intraday-subbar-stop-resolution.json) | 能跑：仅在主图周期单根 OHLC 上撮合，不支持加载更细周期或逐笔数据精确裁决柱内止损止盈先后；算得对：未实现细粒度子周期柱内撮合解析；点得到：回测设置无子周期精细撮合选项 |
| `vbt-intraday-resample-portfolio` | 组合结果重采样（pf.resample('1D') 保留逐笔订单记录并在粗周期重建净值与收益） | [官方链接](https://vectorbt.pro/features/backtesting/intraday-and-tick-backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-intraday-resample-portfolio.json) | 能跑：不支持将逐笔/分钟级回测组合重采样到小时/日频进行无损汇总分析与绘图；算得对：未实现订单记录映射与跨频率组合重建；点得到：界面无回测结果重采样频率切换 |
| `vbt-realistic-lookahead-audit` | 未来函数与不可成交价自动巡检（Realistic backtests：前视偏差、幸存者偏差与成交价越界检查） | [官方链接](https://vectorbt.pro/features/backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-realistic-lookahead-audit.json) | 能跑：缺少自动截断重跑对比的前视偏差（look-ahead bias）巡检器与不可成交价审计报告；算得对：未实现自动化前视与幸存者偏差检测；点得到：回测报告无前视风险审计提示栏 |
| `vbt-options-delta-hedge-settlement` | 期权回测（估值、Delta 对冲、到期行权与指派结算） | [官方链接](https://vectorbt.pro/features/backtesting/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-options-delta-hedge-settlement.json) | 能跑：回测器仅面向现货/线性合约，不支持期权链定价、希腊字母 Delta 对冲与到期行权指派结算；算得对：未实现期权回测模块；点得到：无期权链回测界面 |
### F. 参数优化、前向滚动、净化交叉验证与过拟合检验

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-opt-grid-random-sweep` | 大规模参数网格/条件/随机搜索（百万级组合向量化扫测） | [官方链接](https://vectorbt.pro/features/optimization/) | 红 | 待核对 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-opt-grid-random-sweep.json) | 能跑：src/panels/backtest/optimize-model.ts 当前硬上限 MAX_COMBOS=1000 且仅支持笛卡尔网格，无随机搜索与条件剪枝；算得对：1,000 组合以内网格可运行，但缺条件过滤、随机抽样与超千组合规模能力 |
| `vbt-opt-walk-forward-cv-split` | 多折滚动/扩展前向优化（@vbt.cv_split + 样本外拼接 row_stack + 指标预热窗口） | [官方链接](https://vectorbt.pro/features/optimization/time-series-cross-validation/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-opt-walk-forward-cv-split.json) | 能跑：packages/market/src/backtest-stats.ts 仅支持单次固定 70%/30%（IN_SAMPLE_SHARE=0.7）静态切分，不支持多折滚动/扩展前向重训与样本外净值拼接；算得对：未实现多折滚动前向优化与拼接样本外组合；点得到：优化面板无多折前向窗口数量、步长与预热期配置 |
| `vbt-opt-purged-embargo-cpcv` | 净化与禁运交叉验证（Purged K-Fold / Embargo / Combinatorial Purged CV 组合路径） | [官方链接](https://vectorbt.pro/features/optimization/time-series-cross-validation/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-opt-purged-embargo-cpcv.json) | 能跑：未实现重叠标签净化（Purging）、间隔禁运（Embargo）与组合净化交叉验证（CPCV）；算得对：未实现防时间序列标签泄漏的净化切分器；点得到：界面无交叉验证折数、净化与禁运间隔配置 |
| `vbt-opt-robustness-multiple-testing` | 多重检验与过拟合稳健性检验（排列打乱检验、多重测试校正、跨市场样本外门禁） | [官方链接](https://vectorbt.pro/features/optimization/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-opt-robustness-multiple-testing.json) | 能跑：缺少排列打乱重搜（permutation test）、多重检验偏差校正与跨市场自动化门禁；算得对：未实现统计过拟合检验框架；点得到：优化结果页无显著性 p 值或多重检验校正栏 |
| `vbt-opt-parameter-sensitivity` | 参数邻域敏感性检查（孤岛最优预警 vs 宽阔盈利高原） | [官方链接](https://vectorbt.pro/features/optimization/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：代码已实现邻域统计与孤岛标记，但未对照 VBT 全局单参数扰动曲线/热力图做数值验证 |
| `vbt-opt-portfolio-allocation-rebalance` | 组合权重优化与定期再平衡回测（等权/反波动率/PyPortfolioOpt/Riskfolio-Lib 对接） | [官方链接](https://vectorbt.pro/features/optimization/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-opt-portfolio-allocation-rebalance.json) | 能跑：不支持跨多资产或多策略净值曲线计算最优权重并按周期带手续费再平衡回测；算得对：未实现资产配置优化器与周期再平衡引擎；点得到：无组合配置与权重曲线面板 |
### G. 绩效风险指标、回撤/交易分析、蒙特卡洛与稀疏记录

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-analytics-sharpe-sortino-rolling` | 绩效与风险指标全集（Sharpe、Sortino、Calmar、Omega、基准对比与滚动风险指标） | [官方链接](https://vectorbt.pro/features/analytics/) | 红 | 待核对 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-analytics-sharpe-sortino-rolling.json) | 能跑：packages/market/src/backtest-stats.ts 已算年化收益/Sharpe/Sortino/买入持有基准，但缺少 Calmar、Omega、Alpha/Beta、信息比率与滚动窗口指标序列；算得对：Sharpe/Sortino/买入持有公式已实现待与 VBT 年化口径对账；Calmar/Omega/滚动指标缺失 |
| `vbt-analytics-sharpe-tests-min-track` | 夏普比率统计检验（Probabilistic / Deflated Sharpe 与最小样本期 Min Track Record Length） | [官方链接](https://vectorbt.pro/features/analytics/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-analytics-sharpe-tests-min-track.json) | 能跑：仅有固定阈值样本量提示（MIN_SAMPLE_TRADES=30、MIN_SAMPLE_HELD_DAYS=20），未实现考虑偏度/峰度的夏普统计检验与最小记录期计算；算得对：未实现 PSR/DSR/MinTRL 统计检验；点得到：报告面板无夏普置信度与最小记录期卡片 |
| `vbt-analytics-drawdown-records` | 结构化回撤事件记录（每段回撤起止/谷底/恢复时长、Top-N 区间高亮与水下曲线） | [官方链接](https://vectorbt.pro/features/analytics/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-analytics-drawdown-records.json) | 能跑：report-model.ts 仅算出全局最大回撤区间与逐点回撤，未将全部历史回撤事件抽为可筛选/排序的记录表（含恢复时长与 Top-N 列表）；算得对：缺少完整回撤记录集与平均/最长恢复期统计；点得到：无 Top-N 回撤明细表与水下曲线联动 |
| `vbt-analytics-trade-mae-mfe-edge` | 交易深度剖析（逐笔 MAE/MFE、Edge Ratio 优势比、持仓时长分布与多空拆解） | [官方链接](https://vectorbt.pro/features/analytics/) | 红 | 待核对 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-analytics-trade-mae-mfe-edge.json) | 能跑：report-model.ts 已有逐笔 maxRunup(MFE)/maxDrawdown(MAE) 字段，但缺少标准化 Edge Ratio、持仓时长分布与按条件过滤归约；算得对：单笔 MFE/MAE 字段存在，但缺 Edge Ratio 与分组交易统计 |
| `vbt-analytics-monte-carlo-risk-of-ruin` | 蒙特卡洛路径重抽样与破产风险模拟（Monte Carlo Drawdown 分布 + Risk of Ruin 触及止损/目标概率） | [官方链接](https://vectorbt.pro/features/analytics/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-analytics-monte-carlo-risk-of-ruin.json) | 能跑：无成交序列/收益序列蒙特卡洛重抽样（Bootstrap/块重抽样）与破产风险模拟器；算得对：未实现蒙特卡洛置信区间与破产概率计算；点得到：回测报告无蒙特卡洛模拟页签 |
| `vbt-analytics-records-mapped-arrays` | 稀疏事件记录与映射数组（Records / MappedArray：跨千列零稠密展开按条件过滤、重分组与归约） | [官方链接](https://vectorbt.pro/features/analytics/records-and-mapped-arrays/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-analytics-records-mapped-arrays.json) | 能跑：单次仅输出平面成交数组，不支持跨多标的/多参数稀疏事件列索引、按标签重分组（group_by）与自定义映射归约；算得对：未实现稀疏记录结构与映射数组查询引擎；点得到：界面无事件记录筛选与自定义分组聚合器 |
| `vbt-analytics-interactive-plotly-heatmap` | 交互式多子图仪表盘、月度收益日历热力图与参数热力图（pf.plot / ts_heatmap / resampler） | [官方链接](https://vectorbt.pro/features/analytics/interactive-charts/) | 红 | 待核对 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/vbt-analytics-interactive-plotly-heatmap.json) | 能跑：已有主图成交标注与净值/回撤折线，但缺少月度收益日历热力图、参数二维热力图与多资产敞口/配置堆叠图；算得对：基础净值与交易图表已存在，缺热力图与多子图组合看板；点得到：界面无月度收益日历热力图与二维参数热力图 |
### H. 向量化并行后端（Numba / Rust）、分块缓存与吞吐基准

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vbt-perf-rust-numba-parallel` | 原生编译并行内核（Numba/Rust 多列跨核并行模拟 jitted='rs', parallel=True） | [官方链接](https://vectorbt.pro/features/performance/native-rust/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-perf-rust-numba-parallel.json) | 能跑：pine.wasm 虽为 Rust 编译至 WASM，但当前按单柱单策略串行执行，缺少多列跨核并行调度与原生多线程后端；算得对：未实现跨列并行批量组合内核；点得到：界面无计算后端或并行线程数配置 |
| `vbt-perf-chunking-ray-cache` | 分块限内存执行、分布式并行（Ray/多进程）与中间指标缓存复用 | [官方链接](https://vectorbt.pro/features/performance/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/vbt-perf-chunking-ray-cache.json) | 能跑：参数优化逐组合独立重跑完整脚本，缺少共享公共指标缓存复用、分块内存控制与跨机分布式调度；算得对：未实现指标结果跨组合缓存与分块并行调度；点得到：无缓存状态或分布式算力管理界面 |
| `vbt-bench-10k-bars-grid-throughput` | 参数网格向量化吞吐基准（20 组参数 × 10,000 根 1h K 线，对标 VBT 向量化/Rust 内核） | [官方链接](https://vectorbt.pro/features/performance/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：速度基准行，不作数值对齐断言；够快：wasmtime 沙箱实测总耗时 21473.6 ms（20/20 组，均 1073.7 ms/组，需本机 Node/原生引擎复测） |
