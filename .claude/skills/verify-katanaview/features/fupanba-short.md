---
id: fupanba-short
entry: 顶栏「新建」→「从模板新建」→「短线盯盘」
journey: e2e/journeys/fupanba-short.journey.ts
parity: [fupanba:Z16]
---
# 短线盯盘

用户从模板新建「短线盯盘」：十格，顶上市场状态条，下面涨跌分布、资金、云图、涨停生态、关注度、大盘直播、连板梯队、板块排行、涨速跌速。

## Sub-features

- `short-template` 十格都在，各格叠的页签：资金流向 / 个股资金，行业云图 / 概念云图，最新涨停 / 回封 / 涨停池，人气榜 / 飙升榜 / 题材热点，大盘直播 / 盘中异动，涨速 / 跌速（Z16）。
- `short-data` 有数的格子：十一档涨跌分布、连板梯队（3 板、晋级 1/1）、板块排行三行、云图各三格、最新涨停两只、回封一只、涨停池两只、题材热点、盘中异动、涨速（火箭发射）、跌速（高台跳水）。
- `lane-lack` 资金流向、个股资金、人气榜、飙升榜、大盘直播：车道没有这几个数据集，格子写「没有数据源提供」；Z04、Z05、Z14 因此没挂。Z16 只挂「模板在、有数的格子读得出数」。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「短线盯盘」（「A 股 · 盘中盯盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-short`，八步。
探索式走查：新建后逐格点页签，读法同 [综合看盘](fupanba-live-desk.md)；云图的格子是 `data-slot="heatmap-cell"`，名字加涨跌幅写在 aria-label 里。

## Gotchas

- 同一格里切页签，格头的名字跟着变；旅程按格号（`data-tile`）定位。
- 五个页签车道缺数据，旅程把它们记进 manifest 的 todo，不当失败。哪天模拟行情补上了数据集，`hasLaneData` 返回 true、这几格要补断言，再挂对应的行。
