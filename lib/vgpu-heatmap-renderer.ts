// Re-export 垫片 —— GPU 热图渲染器实现真源已迁入 @katana/ofc
//（packages/ofc/src/vgpu-heatmap-renderer.ts）。依赖方向 host → 包。
// 注意：渲染器遥测已改为 TelemetrySink 注入（构造时传入 adapter，见 liquidity-heatmap.tsx），
// 不再自报宿主模块级函数。本垫片只转发类型与类，宿主如需遥测请在构造处接线。

export { VgpuHeatmapRenderer } from '@katana/ofc'
export type {
  VgpuHeatLevel,
  VgpuHeatmapPalette,
  VgpuHeatmapRenderOptions,
} from '@katana/ofc'
