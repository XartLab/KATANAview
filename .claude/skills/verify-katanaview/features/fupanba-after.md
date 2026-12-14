---
id: fupanba-after
entry: 顶栏「新建」→「从模板新建」→「盘后复盘」
journey: e2e/journeys/fupanba-after.journey.ts
parity: [fupanba:Z41, fupanba:Z42, fupanba:Z43, fupanba:Z45]
---
# 盘后复盘

用户从模板新建「盘后复盘」：收盘后回看。九格：市场状态条、复盘总结、市场宽度（含情绪分）、题材热点与板块排行、涨停梯队、涨停池、亏钱效应、龙虎榜、明日验证与期指持仓与公告。

## Sub-features

- `after-glance` 收盘速览：顶上条写上证指数点位涨幅、涨停 · 炸板 · 跌停 2 / 1 / 1、封板率、两市成交额、最高连板（Z41；没有「昨日对比」，旅程不证明）。
- `after-mood` 情绪与盈亏效应：情绪分 57 偏强加六个维度，涨跌幅分布，涨停池换成「昨日涨停」看今天的表现（Z42）。
- `after-tables` 题材热点、连板梯队、亏钱效应（跌停池）、龙虎榜（净买入带正负号，点一只票席位页签出买入榜）（Z43 的盘后复盘这一半）。
- `after-futures` 「期指持仓」：每合约多空前 20 汇总（IF2611、IF2612）加逐名次明细（会员名、持买、增减）（Z45）。
- `lane-lack` 「复盘总结」「明日验证」是 Agent 写稿的格子，车道没接 Agent，写「还没有稿」；Z40、Z46 本来是「部分」，不挂。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「盘后复盘」（「A 股 · 盘后复盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-after`，八步。
走查：最后一格切「期指持仓」，上表两行、下表十行；涨停池的「池子」下拉选「昨日涨停」。

## Gotchas

- Z43 写的是「盘后复盘」与「涨停复盘」两张看板：这里断言前一张，后一张在 [涨停复盘](fupanba-limit-up-review.md)，两份都挂 Z43。
- 一格里有两张表（期指持仓）时，表头按表分开读，旅程用 `.kc-an-grid` 的序号取。
- 期指持仓的真实数据源（中金所文件）只对过响应形状，车道里是模拟的。
