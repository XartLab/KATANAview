---
id: fupanba-fast
entry: 顶栏「新建」→「从模板新建」→「快速涨跌」
journey: e2e/journeys/fupanba-fast.journey.ts
parity: [fupanba:Z20]
---
# 快速涨跌

用户从模板新建「快速涨跌」：四条时间流从左到右并排，各占满一屏高：涨速、跌速、大单异动、全部盘口异动。

## Sub-features

- `fast-columns` 四条并排，同一行、紧挨着（Z20）。
- `fast-feeds` 涨速（火箭发射 +6.50%）、跌速（高台跳水）、大单异动（大笔卖出 −3.40%、大笔买入）、盘中异动（默认看全部，新的在上，类型写中文名）（Z20）。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「快速涨跌」（「A 股 · 盘中盯盘」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-fast`，五步。
走查：新建后四条并排；最右那条的「看哪一类」下拉可以只看涨跌停。

## Gotchas

- 涨速、跌速取的是盘口异动里的几类，不是 5 分钟涨跌幅差分（对照表 Z09 写了，状态「部分」）；旅程只证明这四条时间流有，不证明差分。
- 异动只有最近一个交易日。
