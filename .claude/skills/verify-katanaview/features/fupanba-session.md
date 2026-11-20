---
id: fupanba-session
entry: 顶栏「新建」→「从模板新建」→「盘中动态」
journey: e2e/journeys/fupanba-session.journey.ts
parity: [fupanba:Z19]
---
# 盘中动态

用户从模板新建「盘中动态」：盘中明细表，指数、涨跌停统计与涨跌家数、涨停池、板块排行、炸板池。

## Sub-features

- `session-indices` 「A 股指数」九只，涨跌幅带正负号（Z19）。
- `session-breadth` 「市场宽度」：涨停家数、跌停家数读数，上涨 / 平盘 / 下跌三段占比（Z19）。
- `session-pools` 「涨停池」两只（连板 3、1）；左下格预选炸板，「回封」页签（Z19）。
- `session-rank` 「板块排行」按涨幅从高到低（Z19）。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「盘中动态」（「A 股 · 盘中盯盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-session`，七步。
走查：新建后读各格；涨停池里模拟沪主板 3 板、模拟创业板 1 板；板块排行 模拟行业 C +2.30%、机器人 +1.90%、半导体 −2.10%。

## Gotchas

- 「涨停家数 66、跌停家数 20」是模拟数据里写的数，跟顶上状态条的涨停 2、跌停 1（来自涨停池）对不上，旅程各读各的。
- 同一份看板里「涨停池」叫同一个名字的格子有两个（涨停池、炸板池），按格号定位。
