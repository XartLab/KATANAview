# 回测对齐试验流水账汇总

本表由 `docs/parity/backtest-trials.jsonl`（只追加、不改旧行）自动生成，统一遵循 [开发循环](../contributing/dev-loop.md) 与 [试验记录](../trials/README.md)。

- **原始流水账**：[backtest-trials.jsonl](./backtest-trials.jsonl)
- **追加命令**：`pnpm scoreboard:backtest --log-trial --case=<编号> --change="..." --before="..." --after="..." --category=<规则理解错|引擎没写|界面没接|资料没写清> --outcome=<留|弃> --conclusion="..."`
- **累计试验条数**：7 条（其中留 5 / 弃 2）

| 时间 | 提交 | 格子编号 | 改了什么 | 改前 | 改后 | 失败类别 | 结果 | 结论与避坑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2027-01-02T10:12:00Z | `acba20a07` | `tv-risk-max-intraday-filled-orders` | 初版探针假设触及当日最大成交笔数上限仅拒新单、保留已有持仓 | 未建档 | 算得对=红（实测 position_size=0、closed=2，与初版预期 10 股不符） | 规则理解错 | 弃 | 核对 TradingView 官方文档确认触及上限会撤挂单并平掉全部持仓；修正预期后转绿。下次先逐字查官方文档再手算，不凭直觉。 |
| 2027-01-02T10:15:00Z | `acba20a07` | `tv-risk-max-cons-loss-days` | 初版探针在连亏两日用例中混入跨日未平持仓导致平仓日归属混淆 | 未建档 | 算得对=红（跨日结算笔数与初版手算不一致） | 规则理解错 | 弃 | 改为每日独立日内开平形成干净两连亏后实测通过。下次风控探针用极简独立单，避免跨日边界耦合。 |
| 2027-01-02T10:25:00Z | `acba20a07` | `tv-var-max-drawdown-runup` | 用盘中冲高 120(+200) / 下探 90(-100)、收盘回 100 的 4 根 K 线探针实测 pine.wasm | 未建档 | 能跑=绿，算得对=红（引擎返回 mru=0/mdd=0，但 trades[0] 已记 max_runup=200/max_drawdown=100） | 引擎没写 | 留 | 实证策略级 max_drawdown/max_runup 只按收盘权益算、漏算盘中极值，已存失败现场供引擎线程直接修。 |
| 2027-01-02T10:28:00Z | `acba20a07` | `tv-var-max-contracts-held` | pyramiding=3 先买 2 股再加买 3 股共持 5 股探针实测 pine.wasm | 未建档 | 能跑=绿，算得对=红（引擎返回 max_contracts_held_all=3、long=3，应为 5） | 引擎没写 | 留 | 证实引擎按单笔而非累计持仓算最大合约数，留为固定红格与失败现场。 |
| 2027-01-02T10:30:00Z | `acba20a07` | `tv-var-opentrades-capital-held` | margin_long=50 下买入 2 股@101 探针实测 pine.wasm | 未建档 | 能跑=绿，算得对=红（引擎返回 202.0 名义价值，应为 101.0 占用保证金） | 引擎没写 | 留 | 证实 opentrades.capital_held 未乘保证金比例，留为固定红格与失败现场。 |
| 2027-01-02T10:35:00Z | `acba20a07` | `tv-decl-fill-orders-on-standard-ohlc` | 审计 compiler/mod.rs 发现 3 处静默忽略（fill_orders_on_standard_ohlc、disable_alert、单传 trail_offset） | 未建档 | 能跑=红，算得对=红（0 告警但功能完全未生效） | 引擎没写 | 留 | 按 #3986 规矩，引擎悄悄忽略的参数一律标红并落盘失败现场，不许放过。 |
| 2027-01-02T11:20:00Z | `731740bfb` | `all-tv-87` | 落地完整 TradingView 87 格记分牌、红格四分类、自动失败现场与单格重跑命令 | 无自动失败现场与单格重跑 | 能跑 绿 63 / 红 24；算得对 绿 47 / 红 28 / 待核对 7 / 未验 5；点得到 红 24 / 未验 63；全部红格已自动生成失败现场 | 引擎没写 | 留 | 换新线程只读仓库里的记分牌、流水账和失败现场即可挑下一格，不靠聊天记录；界面回放留到第二个 PR。 |
