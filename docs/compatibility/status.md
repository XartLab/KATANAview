# Compatibility Spec · Status & Roadmap

冻结快照：2026-09 · 参考 TapeDelta `kline-orderbook-chart` ~1.6.x（闭源，只以公开资料/API 面为准）。

## 能力差距 → 升级 roadmap

| # | 差距 | 现状 | 目标 | 依赖 |
|---|---|---|---|---|
| 1 | ~~L2 流健壮性~~ ✅ | `@depth20@100ms` 整表替换；已补 u 单调性（`lastUpdateId`/`u` 容忍读取，乱序/迟到/重复丢弃）+ 指数退避（1000ms 基数 ×2，封顶 30s，+0-25% jitter），onopen 重置基线与 attempt | — | — |
| 2 | 全深热图 | 20 档天花板，60 行网格 2/3 恒空 | 升级 `@depth@100ms` 全深 diff 流 + U/u/pu + REST 重同步（data-contract.md 9 步） | — |
| 3 | tick size 偏差 | `inferTickFromPrice` 启发式（BTC/DOGE 已证错位） | exchangeInfo `PRICE_FILTER.tickSize` 经服务端代理下发 | — |
| 4 | ~~Canvas2D 回退画法~~ ✅ | ofc `renderHeatLayer` 2D 回退改为 **offscreen 光栅缓存**（数据/几何/样式复合键门控重建，帧循环只 drawImage；样式键覆盖 setOptions/setTheme 不 bump 的场景） | — | — |
| 5 | 热图面板调度 | 常驻 rAF + 每帧全量重画（idle 空转） | dataVersion 驱动 skip 重画 | — |
| 6 | wheel 缩放锚点 | 右边缘锚定（非光标） | 光标锚定；与 pinch（中点锚）统一 | ofc touch 重构 |
| 7 | 命中测试 | 锁在 draw-mode 内 | 移出 draw-mode，独立命中通道 | drawings 层 |
| 8 | footprint 增量 | live/回放全量重建（`trades.slice().reverse()` + 每事件重算） | 持久 per-bar Map 增量累加，滚出窗口才淘汰 | — |
| 9 | 每帧分配 | `bars.slice()` 每帧拷贝 | 零分配视图/复用缓冲 | — |
| 10 | 死依赖 | `@tanstack/*` 零 import | 移除 | — |
| 11 | 双轨聚合语义 | 面板 footprint.tsx（lwofc）+ ofc 各自聚合 | **共享聚合层**（ofc `aggregate.ts` 输出 levels 供双方消费），**渲染保留 lwofc 轮子**，不重建 footprint 渲染 | — |

## 已核对为无差距 / 刻意差异

- **WebGPU 回退是强制的**（Firefox 阻塞，非 W3C Baseline）。WebGPU 主路径仅 Chromium 144+/Safari 26+；
  Firefox 桌面仅部分（Win 141+ / Apple-Silicon 147+），Firefox Android 无。**"~85.99% 使用率"已被对抗验证驳回，不得引用。**
- isBuyerMaker 语义已核验（1=主动卖→bidVolume；0=主动买→askVolume）。
- `@depth20@100ms` 是 top-N 快照流，整表替换**显示正确**（非增量 diff）。
- footprint LOD 阈值（10/34px）、imbalance 参数（ratio 3.0 等）为我们自己的实现，不冒充上游。
- 双 GPU surface 独立 gate，互不连坐。

## 验证基线

- `pnpm test` 全套绿：ofc 引擎单测 + 面板测试 + visual/orderflow-longrun + heatmap-ringbuffer + adaptive-intensity。
- 手动：GPU on/off 都出热图；缩放/拖拽/双击复位/触控捏合；footprint grouping/imbalance/VRPOC/色系。
