# SUMMARY — 高级订单流渲染 PRD

## 一句话定位

KATANAview 通过内化 Flowsurface 和 TapeDelta 的高级订单流算法，在 Footprint 面板、订单簿热图、Delta/CVD 指标三个维度对齐 ATAS Professional，让专业用户在 KATANAview 也能使用与 ATAS 同级的订单流分析能力。

---

## 问题陈述

KATANAview 当前 Footprint 渲染功能与用户期望存在显著差距：
- **功能缺失**：VolumeProfile 模式、Naked POC、Delta Histogram 子面板、CVD 曲线、6 种信号标记等 ATAS Professional 级功能完全不存在
- **渲染质量不足**：热图背景、cluster alpha scaling、多面板同步等视觉能力缺失
- **算法薄弱**：无 TickAggr、无 ChaseTracker、无 Naked POC 判断、无 TapeDelta 信号检测

用户被迫使用 ATAS 或 TigerBot 进行专业订单流分析，KATANAview 失去竞争力。

---

## 目标

**3 个月内**，在 KATANAview 实现与 ATAS Professional 功能对等的订单流渲染能力。

| 维度 | 当前 | 目标 |
|------|------|------|
| Footprint 模式 | 1 种（BidAsk） | 4 种（+VolumeProfile/DeltaProfile/Table） |
| Delta 子面板 | 无 | 有，与主图同步 |
| CVD 指标 | 无 | 有，可靠段/不可靠段区分 |
| Naked POC | 无 | 有 |
| 信号标记 | 无 | 6 种 TapeDelta 信号 |
| Orderbook 热图 | 无 | 有，price×time 矩阵 |
| DOM ChaseTracker | 无 | 有，状态机+视觉追踪 |

---

## 竞品基准

**ATAS Platform Professional** — 基准竞品，所有功能以此为验收标准。
参考：TigerBot Pro（部分功能对齐）、Botcamp（基础功能）。

---

## 交付范围（Phase 1）

### P0（没有就别卖）

- Footprint Panel：4 种 ClusterKind 模式
- Delta Histogram 子面板（与主图同步）
- Naked POC 判断 + 视觉高亮
- Cluster Scaling（VisibleRange/Datapoint/Hybrid）

### P1（ATAS 差异化核心）

- CVD 指标 + 可靠性标记
- TapeDelta 6 种信号检测（ABS/IMB/DIV/EXH/UA/HVN）+ 视觉标记
- Orderbook Heatmap（price×time 矩阵背景）
- DOM ChaseTracker

### P2（体验加分）

- Large Trades 气泡标记
- Synthetic Footprint（无数据时高斯合成）
- 自定义指标 API（AlphaTrend 示例）

---

## 非交付范围（Phase 2+）

- VPIN / TPO / VRVP / Smart Ranges（SMC）
- Iceberg Detection
- Multi-window / Multi-monitor
- Sound Effects
- 多交易所数据接入

---

## 关键前提

1. **数据管道**：必须先接入 Binance `aggTrade` WebSocket 和 `depth snapshot` — 没有逐笔成交数据，所有算法都是无本之木
2. **GPU 渲染管线**：热图背景需要 GPU 加速渲染路径（当前 GPUI 2D 是否支持？）

---

## 成功指标

| 指标 | 目标 |
|------|------|
| ATAS 功能对照表覆盖率 | Phase 1 结束时 P0+P1 功能达到 80%+ |
| Footprint 渲染性能 | 200 bar 下保持 60fps |
| 功能可配置性 | 所有模式通过 RenderConfig 切换，不改代码 |
