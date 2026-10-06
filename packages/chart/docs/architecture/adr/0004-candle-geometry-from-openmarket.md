# 0004 — K 线几何照 OpenMarket，与画法分开

**状态：** 已采纳 · **来源：** 2026-10-06，用户确认

## 背景

K 线是图表的门面。用户对照 OpenMarket 的 WebGL K 线，觉得我们的不够精致（影线太细、边缘发糊）。现在用 Canvas2D 画，以后要改走 GL。

## 决定

- 照 OpenMarket 的 K 线着色器取参数：实体宽 = 间距 × 70% − 1px，横向对齐物理像素、纵向不取整，影线 1 个 CSS 像素取整，
  宽过 6px 的实体有圆角（宽的 10%，最多 6px），影线伸进实体 1 个 CSS 像素。完整规则见 [渲染](../rendering.md)。
- 几何单独放在 `render/candle-geometry.ts`，只算形状、不画；Canvas2D 与以后的 GL 共用。

## 后果与取舍

- 换 GL 时只换画法，几何与测试不动。
- 已知差别：OpenMarket 宽实体的柔边约 1 个 CSS 像素，Canvas2D 原生抗锯齿约 1 个物理像素，改走 GL 时补齐。
- K 线外观以后还要专门设计；参数集中在 `CANDLE` 常数里，方便一起调。

## 不变量

**K 线的形状只由 `candle-geometry.ts` 算出；任何画法（Canvas2D、GL）都从它取形状，不各算一套。**
