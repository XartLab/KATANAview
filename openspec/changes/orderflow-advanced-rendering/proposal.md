# proposal.md

## What

将 Flowsurface（GPL-3.0 源码，GitHub ~1.4K stars）和 TapeDelta 文档中的高级订单流渲染算法内化到 KATANAview。

## Why / Commitment Reference

- **兑现承诺**：KATANAview 现有 Footprint 算法被用户评价为"太差"（本对话确认），Flowsurface 的聚类算法和 TapeDelta 的信号检测是业界成熟实现。
- **承诺来源**：AGENTS.md §6（复用已有轮子）；`RENDERING_DOCTRINE.md` Level 3（Footprint 聚类、Heatmap 背景、DOM 阶梯确无成熟开源轮子，需自研）。
- **兑现 KATANAview 对 ATAS 的对齐**：ATAS 的 Footprint 聚类、Naked POC、信号标记是核心差异化功能。

## What Not To Do

- 不复制 Flowsurface 的 iced UI 层（全部丢弃）。
- 不引入 GPL-3.0 代码直接链接到 katana-app（仅提取算法逻辑，复刻到 katana-data / katana-render）。
- 不改动 Execution Gateway。
- 不引入多窗口/多屏支持（Phase 2+ 范围）。
- 不引入 Sound Effects（Phase 2+ 范围）。

## Scope

**In scope (Phase 1)**：
- ClusterKind 4 种聚类模式（BidAsk / VolumeProfile / DeltaProfile / Table）
- Naked POC 判断算法（NPoc 状态机）
- ClusterScaling 3 种强度缩放
- FootprintSummary 扩展（+delta_pct）
- TapeDelta 6 种信号检测（ABS/IMB/DIV/EXH/UA/HVN）
- CumulativeDelta 指标
- Tick-based K 线聚合（TickAggr）
- DOM ChaseTracker

**Out of scope (Phase 2+）**：
- HistoricalDepth 热图历史订单簿
- Sound Effects
- Multi-window / Multi-monitor
- Binance 历史成交回补

## Sources

- Flowsurface 源码（`/tmp/flowsurface`，已克隆）：
  - `data/src/chart/kline.rs` — ClusterKind、GroupedTrades、NPoc、FootprintSummary
  - `data/src/aggr/ticks.rs` — TickAggr
  - `data/src/aggr/time.rs` — update_poc_status、Naked POC 逻辑
  - `data/src/panel/ladder.rs` — ChaseTracker
  - `src/chart/indicator/kline/cumulative_delta.rs` — CumulativeDeltaIndicator
- TapeDelta `kline-orderbook-chart` 商业库（`/tmp/tapedelta-kline`，已克隆）：
  - `demo/src/composables/useChart.js` — `_buildSyntheticFootprint` 高斯体积分布算法
  - `demo/src/indicators/alphaTrend.js` — AlphaTrend 自定义指标完整实现（trailing stop，ratchet 机制）
  - `docs/guides/footprint-chart.md` — Footprint Chart API（3 种显示模式、信号标记、子面板）
  - `docs/guides/orderbook-heatmap.md` — Orderbook Heatmap API（price×time 矩阵、热图流式更新）
  - `docs/guides/custom-indicators.md` — Custom Indicator API（`compute` + `render` 插件接口）
  - `docs/guides/indicators.md` — 14 种内置指标（CVD、VPIN、VRVP、TPO、OI、Funding Rate、Liquidation Heatmap 等）
- TapeDelta 文档（https://tapedelta.com）：
  - ABS (Absorption): vol > 2× avg(20) AND body < 0.3× ATR
  - IMB (Imbalance Stack): bid/ask > threshold 连续 3+ levels
  - DIV (Delta Divergence): 价格创新高但 CVD 未确认
  - EXH (Exhaustion): wick_vol/body_vol > 2× AND 收盘与影线方向相反
  - UA (Unfinished Auction): 高低点 + 双方量都大 + 未推动价格
  - HVN (High Volume Node): 跨 bar 的 POC 聚集区域

## Design Notes

- 算法内化路径：Flowsurface 数据层（`data/src/`）逻辑复刻到 `katana-data`，渲染契约扩展到 `katana-render`，不碰 UI 层。
- 复用 Flowsurface 的数据模型（`KlineTrades`、`GroupedTrades`、`NPoc`）作为参考，但按 KATANAview 的序列化/传输契约重新实现。
- TapeDelta 信号检测在 `katana-render` 的 `RenderPrimitive` 层实现，新增 `SignalMarker` 变体，不改数据模型。
- Naked POC 的 update_poc_status 在 `katana-data` 层计算，NPoc 状态随 OrderflowDelta 下发到渲染层。

## Status

Draft — pending reviewer approval.
