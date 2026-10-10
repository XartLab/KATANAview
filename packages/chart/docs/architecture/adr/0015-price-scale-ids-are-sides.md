# 0015 — 价格轴的 id 指边，主价格轴能放左或右，一边一列

**状态：** 已采纳 · **来源：** 2026-10-10，Claude 在 KatanaConsole #211 里提出，PR #217 评审时采纳（理由：每侧一条可见价格轴、其余价格轴叠加不显示，正是 lightweight-charts 的 priceScaleId 模型，引擎接口本来就照它）

## 背景

#144 加了左价格轴：序列的 `priceScaleId: 'left'` 放在左轴上，主价格轴固定在右。#211 要让主价格轴也能放到左边（TradingView 价格轴菜单里的
Move scale to left / right），并能把所有价格轴合并成一条（Merge All Scales Into One）。照原来的做法，`'left'` 是「左轴」、`'right'` 是
「主图价格轴」，主价格轴一搬到左边，这两个 id 的意思就对不上了。

参考（2026-10-10 读）：

- **lightweight-charts**：`priceScaleId` 的 `'left'`、`'right'` 就是左右两边各一条价格轴，序列放在哪一边的轴上就用哪个 id；
  左右轴各有自己的选项（`leftPriceScale`、`rightPriceScale`）。
- **TradingView Charting Library**（文档 Price-Scale 页）：价格轴上有 Move scale to left / right；比较时能选 New price scale，
  最多 8 条；帮助中心「merge all price scales into one」：Merge All Scales Into One → On The Left / On The Right，合成一列。

## 决定

- **`priceScaleId` 的 `'left'` / `'right'` 指的是边**，不是哪条轴。新选项 `priceScale.side`（默认 `'right'`）定主价格轴在哪一边：
  跟它同一边的序列共用主价格轴，另一边的序列放在副价格轴上。主价格轴换了边，谁共用主轴、谁在副轴跟着换，序列的 id 不用改。
- **一边只有一列价格轴**：主价格轴一列、副价格轴一列，不像 TradingView 一边叠好几条。别的 id 仍是不画坐标轴的叠加轴。
- **宿主管着把图层映射到 id**：Console 的比较品种存的是「放在主图价格轴还是新价格坐标轴」，换成 id 时主图价格轴 → 主价格轴那一边，
  新价格坐标轴的第一个 → 另一边。合并所有价格轴 = 主价格轴放到选的那边，新价格坐标轴上的比较品种改回主图价格轴；引擎里没有「合并」这个动作。
- 引擎里主价格轴的刻度与标签画在 `side` 那一列，管全部窗格；副价格轴（只有主图那一格）在对面。两列的底色与轴线都在轴那一层里铺。
- `chart.regionAt(x, y)` 告诉宿主一个点落在哪（绘图区、价格轴的哪一边哪一格、主轴还是副轴、时间轴……），价格轴上右键弹什么菜单由宿主定。

## 后果与取舍

- 只能有一条副价格轴；Console 里新价格坐标轴的第二个起仍是不画坐标轴的叠加轴。要叠几条再说。
- TradingView 那种一侧叠多条可见价格轴不在这个模型里，对齐表 5.11 保持「部分」；真要做时另写 ADR 取代这一条。
- 换 `side` 时序列的 id 没变但归属变了，图上的副价格轴重新建（范围重新贴合），不保留手动缩放的状态。
- 不留兼容：`'left'` 不再恒等于「左价格轴」，只在主价格轴默认放右时才是。

## 不变量

- `priceScaleId` 等于 `priceScale.side` 的序列共用主价格轴；等于另一边的序列在副价格轴上；别的 id 是叠加轴。
- 没有序列放在副价格轴上时，那一列的宽是 0、不画。
