---
id: fupanba-market-map
entry: 顶栏「新建」→「从模板新建」→「大盘云图」
journey: e2e/journeys/fupanba-market-map.journey.ts
parity: [fupanba:Z21]
---
# 大盘云图

用户从模板新建「大盘云图」：行业板块铺成云图、按涨跌着色，右边是指数与涨跌结构。

## Sub-features

- `map-industry` 「行业云图」：每个板块一个格子，名字加涨跌幅；涨的同色、跌的另一种色，格子挨着铺满（Z21）。
- `map-concept` 「概念云图」页签换一批概念板块（Z21）。
- `map-side` 右边「A 股指数」九只、「市场宽度」十一档分布。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「大盘云图」（「A 股 · 盘中盯盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-market-map`，七步。
走查：云图格子是 `data-slot="heatmap-cell"`；顶上两个下拉「大小来自」「颜色来自」可以换指标。

## Gotchas

- 对照表写「按市值铺满一屏」：旅程断言横向铺满这一格（外框宽占 97%）、格子无缝；竖向只记不断言：车道三个板块的云图高 240 像素，只占这一格高的 32%，真实 80 个板块时怎么排没验证（待核对）。
- 「大小来自市值」没有换成别的指标再比大小，旅程不证明按市值分大小。
