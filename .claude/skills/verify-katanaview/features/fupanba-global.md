---
id: fupanba-global
entry: 顶栏「新建」→「从模板新建」→「全球与期货」
journey: e2e/journeys/fupanba-global.journey.ts
parity: [fupanba:Z31, fupanba:Z51, fupanba:Z86]
---
# 全球与期货

用户从模板新建「全球与期货」：全球指数、隔夜外盘、国内期货涨幅榜，每项写报价时刻。

## Sub-features

- `global-indices` 全球指数十个，分中国、亚洲、美洲、欧非四个地区；取不到的指数最新、涨跌幅、报价时刻都写 —（Z51、Z86）。
- `global-overseas` 隔夜外盘十一项，每项报价时刻，VIX 涨幅 +15.80%（Z31）。
- `global-futures` 期货涨幅榜六个品种：最新、今日、3 日、7 日、持仓、报价时刻，默认按今日涨幅排；日线不够的品种 3 日、7 日写 —（Z51、Z86）。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「全球与期货」（「A 股 · 盘后复盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-global`，七步。
走查：期货格的「排序」下拉可以换成 3 日、7 日涨幅。

## Gotchas

- 品种清单是我们自列的（对照表 Z51 写了「待核对有没有漏」），旅程不证明清单完整。
- 车道里只有 Sim 开头的英文名，真实源是新浪与腾讯，只对过响应形状。
- 旅程只断言默认排序（今日涨幅），没有切到 3 日、7 日再比。
