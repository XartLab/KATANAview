// Re-export 垫片 —— 热图 ring buffer + 自适应强度归一化的实现真源已迁入
// @katana/ofc（packages/ofc/src/heatmap-ring-buffer.ts）。依赖方向 host → 包。
// 保持既有 `import ... from '@/lib/heatmap-ring-buffer'` 路径有效，liquidity-heatmap.tsx
// 及其测试零改动；如需新增实现改动请改包内文件，勿在本垫片内扩展。

export {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  intensityToAlpha,
} from '@katana/ofc'
export type {
  HeatColumn,
  HeatLevel,
  HeatmapRingStats,
  IntensityMode,
} from '@katana/ofc'
