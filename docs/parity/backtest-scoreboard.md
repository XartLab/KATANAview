# 回测对齐记分牌

本记分牌按 [Issue #3986](https://github.com/XartLab/KATANAview/issues/3986) 与 [开发循环](../contributing/dev-loop.md) 建立，只负责出题、记分、存失败现场与试验流水账，不改动任何回测引擎代码。

- **全量运行**：`pnpm scoreboard:backtest`（等价于 `node scripts/backtest-scoreboard.mjs`；无 Node 环境用 `python3 scripts/backtest-scoreboard/run_wasmtime.py`）
- **单格重跑**：`pnpm scoreboard:backtest --case=<编号>`（只跑这一格，直接打印第一处不同在哪根 K 线）
- **失败现场目录**：[backtest-failures/index.json](./backtest-failures/index.json)（每个红格自动存一份脚本、K 线、我方成交、应有成交与第一处分歧）
- **试验流水账**：[backtest-trials-summary.md](./backtest-trials-summary.md)（只追加原始记录见 [backtest-trials.jsonl](./backtest-trials.jsonl)，统一开发循环记录见 [docs/trials](../trials/README.md)）
- **本次实测运行器**：`python3 scripts/backtest-scoreboard/run_wasmtime.py (wasmtime)`（直接加载 `packages/pine-wasm/wasm/pine.wasm`）
- **记分原则**：四栏（**能跑 / 算得对 / 点得到 / 够快**）分开记，**不合成总分**；引擎忽略（含静默忽略与告警忽略）的参数算 `红`；官方文档未写清且未实导对账的标 `待核对`，不标 `绿`；需真实浏览器或本机原生硬件复测的标 `未验`。红格统一归入四类：`规则理解错` / `引擎没写` / `界面没接` / `资料没写清`。

## 新线程接手顺序（不靠聊天记录）

1. 先翻 [试验记录](../trials/README.md) 与 [流水账汇总](./backtest-trials-summary.md)，确认哪些死路已经走过。
2. 从 [失败现场索引](./backtest-failures/index.json) 或下表按 `红格分类` 挑一格（引擎线程优先挑 `引擎没写`，界面线程挑 `界面没接`）。
3. 跑 `pnpm scoreboard:backtest --case=<编号>` 看第一处不同在哪根 K 线，再对照失败现场 JSON 动手修。
4. 修完重跑该格和全量记分牌确认无回退，再用 `--log-trial` 往流水账追加一行（走不通的也记）。

## TradingView Pine Script v6 & 策略测试器（共 87 项，含红格 37 项）

| 维度 | 统计（分开记，不合成总分） |
| --- | --- |
| 能跑 | 绿 63 / 红 24 |
| 算得对 | 绿 47 / 红 28 / 待核对 7 / 未验 5 |
| 点得到 | 红 24 / 未验 63 |
| 够快 | 未验 87 |
| 红格与待核对归类 | 引擎没写 28 / 界面没接 8 / 资料没写清 7 |

### A. strategy() 声明参数

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-decl-initial-capital` | strategy(initial_capital) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-decl-qty-fixed` | strategy(default_qty_type=strategy.fixed, default_qty_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-qty-fixed.json) | 点得到：src/panels/backtest/TesterCosts.tsx 仅支持覆盖本金/手续费/滑点，无下单数量类型 UI 覆盖 |
| `tv-decl-qty-cash` | strategy(default_qty_type=strategy.cash, default_qty_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-qty-cash.json) | 点得到：src/panels/backtest/TesterCosts.tsx 无按金额下单覆盖项 |
| `tv-decl-qty-percent-of-equity` | strategy(default_qty_type=strategy.percent_of_equity, default_qty_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-qty-percent-of-equity.json) | 点得到：src/panels/backtest/TesterCosts.tsx 无按权益百分比下单覆盖项 |
| `tv-decl-commission-percent` | strategy(commission_type=strategy.commission.percent, commission_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-decl-commission-cash-per-order` | strategy(commission_type=strategy.commission.cash_per_order, commission_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-commission-cash-per-order.json) | 点得到：src/panels/backtest/TesterCosts.tsx 仅支持百分比手续费覆盖，不支持每笔固定费用 |
| `tv-decl-commission-cash-per-contract` | strategy(commission_type=strategy.commission.cash_per_contract, commission_value) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-commission-cash-per-contract.json) | 点得到：src/panels/backtest/TesterCosts.tsx 不支持每份固定手续费覆盖 |
| `tv-decl-slippage` | strategy(slippage) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-decl-pyramiding` | strategy(pyramiding) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-pyramiding.json) | 点得到：src/panels/backtest/TesterCosts.tsx 无金字塔加仓上限覆盖项 |
| `tv-decl-margin-long` | strategy(margin_long) | [官方链接](https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-decl-margin-short` | strategy(margin_short) | [官方链接](https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-decl-currency` | strategy(currency) 与跨币种换算 | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 待核对 | 红 | 未验 | 资料没写清 | [现场](./backtest-failures/tv-decl-currency.json) | 算得对：引擎记录了 strategy.account_currency 字符串，但跨币种汇率换算（convert_to_account）为空壳且无汇率数据源；需实测跨币种标的对账；点得到：回测面板无基础货币选择项 |
| `tv-decl-process-orders-on-close` | strategy(process_orders_on_close=true) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-process-orders-on-close.json) | 点得到：回测面板无收盘即成交开关 |
| `tv-decl-calc-on-every-tick` | strategy(calc_on_every_tick=true) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 绿 | 未验 | 红 | 未验 | 界面没接 | [现场](./backtest-failures/tv-decl-calc-on-every-tick.json) | 算得对：按官方文档 calc_on_every_tick 仅对实时 K 线逐笔重算生效，历史 K 线无差异；实时逐笔回测未在无头 WASM 环境中验证；点得到：回测面板无实时逐笔重算开关 |
| `tv-decl-calc-on-order-fills` | strategy(calc_on_order_fills=true) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-calc-on-order-fills.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `calc_on_order_fills` is ignored. The script runs once per bar, so an order placed after a fill cannot fill again within that bar.）；算得对：手算断言不符: trades[0].exit_bar=2 (expected 1)；点得到：回测面板无成交后重算开关 |
| `tv-decl-close-entries-rule-any` | strategy(close_entries_rule="ANY") | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-close-entries-rule-any.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `close_entries_rule` is ignored. Trades are always closed in the order they were opened (FIFO).）；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
| `tv-decl-backtest-fill-limits-assumption` | strategy(backtest_fill_limits_assumption) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-backtest-fill-limits-assumption.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `backtest_fill_limits_assumption` is ignored. A limit order fills as soon as price reaches it, with no extra ticks required.）；算得对：手算断言不符: open=1 (expected 0)；点得到：回测面板无限价单穿透跳数验证开关 |
| `tv-decl-use-bar-magnifier` | strategy(use_bar_magnifier=true) | [官方链接](https://www.tradingview.com/support/solutions/43000669285-what-is-bar-magnifier-backtesting-mode/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-use-bar-magnifier.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `use_bar_magnifier` is ignored. Orders fill on the chart's own bars; intrabar data does not refine the fills.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：回测面板无 Bar Magnifier 细粒度盘中数据选项 |
| `tv-decl-fill-orders-on-standard-ohlc` | strategy(fill_orders_on_standard_ohlc=true) | [官方链接](https://www.tradingview.com/support/solutions/43000628599-strategy-properties/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-fill-orders-on-standard-ohlc.json) | 能跑：引擎静默忽略参数（无告警）：compiler/mod.rs 接受 fill_orders_on_standard_ohlc 参数但不读取也不发告警，引擎静默忽略；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：回测面板无标准 OHLC 撮合选项（Heikin Ashi 图表场景） |
| `tv-decl-risk-free-rate` | strategy(risk_free_rate) | [官方链接](https://www.tradingview.com/support/solutions/43000681694-sharpe-ratio/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-risk-free-rate.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `risk_free_rate` is ignored. The report's risk-adjusted ratios do not use a risk-free rate.）；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
| `tv-decl-calc-bars-count` | strategy(calc_bars_count) | [官方链接](https://www.tradingview.com/pine-script-docs/language/declaration-statements/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-decl-calc-bars-count.json) | 能跑：引擎忽略参数（PINE7001: strategy(): `calc_bars_count` is ignored. The script always runs over the whole history.）；算得对：手算断言不符: plot(seen)[-1]=4.0 (expected 2.0) |
### B. 下单、平仓与撤单函数

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-fn-entry-market-reversal` | strategy.entry() 市价开仓与自动反手 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 10 项手算断言通过 |
| `tv-fn-entry-limit-stop` | strategy.entry() 限价单 limit 与止损突破单 stop | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 7 项手算断言通过 |
| `tv-fn-entry-oca-cancel` | strategy.entry() OCA 分组（strategy.oca.cancel） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-fn-entry-oca-reduce` | strategy.entry() OCA 分组（strategy.oca.reduce） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-fn-entry-alert-params` | strategy.entry() alert_message 与 disable_alert | [官方链接](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-entry-alert-params.json) | 能跑：引擎忽略参数（PINE7001: strategy.entry(): `alert_message` is ignored. Order fill alerts are not sent.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警与 webhook 未接入回测/运行中心 |
| `tv-fn-order-no-pyramiding-no-reversal` | strategy.order() 不受 pyramiding 限制、不自动反手 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-fn-order-alert-params` | strategy.order() alert_message 与 disable_alert | [官方链接](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-order-alert-params.json) | 能跑：引擎静默忽略参数（无告警）：strategy.order(..., disable_alert=true) 被引擎静默忽略且无任何告警；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警未接入 |
| `tv-fn-exit-limit-stop` | strategy.exit() 价格止盈 limit / 止损 stop / from_entry / comment_profit / comment_loss | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-fn-exit-profit-loss-ticks` | strategy.exit() 跳数止盈 profit / 止损 loss（按 syminfo.mintick） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-fn-exit-partial-qty-percent` | strategy.exit() 分批平仓 qty 与 qty_percent | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| `tv-fn-exit-trailing-stop` | strategy.exit() 移动止损 trail_price / trail_points / trail_offset / comment_trailing | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-exit-trailing-stop.json) | 能跑：执行报错: PINE9005: strategy.exit trailing stops are not supported yet.；算得对：脚本未跑通 |
| `tv-fn-exit-trailing-silent-offset` | strategy.exit() 单独传入 trail_offset / comment_trailing（静默忽略检测） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-exit-trailing-silent-offset.json) | 能跑：引擎静默忽略参数（无告警）：strategy.exit(..., trail_offset=200, comment_trailing="TR") 被引擎静默忽略且无告警；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
| `tv-fn-exit-oca-and-alerts` | strategy.exit() oca_name / alert_* / disable_alert | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-exit-oca-and-alerts.json) | 能跑：引擎忽略参数（PINE7001: strategy.exit(): `oca_name` is ignored. Orders are never grouped; each fills on its own.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警未接入 |
| `tv-fn-close-partial-and-comment` | strategy.close() 指定 id、部分平仓 qty / qty_percent、comment | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 6 项手算断言通过 |
| `tv-fn-close-immediately-and-alerts` | strategy.close() immediately=true / alert_message / disable_alert | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-close-immediately-and-alerts.json) | 能跑：引擎忽略参数（PINE7001: strategy.close(): `immediately` is ignored. The position closes on the next bar's open, as with any market order.）；算得对：手算断言不符: trades[0].exit_bar=3 (expected 2) |
| `tv-fn-close-all` | strategy.close_all() 平掉全部持仓与 comment | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-fn-close-all-immediately-and-alerts` | strategy.close_all() immediately=true / alert_message / disable_alert | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-close-all-immediately-and-alerts.json) | 能跑：引擎忽略参数（PINE7001: strategy.close_all(): `immediately` is ignored. The position closes on the next bar's open, as with any market order.）；算得对：手算断言不符: trades[0].exit_bar=3 (expected 2) |
| `tv-fn-cancel` | strategy.cancel(id) 撤销指定未成交挂单 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-fn-cancel-all` | strategy.cancel_all() 撤销全部未成交挂单 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `tv-fn-default-entry-qty` | strategy.default_entry_qty(fill_price) | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 1 项手算断言通过 |
| `tv-fn-convert-currency` | strategy.convert_to_account() / strategy.convert_to_symbol() | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-fn-convert-currency.json) | 能跑：引擎忽略参数（PINE7005: strategy.convert_to_account() is not supported. No exchange rates are available: the amount is returned unchanged, which is right only while the account and the symbol share a currency.）；算得对：功能被引擎忽略，无法产生官方规则对应行为 |
### C. 风控函数 strategy.risk.*

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-risk-allow-entry-in` | strategy.risk.allow_entry_in(strategy.direction.long / short / all) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-risk-max-position-size` | strategy.risk.max_position_size(contracts) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 1 项手算断言通过 |
| `tv-risk-max-drawdown` | strategy.risk.max_drawdown(value, type) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `tv-risk-max-intraday-loss` | strategy.risk.max_intraday_loss(value, type) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
| `tv-risk-max-intraday-filled-orders` | strategy.risk.max_intraday_filled_orders(count) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-risk-max-cons-loss-days` | strategy.risk.max_cons_loss_days(count) | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-risk-alert-message` | strategy.risk.* alert_message 参数 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 红 | 红 | 红 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-risk-alert-message.json) | 能跑：引擎忽略参数（PINE7001: strategy.risk.max_drawdown(): `alert_message` is ignored. Order fill alerts are not sent.）；算得对：功能被引擎忽略，无法产生官方规则对应行为；点得到：策略告警未接入 |
### D. 账户、持仓与汇总变量

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-var-position` | strategy.position_size / position_avg_price / position_entry_name | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-var-profit-summary` | strategy.netprofit / grossprofit / grossloss 及 *_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 6 项手算断言通过 |
| `tv-var-openprofit-equity-no-comm` | strategy.openprofit / openprofit_percent / equity（无手续费） | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-var-openprofit-equity-with-comm` | strategy.openprofit 与 equity 含入场手续费口径 | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：实测引擎 openprofit=3.0 未扣入场费 5.0 而 equity=998.0 扣了入场费，导致 equity != initial_capital + netprofit + openprofit；官方文档未明写开仓手续费是否计入 openprofit，需用 TradingView 实导 CSV 核对 |
| `tv-var-trade-counts` | strategy.closedtrades / opentrades / wintrades / losstrades / eventrades | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| `tv-var-avg-trade-and-win` | strategy.avg_trade / avg_winning_trade 及 *_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-var-avg-losing-trade-sign` | strategy.avg_losing_trade / avg_losing_trade_percent 正负号口径 | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：引擎源码注释明写「inferred; the reference does not give the sign」且返回负数 -10.0；TradingView 参考手册未明写 avg_losing_trade 正负号，需实导 TradingView 数值核对 |
| `tv-var-max-drawdown-runup` | strategy.max_drawdown / max_drawdown_percent / max_runup / max_runup_percent | [官方链接](https://www.tradingview.com/support/solutions/43000681690-max-drawdown-intrabar/) | 绿 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-max-drawdown-runup.json) | 算得对：手算断言不符: plot(mru)[-1]=0.0 (expected 200.0); plot(mrup)[-1]=0.0 (expected 20.0); plot(mdd)[-1]=0.0 (expected 100.0); plot(mddp)[-1]=0.0 (expected 10.0) |
| `tv-var-max-contracts-held` | strategy.max_contracts_held_all / _long / _short（金字塔同时持仓） | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-max-contracts-held.json) | 算得对：手算断言不符: plot(all)[-1]=3.0 (expected 5.0); plot(lng)[-1]=3.0 (expected 5.0) |
| `tv-var-margin-liquidation-price` | strategy.margin_liquidation_price | [官方链接](https://www.tradingview.com/support/solutions/43000681727-margin-calls/) | 红 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-margin-liquidation-price.json) | 能跑：引擎忽略参数（PINE7003: `strategy.margin_liquidation_price` is not supported. It is not modelled here, so it is always `na`.）；算得对：手算断言不符: plot(liq)[-1]=None (expected non-null) |
| `tv-var-closedtrades-first-index` | strategy.closedtrades.first_index（含超 9000 笔滚动窗口） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：少于 9000 笔时返回 0，但引擎 builtins.rs 硬编码恒返回 0，未验证超 9000 笔滚动丢弃边界 |
| `tv-var-opentrades-capital-held` | strategy.opentrades.capital_held（保证金占用） | [官方链接](https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/) | 绿 | 红 | 未验 | 未验 | 引擎没写 | [现场](./backtest-failures/tv-var-opentrades-capital-held.json) | 算得对：手算断言不符: plot(ch)[-1]=202.0 (expected 101.0) |
### E. 逐笔成交与持仓查询

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-ct-entry-fields` | strategy.closedtrades.entry_bar_index / entry_time / entry_price / entry_id / entry_comment | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| `tv-ct-exit-fields` | strategy.closedtrades.exit_bar_index / exit_time / exit_price / exit_id / exit_comment | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| `tv-ct-pnl-fields` | strategy.closedtrades.size / profit / profit_percent / commission | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-ct-excursion-fields` | strategy.closedtrades.max_runup / max_runup_percent / max_drawdown / max_drawdown_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-ot-entry-fields` | strategy.opentrades.entry_bar_index / entry_time / entry_price / entry_id / entry_comment | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 5 项手算断言通过 |
| `tv-ot-pnl-fields` | strategy.opentrades.size / profit / profit_percent / commission | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 待核对 | 未验 | 未验 | 资料没写清 | — | 算得对：opentrades.profit(0) 是否扣除入场手续费在官方文档未写清，需与 TradingView 实导结果核对；size 与 commission 已手算校验 |
| `tv-ot-excursion-fields` | strategy.opentrades.max_runup / max_runup_percent / max_drawdown / max_drawdown_percent | [官方链接](https://www.tradingview.com/pine-script-reference/v6/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
### F. 撮合模拟器规则

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-broker-next-bar-open` | 默认延迟一根成交（收盘下单 -> 下根开盘价成交） | [官方链接](https://www.tradingview.com/support/solutions/43000786181-broker-emulator/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 6 项手算断言通过 |
| `tv-broker-intrabar-ohlc-path` | 历史 K 线盘中 OHLC 路径假设（open 近高则 O->H->L->C，近低则 O->L->H->C） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-broker-gap-fill` | 跳空开盘穿透限价单与止损单（按跳空后开盘价成交） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 4 项手算断言通过 |
| `tv-broker-margin-reject-and-call` | 保证金不足拒单与强平（Margin Call） | [官方链接](https://www.tradingview.com/support/solutions/43000681727-margin-calls/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 3 项手算断言通过 |
| `tv-broker-ruin` | 账户权益跌破 0 爆仓停机（Ruined） | [官方链接](https://www.tradingview.com/support/solutions/43000681727-margin-calls/) | 绿 | 绿 | 未验 | 未验 | - | — | 全部 2 项手算断言通过 |
### G. 策略测试器与策略报告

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
### H. 速度基准

| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tv-speed-single-10k` | 单次回测延迟（10,000 根 1h K 线，SMA 交叉策略，中位耗时） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：速度基准行，不作数值对齐断言；够快：wasmtime 沙箱实测中位数 739.4 ms（10000 根，42 笔成交，需本机 Node/原生引擎复测） |
| `tv-speed-grid-20x10k` | 参数网格扫描耗时（10,000 根 1h K 线 × 20 组参数 4×5） | [官方链接](https://www.tradingview.com/pine-script-docs/concepts/strategies/) | 绿 | 未验 | 未验 | 未验 | - | — | 算得对：速度基准行，不作数值对齐断言；够快：wasmtime 沙箱实测总耗时 16549.2 ms（20/20 组，均 827.5 ms/组，需本机 Node/原生引擎复测） |
