// heatmap-ring-buffer —— 纯重新导出 shim（issue #ofc-visual-parity Task 0）。
//
// 实体定义已迁往 packages/ofc/src/heatmap.ts（@katana/ofc 包）——本模块头部注释当初就点名
// "OFC 热力层的统一接入是后续步骤"，现在落地：引擎（engine.ts）和本仓 LHM 面板两个消费方
// 共用同一份实现，不再各自维护副本。这里只重新导出，保证全仓只有一处定义、不会漂移
// （同 lib/orderflow-data.ts 对 FootprintBar/OrderBook 类型的既有重新导出模式）。
//
// 消费方：components/terminal/panels/liquidity-heatmap.tsx（LHM 面板）+
// packages/ofc/src/engine.ts（OFC 热力层，经 @katana/ofc 包内直接导入，不走本 shim）。

export {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  intensityToAlpha,
} from '@katana/ofc'

export type { HeatLevel, HeatColumn, HeatmapRingStats, IntensityMode } from '@katana/ofc'
