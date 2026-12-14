---
id: fupanba-theme-moves
entry: 顶栏「新建」→「从模板新建」→「题材异动」
journey: e2e/journeys/fupanba-theme-moves.journey.ts
parity: [fupanba:Z17]
---
# 题材异动

用户从模板新建「题材异动」：题材梯队与资金承接。题材按涨停家数排，涨停一只一行带原因。

## Sub-features

- `theme-rank` 「题材热点」：题材、涨停、最高板、龙头四列，按涨停家数从多到少（Z17）。
- `limit-up-reasons` 「最新涨停」：一只一行，第二行写涨停原因（Z17）。
- `lane-lack` 「资金流向」车道没有数据，写「没有数据源提供」；Z04 没挂。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「题材异动」（「A 股 · 盘中盯盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-theme-moves`，七步。
走查：新建后读「题材热点」——模拟题材 A（涨停 2、最高板 3、龙头 模拟沪主板）、模拟题材 B（1、3、模拟沪主板）；「最新涨停」两行，原因分别是「模拟题材 A+模拟题材 B」与「模拟题材 A」。

## Gotchas

- 题材名是数据源的原文，没归一（对照表 Z06 写了），旅程不断言归一。
- 车道的题材只有两个，「排序」只断言了两项的先后，不证明更多题材时的排序。
