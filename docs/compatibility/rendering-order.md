# Compatibility Spec · Rendering Order

## 帧调度

- `@katana/ofc` 引擎用 **dirty-flag + requestAnimationFrame**：数据/选项/几何变更 → `invalidate()`
  （`private dirty = false`，engine.ts），绘制发生在下一帧；无变更不重画。
- 面板层（liquidity/liquidation 热图）当前为反模式：常驻 rAF + 每帧全量重画。
  升级为 **dataVersion 驱动** —— 数据/窗口/range/transform 未变直接 skip（见 status.md）。

## ofc 绘制顺序（后画的盖先画的）

1. 网格 / 坐标轴（canvas 底）
2. **热图背景**（WebGPU surface 或 Canvas2D 回退）— 在 footprint 格**之下**
3. candle / footprint cells（LOD 分级，见 footprint.md）
4. imbalance dots / VRPOC 虚线
5. 十字光标 / tooltip 指令（tooltip 本体是 DOM overlay，见 api-contract.md）
6. 绘图（drawings）层 seam

> 双 GPU surface（热图 + 主图）各自独立 gate，互不连坐：一个降级 2D 不影响另一个。

## 回退路径（WebGPU）

- 主路径 vgpu（256×60 网格三 pass）；失败 → Canvas2D 回退。
- 回退画法必须从**逐格 fillRect** 改为 **ImageData 光栅缓存**：`dataVersion` 驱动的重建 +
  帧循环只 `drawImage`（见 heatmap.md）。此规则对主图 canvas 同样适用（非文本 cell 批量像素级）。
