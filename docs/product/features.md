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
| 下单时带止盈止损 | 部分 | 止盈止损 | `src/panels/order-ticket/ExitFields.tsx` | `e2e/journeys/j06-plan-and-order.spec.ts`；`e2e/journeys/j07-manage-and-reconcile.spec.ts` | tradingview 8.5#4；atas-x 7#45 | 止盈止损各一档 |
| 按百分比设止盈止损 | 有，没点过 | 按 % 设止盈止损 | `src/panels/order-ticket/ExitFields.tsx` | — | — | — |
| 出场模板 | 有，没点过 | 出场策略模板 | `src/panels/order-ticket/ExitFields.tsx`；`src/panels/order-ticket/exit-templates.ts` | — | atas-x 7#51 | 模板里没有多档、保本、移动止损 |
| 分档止盈止损 | 部分 | 保护仓位；添加档位 | `src/panels/ledger-tables/ProtectDialog.tsx` | `e2e/journeys/j06-plan-and-order.spec.ts` | atas-x 7#46 | 只在本机加密模拟盘，最多 4 档 |
| 手动保本 | 有，没点过 | 保本（止损移到开仓价） | `src/panels/chart/trade/trade-menu.ts` | — | atas-x 7#30 | — |
| 自动保本 | 没有 | — | — | — | atas-x 7#47 | 在做：#845 |
| 移动止损 | 没接界面 | — | `packages/service/src/exchanges/okx/trade/direct.ts` | — | atas-x 7#48；tradingview 8.5#3 | 只认得、能撤 OKX 上已有的，不能下；在做：#845 |
| 止盈止损触发价类型 | 有，没点过 | {label}触发价类型 | `src/panels/order-ticket/ExitFields.tsx` | — | atas-x 7#15 | 看交易所支持哪几种 |
| 算法拆单 | 没接界面 | — | `packages/service/src/exchanges/okx/trade/direct.ts` | — | qmt 9#A01；qmt 9#A02；qmt 9#A04；qmt 9#A06；institutional 4#D08；institutional 4#D13 | 能撤 OKX 上已有的冰山、TWAP、追单，不能下；k-atana 引擎有 TWAP；在做：#2445 |
| 母子单进度 | 有，没点过 | 母单；执行进度 · 已成 / 目标 | `src/panels/ledger-tables/OrderProgressCell.tsx`；`src/panels/ledger-tables/orders-columns.tsx`；`src/panels/ledger-tables/OrderProgressTable.tsx`；`src/panels/ledger-tables/OrderTraceDialog.tsx` | — | — | `pnpm test:order-progress` 验证 A 股、Crypto 模拟台账。需有父号和目标量，未验证上游引擎回传。见 #1992 |
| 按品种下钻成交成本 | 有，没点过 | 成交与成本视图；品种；查看订单追踪 | `src/panels/run-center/strategy/CostPane.tsx`；`src/panels/run-center/strategy/execution-cost.ts` | — | — | 运行中心「成交与成本」→ 品种 → 批次 → 订单 → 查看订单追踪。没有关联台账记录时不提供追踪。`pnpm test:execution-cost` 验证 A 股、Crypto 模拟台账。见[分支与联动](./talos-cost-path.md)和 #2627 |
| 篮子单 | 没有 | — | — | — | — | #2445 |
