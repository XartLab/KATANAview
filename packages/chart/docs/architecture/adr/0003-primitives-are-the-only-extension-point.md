# 0003 — 往图上加东西只走可画层

**状态：** 已采纳 · **来源：** 2026-10-06，用户确认（工程对标 lightweight-charts 与 Vela）

## 背景

极值标注、最高最低、动量箭头、脉冲最早都硬写在渲染里。以后还有绘图工具、委托 / 持仓线、告警线、订单流叠加；每样都硬写，
渲染会变成一堆 if。lightweight-charts 用 primitive、Vela 用 renderer layer 解决同一个问题。

## 决定

- 定义 `ChartPrimitive`（照 lightweight-charts 的 series / pane primitive）：`draw`、`axisLabels`、`autoscale`、`hitTest`、`animating`、
  `attached / detached`，三个叠放层 `bottom` / `normal` / `top`。
- 内置装饰也改成可画层，跟外部挂的走同一条路。价格线是现成的可画层。

## 后果与取舍

- 新的图上元素不用改引擎，只写一个可画层。
- 可画层拿到的是只读视图（`PrimitiveScope`），不能直接改引擎状态，需要重画时调 `requestUpdate`。
- 可画层多了以后每帧都要遍历；性能问题按基准再优化（见路线）。

## 不变量

**`render/` 与 `view/` 里没有针对某个功能的硬写画法；图上的附加元素都是 `ChartPrimitive`。**
