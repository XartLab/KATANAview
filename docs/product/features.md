# 功能表：我们有没有这个功能

一个功能一行，这里是唯一的答案。[对照表](../parity/README.md)里归到某个功能的行，状态跟着这里走，不手改。

维护者填写功能、界面上的字、代码、参照和限制。`pnpm features` 和 `pnpm lint:structure` 会检查状态、测试证据和关联对照行。发现过期时，运行 `pnpm features --fix`，检查差异后随 PR 提交。合入 main 后，工作流只重算对照表统计。

- 界面上的字：跟翻译目录里的整句一字不差（空位照写，如 `{label}触发价类型`），多个用「；」隔开，而且要出自「代码」那格的文件。改了字，状态会自己掉下来。
- 测试证据：只给实际操作过该功能的 Playwright 用例加标注，如 `test('下单', { tag: '@feature:下单时带止盈止损' }, ...)`。标签写完整功能名，多个标签用字符串数组。标题、注释和未标注的操作只作查找线索。标注说明测试覆盖范围，不代表本次运行通过。
- 状态：**有**（界面上有，且有标注的操作测试）、**部分**（同上，但有限制）、**有，没点过**（界面上有，缺少标注的操作测试）、**没接界面**（只有代码）、**没有**。
- 参照：`文件 小节#编号`，小节取最细一级，如 `atas-x 7#51`、`tradingview 8.5#3`。一行只归一个功能。
- 限制：只在哪里能用、还差哪些；没有写 `—`。

找「写着没有、其实已经有」的行：`pnpm features --suspects`。

| 功能 | 状态 | 界面上的字 | 代码 | 点过它的测试 | 参照 | 限制 |
| --- | --- | --- | --- | --- | --- | --- |
| 管理交易账户和行情连接 | 部分 | 交易账户；行情数据 | `src/shell/connections/ConnectionList.tsx` | `e2e/connect-from-empty.spec.ts` | — | Bybit、MT5 还不能绑账户；币安、OKX 实盘账户只能看，下单只有模拟盘 |
| 下单时带止盈止损 | 部分 | 止盈止损 | `src/panels/order-ticket/ExitFields.tsx` | `e2e/journeys/j06-plan-and-order.spec.ts`；`e2e/journeys/j07-manage-and-reconcile.spec.ts` | tradingview 8.5#4；atas-x 7#45 | 各一档。入口：下单面板。A 股：模拟账户可用，按整手、涨跌停和 T+1；QMT 实盘不能随单带。永续：OKX 随单附带。验证：`pnpm test:exits` |
| 按百分比设止盈止损 | 有，没点过 | 按 % 设止盈止损 | `src/panels/order-ticket/ExitFields.tsx` | — | — | — |
| 出场模板 | 有，没点过 | 出场策略模板 | `src/panels/order-ticket/ExitFields.tsx`；`src/panels/ledger-tables/exit-templates.ts` | — | atas-x 7#51 | 下单时只能套单档模板；多档模板在保护框里用。照 [ATAS 说明](https://help.atas.net/en/support/solutions/articles/72000636862)；ATAS 没写套用后要不要确认，我们点「确认」才重发 |
| 分档止盈止损 | 部分 | 保护仓位；多级 | `src/panels/ledger-tables/ProtectDialog.tsx` | `e2e/journeys/j06-plan-and-order.spec.ts` | atas-x 7#46 | 本机加密模拟盘与 OKX 永续净持仓，最多 4 档。入口：持仓表「保护仓位」。照 [ATAS 说明](https://help.atas.net/en/support/solutions/articles/72000636862)；ATAS 没写换档先撤还是先挂，我们先挂新、确认后撤旧，免得中途没有止损。A 股不支持，会当场说明。验证：`pnpm test:exits` |
| 手动保本 | 有，没点过 | 保本（止损移到开仓价） | `src/panels/chart/trade/trade-menu.ts` | — | atas-x 7#30 | — |
| 自动保本 | 部分 | 自动保本 | `src/panels/ledger-tables/AutoStopFields.tsx` | `e2e/journeys/j06-plan-and-order.spec.ts` | atas-x 7#47 | 照 [ATAS 说明](https://help.atas.net/en/support/solutions/articles/72000636862)：到触发距离移到开仓均价加偏移，只移一次。入口：保护框、下单面板、模板。A 股：模拟账户可用；QMT 不支持。永续：OKX 由本机服务盯价改单，服务关了就不再移。验证：`pnpm test:exits` |
| 移动止损 | 部分 | 移动止损 | `src/panels/ledger-tables/AutoStopFields.tsx` | `e2e/journeys/j06-plan-and-order.spec.ts` | atas-x 7#48；tradingview 8.5#3 | 照 [ATAS 说明](https://help.atas.net/en/support/solutions/articles/72000636862)：走满「移动」后，每走一步跟着移。ATAS 没写起点，我们从开仓均价算，已有浮盈才开的从现价算，不一次补到位。入口：保护框、下单面板、模板。A 股：模拟账户可用；QMT 不支持。永续：OKX 由本机服务盯价改单，服务关了就不再移。验证：`pnpm test:exits` |
| 手动改保护单后暂停自动止损 | 有，没点过 | 观察模式：你手动改过止盈或止损，自动保本和移动止损先停着。 | `src/panels/ledger-tables/ProtectDialog.tsx` | — | — | 照 [ATAS 说明](https://help.atas.net/en/support/solutions/articles/72000636862)：手动改止盈或止损都停，点「重新启动」才继续。图上拖线、保护框改价、热键都算。A 股模拟账户与永续相同。验证：`pnpm test:exits` |
| 止盈止损触发价类型 | 有，没点过 | {label}触发价类型 | `src/panels/order-ticket/ExitFields.tsx` | — | atas-x 7#15 | 看交易所支持哪几种 |
| 算法拆单 | 有，没点过 | 单型；间隔（秒） | `src/panels/order-ticket/SliceFields.tsx` | — | qmt 9#A01；qmt 9#A02；qmt 9#A04；qmt 9#A06；institutional 4#D08；institutional 4#D13；talos 1#T02；talos 1#T04 | OKX 原生的 TWAP、冰山、追单，另有回撤单和用追单平仓；没有 VWAP、按成交量比例拆。OKX 的子单在「母子单进度」里逐张看，只能停父单；本机模拟只记父单进度，不列子单。A 股没有。`pnpm test:slices` 验证永续五种单型和 A 股拒绝 |
| 母子单进度 | 有，没点过 | 母单；执行进度 · 已成 / 目标 | `src/panels/ledger-tables/OrderProgressCell.tsx`；`src/panels/ledger-tables/orders-columns.tsx`；`src/panels/ledger-tables/OrderProgressTable.tsx`；`src/panels/ledger-tables/OrderTraceDialog.tsx` | — | talos 1#T03 | `pnpm test:order-progress` 验证 A 股、Crypto 模拟台账，以及 OKX 拆单的原始回报。需有父号和目标量，未验证上游引擎回传。见 #1992 |
| 按品种下钻成交成本 | 部分 | 成交与成本视图；品种；执行方式；查看订单追踪 | `src/panels/run-center/strategy/CostPane.tsx`；`src/panels/run-center/strategy/execution-cost.ts` | `e2e/run-center-cost-app.spec.ts` | talos 2#A01 | 运行中心「成交与成本」→ 品种 → 批次 → 订单 → 查看订单追踪。没有关联台账记录时不提供追踪。`pnpm test:execution-cost` 验证 A 股、Crypto 模拟台账。见[分支与联动](./talos-cost-path.md)和 #2627 |
| 单笔复盘成交定位 | 部分 | 单笔复盘；本笔成交时间线；本笔成交；还原时段 | `src/shell/trade-review/TradeReview.tsx`；`src/shell/trade-review/TradeChart.tsx` | `e2e/journeys/j06-plan-and-order.spec.ts` | — | 已平仓交易逐笔联动，缺少对应 K 线时不吸附到其他时刻。选区不改变整笔结算 |
| 算法执行分析 | 部分 | 执行分析；场所分析；订单追踪；策略盈亏；今日执行损耗；损耗分组；执行期成交参与率；成交后表现；组合资产；持仓偏离归因；异常订单；账户浮盈核对；当前订单核对；跨账户敞口；敞口成分；本单执行损耗；限额与回撤；机器人待处理原因；下单时盘口；策略基准；按策略；执行方式；成交后观察价；异常优先 | `src/panels/run-center/RunCenterBody.tsx`；`src/panels/run-center/strategy/ExecutionAnalytics.tsx`；`src/panels/run-center/strategy/StrategyContributions.tsx`；`src/panels/run-center/strategy/interval-cost.ts`；`src/panels/run-center/strategy/StrategyBenchmarks.tsx`；`src/panels/run-center/strategy/strategy-benchmarks.ts`；`src/panels/run-center/strategy/use-strategy-benchmarks.ts`；`src/panels/run-center/strategy/interval-query.ts`；`src/panels/run-center/strategy/portfolio-drift.ts`；`src/panels/run-center/strategy/IntervalDetail.tsx`；`src/panels/run-center/strategy/PortfolioMatrix.tsx`；`src/panels/run-center/strategy/ExecutionCheck.tsx`；`src/panels/run-center/strategy/AccountExposure.tsx`；`src/panels/run-center/strategy/ExecutionIssues.tsx`；`src/panels/run-center/strategy/ExecutionBook.tsx`；`src/panels/run-center/strategy/VenueResults.tsx`；`src/panels/run-center/strategy/ExecutionLatency.tsx`；`src/panels/run-center/strategy/use-execution-data.ts`；`src/panels/run-center/strategy/market-breakdown.ts`；`src/panels/run-center/strategy/PortfolioAssets.tsx`；`src/panels/run-center/strategy/strategy-positions.ts`；`src/panels/run-center/strategy/portfolio-exposure.ts`；`src/panels/ledger-tables/OrderProgressTable.tsx`；`src/panels/run-center/strategy/analysis-engine.ts`；`src/panels/run-center/strategy/execution-cost.ts` | `e2e/run-center-cost-app.spec.ts` | talos 1#T07；talos 2#A02；talos 2#A03；talos 2#A04；talos 2#A06；talos 2#A07；talos 2#A08；talos 2#A09；talos 2#A10；talos 2#A11；talos 2#A12；talos 2#A13；talos 3#P02；talos 3#P04；talos 3#P05；talos 4#R01；talos 4#R02；talos 4#R03；talos 4#R06；talos 4#R08；talos 5#S04 | 按执行方式、交易场所、品种、计价币和基准分别核对。缺费用不排名，成交后观察价按已覆盖成交额加权。逐笔覆盖、父号或事件时间不足时不推算。行情可用率只计查看期间。权重偏离不含风险因子归因。见[计算边界](./talos-cost-path.md) |
| 篮子单 | 没有 | — | — | — | — | #2445 |
| 按账户导出全部订单报告 | 有，没点过 | 导出订单报告 | `src/panels/orders/spec.tsx`；`src/panels/orders/OrderReportDialog.tsx`；`src/panels/orders/order-report.ts` | — | — | 原订单表工具条；按所选账户导出台账全部已生效委托与拒绝意图，包括未显示的历史、母子单与原始数量，不向场所补历史。`src/agent/order-report.test.tsx` 分别验证 A 股、Crypto 模拟台账；#2317 的其他报表统一字段、预设未做。参照 [Talos Treasury & Settlement](https://www.talos.com/our-solutions/treasury-and-settlement)（2026-12-30 查公开页） |
