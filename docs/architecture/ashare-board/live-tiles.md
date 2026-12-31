# 看盘「盘中」八格各用哪个件

2026-12-31 起「盘中」用组件库（KatanaUI）现成的件重搭（[#3718](https://github.com/XartLab/KATANAview/issues/3718)）。取数、口径、联动和布局不变，只换画法。

| 格子 | 原来 | 现在 |
| --- | --- | --- |
| 报头 | MarketPulse、SentimentGauge | 不变 |
| 资金轮动 | 手写的左右连线图 | TwoWayRank（新件）、RangeScrubber |
| 题材热点 | ThemeCard | 不变 |
| 连板回放 | 手写的色块梯队和时间轴 | LimitLadder、Sparkline、Scrubber |
| 封板盘口 | 手写的表和走势行 | DataGrid、Sparkline、两条 Scrubber |
| 盘中异动 | ChipGroup、DataGrid、MoveFeed | 不变 |
| 炸板回落 | DataTable（里面是 DataGrid） | 不变 |
| 预测成交 | 手写的大数和曲线 | TurnoverForecast |

## 开关

`BoardTile.tsx` 按格子编号的 `live-` 前缀打开 `LibraryViewContext`，四个 catalog 用 `useLibraryView()` 选画法。盘前、盘后和单开的分析面板仍用旧画法。用户看过说满意后，旧画法、专用样式和开关一起删；盘后与单开面板要先换过来。

小格子里的紧凑版由 `EmphasisProvider value="compact"` 给，不在产品里写样式。外框铺满格子用已有的 `kc-an-fill`。

## 跟原来不一样的地方

- 资金轮动不画连线。连线是按比例推算的，不是真的谁流到谁；现在两边各排名次，共用一个刻度。「资金流入但没涨 N 个」那句没有了，每行写涨跌幅。
- 连板回放没封住的默认收起，点「没封住 N」展开。走势只画封住的只数，不画炸板的。
- 封板盘口没有五档时按涨停池的封单额排，写首封和行业，不再列 95 行「待定」。有五档时按稳不稳排，拖门槛和时刻；按封单量看、按异动排的切换没有了，点表头排序。
- 预测成交不写「典型完成」。

## 还没做到的

- 需求 REQ-24 说最后一行露不全就不画。连板回放现在是整格滚动，底边可能切到半行；每档的只数写在档名旁。
- 报头的情绪刻度还有一段产品侧样式盖在件上；题材卡的变暗也在产品侧。
