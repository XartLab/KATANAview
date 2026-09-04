# FEATURE-SPEC：订单簿热图（v2 · 复刻 TapeDelta Orderbook Heatmap）

> v2 依据：TapeDelta Web App → Indicators → Orderbook Heatmap (depth)；Charting Library → Orderbook Heatmap；
> 截图 `heatmap-combo-01.png`（热图格子直接标量 `4.2M`，footprint chip 叠在上面）、`orderbook-heatmap-01.png`。

| 项目 | 内容 |
|------|------|
| Feature | 画在蜡烛/footprint 之后的 price × time 深度热图 |
| Priority | P1 |

---

## 1. 视觉

- 每列 = 一个时间片（与 K 线周期对齐），每行 = 一个 tick 档；单元格亮度 = 该时刻该价位的挂单量。
- **亮竖带** = 挂单墙（下方 bid 墙 / 上方 ask 墙）；亮后变暗 = 被吃掉或撤单；价格与下一道墙之间的黑区 = 真空。
- 调色板（Color Scheme）：**Viridis**（默认）、Thermal、Ocean、Plasma、Inferno、Cyan Fire、Green Glow、Magma。
  Charting Library 层另有 `red-green`（bid 绿 / ask 红）、`blue-yellow`、`mono`。
- 强度范围：默认自适应（95 分位）；可手动 min/max（Mobile：Full / Soft / Medium / Sharp 预设 + 双滑杆）。
- 顶栏 **Heatmap 可见度滑杆**：控制热图整体透明度/灵敏度。
- 格子够大时**直接标量**（`4.2M`、`10.7M`），10px 等宽 `#B8BEC8`；墙格用高亮色底 + 白字。
- **Depth Profile**（默认关）：图右缘水平 profile，累计 bid（下）/ ask（上）；Profile Source = OB Heatmap / Orderbook Exchange；
  Brightness Dim 60% / Soft 80% / Normal 100% / Bright 140% / Vivid 180%；Length 30–200%。
- **Wall Signals**（默认关）：在图上标注显著挂单墙；Qualified Swing Only（服务端过滤）；**Magnifier**（默认开）：悬停格子 tooltip 显示该价位挂单量。

## 2. 数据

- 初始：`setHeatmap(matrix Float32, rows, cols, xStart, xStep, yStart, yStep)`，行主序 `matrix[col * rows + row]`。
- 实时：`appendHeatmapColumn(values, colTimestamp, yStart, yStep)` ~4Hz；引擎按帧重绘。
- 墙：`setHeatmapWalls([ts, price, size, ...])`；实时深度：`setHeatmapProfileLiveDepth([price, size, isAsk, ...])`。
- 源选择：All（跨所聚合）或单一交易所（Binance/Bybit/OKX/… Perp/Spot），绿点 = 该源正在推流。

## 3. 设置

| 分组 | 键 | 取值 | 默认 |
|------|----|------|------|
| Source | exchange | all / binance-perp / … | binance-perp |
| Source | colorScheme | viridis / thermal / ocean / plasma / inferno / cyanFire / greenGlow / magma | viridis |
| Depth Profile | enabled / source / brightness / length | — | off / obHeatmap / normal / 100% |
| Walls | wallSignals / qualifiedSwingOnly / magnifier | bool | off / off / on |
| Mobile | preset / range | full·soft·medium·sharp / min-max | full |

## 4. 验收

- 八套调色板 LUT 单测（端点色值）；自适应 95 分位归一；列右对齐、新列追加左移；格子标量出现阈值（格宽 ≥ 28px 且行高 ≥ 12px）；
  Magnifier tooltip `Price: 67500 | Time: 12:35 | Depth: 250 BTC`；性能 200×500 60fps（GPU）/ 30fps（2D）。
