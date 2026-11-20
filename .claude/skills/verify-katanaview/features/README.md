# KATANAview 功能地图

从用户视角记工作台的主要功能：是什么、怎么进、怎么用 agent-browser 走、看到什么算成功。实现细节不写在这里，走的时候现查。
第一版只记最主要的五条（2026-11-19，main `e63bf8c`），2026-11-21 加「A 股看板」；别的功能走到了再加，照同一个格式。
`pnpm verify map` 读每个功能文件文首的 frontmatter，列出哪些功能有可跑的旅程、对齐表里写「有」的行有多少挂了旅程。

## 基线

- 照 [SKILL.md](../SKILL.md)：`pnpm verify doctor` 全绿，`pnpm verify launch`（探索）或 `launch --lane`（比数、跑旅程）起环境，agent-browser 走查再 `ab_open`。
- 本机服务里有一个「模拟行情」连接（没有就走 [首次打开与连接](first-open-connect.md) 加上）。品种用 `SIM1`（模拟永续 `SIM1USDT.P`）。
- 下单类的功能要一个加密市场的模拟盘账户（[下单](place-order.md) 里有开法）。
- 视口 1600×900，中文界面，默认工作区（图表 / 自选 / 品种详情 / 市场深度+仓位+订单+账户）。

## 每个功能文件的格式

文首 frontmatter（`pnpm verify map` 读它）：`id`、`entry`（入口）、`journey`（`e2e/journeys/` 下对应的旅程文件，没有写 `none`）、`parity`（挂的对齐表行，`文件名:行号`，如 `fupanba:Z07`；只挂旅程真的断言了的、状态是「有」的行）。

然后一级标题 + 一段话说用户看得见的行为，再固定四节：

1. `Sub-features`：短 id + 一句话。
2. `How to get to it (user POV)`：每一个入口。
3. `Driving it with agent-browser`：以「前置：」开头；每条是「用户动作 → 确切命令 → 能观察到的结果」。
4. `Gotchas`：会浪费一次走查、或让结果不算数的坑。

## 功能

- [首次打开与连接](first-open-connect.md)：开屏页 → 工作台 → 连上行情。
- [选品种](pick-symbol.md)：品种搜索、快速换品种、联动组里别的面板跟着换。
- [格子与面板](pane-layout.md)：加面板、切标签、最大化、关闭、面板菜单。
- [下单](place-order.md)：连接交易账户、开模拟盘、图上快捷买卖、平仓、订单与仓位表。
- [设置与外观](settings-appearance.md)：主菜单 → 设置 → 主题。
- [A 股看板](ashare-board.md)：从模板新建「A 股盘面」，涨停梯队、热门板块、金额写法。
- 复盘吧对照表（`docs/parity/fupanba.md`）状态「有」的行，一个看板模板一份，各自的旅程在 `e2e/journeys/fupanba-*.journey.ts`（车道的模拟数据缺资金流向、人气榜、财经快讯、分时，对应的行没挂）：
  [综合看盘](fupanba-live-desk.md)、[短线盯盘](fupanba-short.md)、[题材异动](fupanba-theme-moves.md)、[盘中动态](fupanba-session.md)、[快速涨跌](fupanba-fast.md)、[大盘云图](fupanba-market-map.md)、
  [盘前准备](fupanba-pre.md)、[盘后复盘](fupanba-after.md)、[涨停复盘](fupanba-limit-up-review.md)、[全球与期货](fupanba-global.md)、[看板工作台](fupanba-workbench.md)。

## 已走过的记录

| 日期 | 提交 | 走了哪些 | 记录 |
| --- | --- | --- | --- |
| 2026-11-19 | main `e63bf8c` | 前四条走完，「设置与外观」只走到设置对话框 | #2141 |
