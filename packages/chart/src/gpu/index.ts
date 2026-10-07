// 图表包的 GPU 出口（第二个出口 `@katanaview/chart/gpu`）：用了 three.js，只给画图 Worker 引入，主线程的包里不带它。
// 决策记录 0006：整个工作区一个渲染器、一块画布，层用 viewport + scissor 各画一块。

export { GpuStage, type StageLayer, type StageRect, type StageSize } from './stage'
export { HeatmapLayer, MAX_BUBBLES, type HeatBubble, type HeatmapScene } from './heatmap-layer'
