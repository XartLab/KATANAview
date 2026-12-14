---
id: fupanba-limit-up-review
entry: 顶栏「新建」→「从模板新建」→「涨停复盘」
journey: e2e/journeys/fupanba-limit-up-review.journey.ts
parity: [fupanba:Z43, fupanba:Z47]
---
# 涨停复盘

用户从模板新建「涨停复盘」：连板梯队、风口题材、涨停池与回封、涨停时间流带原因。

## Sub-features

- `review-ladder` 梯队按板位分组（3、2、1 板），组头写晋级 k/n，封板率读数（Z47）。
- `review-themes` 风口题材按涨停只数排（Z47）。
- `review-pool` 涨停池两只，「回封」页签一只（Z47）。
- `review-feed` 涨停时间流：时间、几天几板、涨停原因（Z47）。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「涨停复盘」（「A 股 · 盘后复盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-limit-up-review`，七步。

## Gotchas

- Z43 另一半在 [盘后复盘](fupanba-after.md)。
- 北交所的涨停没有涨停原因（对照表 Z11 写了）；车道里涨停时间流只有沪主板与创业板两只，旅程不证明北交所那一行的写法。
