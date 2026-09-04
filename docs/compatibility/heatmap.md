# Compatibility Spec · Heatmap

## 存储与侧保留（`@katana/ofc` heatmap-ring-buffer.ts）

- `HeatmapRingBuffer`：固定容量**环形列**存储，逐出列 Map.clear + 对象池（稳态零分配）。
- **买卖侧分别保存**：`HeatLevel = { bid, ask }`，`addLevel(col, price, bid, ask)` 分别累加，
  渲染期才合并 —— 顶替求和只发生在渲染层，数据层不丢侧信息。
- `IntensityScaler`：`scale(buf, 'adaptive'|'max')` 取每列 colMax；`normalize` =
  `pow(min(1, value/scale), gamma=0.5)`；`intensityToAlpha` 线性映射到 `[alphaMin, alphaMax]`。

## 渲染：GPU + 回退（WebGPU 真相，已核验）

| 层 | 状态 | 要求 |
|---|---|---|
| WebGPU（vgpu） | 主路径（256×60 网格三 pass） | 仅 **Chromium 144+ / Safari 26+** 生产可用；Firefox 桌面仅部分（Win 141+ / Apple-Silicon 147+），Firefox Android 无 |
| Canvas2D 回退 | **✅ offscreen 光栅缓存**（ofc `renderHeatLayer`，2026-09 落地） | 数据/几何/样式复合键门控重建（样式键覆盖色系/强度/alpha/衰减及 theme up/down 派生色），帧循环只 `drawImage`，不再逐格 fillRect |
| WebGL1 中档 | 未实现（可选） | 覆盖低端机/WebView；单 texture + texSubImage2D |

- **强制回退**：WebGPU 不是 W3C Baseline（Firefox 阻塞）。**禁止引用"~85.99% 使用率"**（已被对抗验证驳回）。
- 数据源天花板：liquidity 热图来自 `useBinanceL2` 20 档 → 全深需升级 diff 流（见 data-contract.md）。

## 面板调度

- 两个热图面板当前**常驻 rAF + 每帧全量重画**（idle 空转反模式）；ofc 引擎是脏标记 ✅。
- 升级：面板改 **dataVersion 驱动** —— 数据/窗口未变直接 skip 重画（见 status.md）。

## 归一化语义（对齐上游 `setHeatmapRange(min,max)`）

`value <= min → 透明`；`value >= max → 最大强度`；中间线性。LUT 为近似色板，不冒充上游精确 LUT。
