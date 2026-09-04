# Compatibility Spec · API Contract

内部 API 契约（框架无关核心 + 面板 + 适配器）。上游数字 enum 的映射见 `source-discrepancies.md`。

## 图表引擎适配器（`lib/chart-engine.ts` + `lib/chart-adapters.ts`）

- `ChartEngineAdapter` 是主价格图引擎的契约；`LightweightChartsAdapter` 为唯一 active 引擎，
  `klinecharts` / `kline-orderbook-chart` 为占位槽（不接入）。
- 逃生舱：`getSeriesForVendorExtensions()` / `subscribeChartClick()` 供 VRVP / 绘图 primitive 挂载。

## 面板契约（`PanelSpec`）

每个面板声明 `type / component / 数据来源 / quoteBound / 多实例策略 / 设置 schema / PAPER 风险边界`。
订单流面板：`orderflow`（OFC）、`liquidity`（LHEAT）、`liquidation`（LQHEAT）、`orderbook`（DOM）、
`depthprofile`（DP）、`tickstream`（TS）、`tpo`（TPO）、`footprint`。

## 命名 enum（不暴露裸数字）

内部一律用命名 enum / 字符串联合。上游 `0/1/2`（Candle/Heatmap/Footprint）等数字语义只出现在
兼容适配层，不进业务 API。

## 引擎事件面（`@katana/ofc`）

- 指针：pointerdown/move/up/leave + pinch（单指平移、双指捏合、draw-mode 状态机）。
- 渲染：dirty-flag + requestAnimationFrame（见 `rendering-order.md`）。
- 数据：`setBars / pushPrints / pushDepth / setHeatmap / appendHeatmapColumn / pushWalls`。
- 绘图：`startDrawing(tool) / cancelDrawing / setDrawings / exportDrawings / importDrawings`。
- 事件：`onTooltip`（DOM overlay 由面板层画，不硬画进 canvas）、`onDrawingComplete/Cancel/Selected/DblClick`。

## tooltip 约定

tooltip 由应用层 DOM 绘制（十字光标/坐标轴为 DOM overlay）；canvas 只输出绘制指令。
交互节流见 `interaction-contract.md`。
