// SPDX-License-Identifier: AGPL-3.0-only
// 图表包的 GPU 出口（第二个出口 `@katanaview/chart/gpu`）：用了 three.js，只给画图 Worker 引入，主线程的包里不带它。
// 决策记录 0006：画图 Worker 里一个渲染器、一块不显示的画布，每层画完拷进面板自己的画布。

export { GpuStage, type StageLayer, type StageTarget } from './stage'
export {
  HeatmapLayer,
  MAX_BUBBLES,
  MAX_PATH_SEGMENTS,
  MAX_RECTS,
  type HeatBubble,
  type HeatPath,
  type HeatRect,
  type HeatmapScene,
} from './heatmap-layer'
export {
  TERRAIN_HEIGHT,
  groundPerPixel,
  groundProjector,
  placeCamera,
  type GroundProjector,
  type HeatCamera,
} from './heatmap-terrain'
