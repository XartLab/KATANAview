// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_PRICES_PAINTER, createAllPricesPainter } from './panels/all-prices/all-prices-painter'
import { BID_ASK_PAINTER, createBidAskPainter } from './panels/bid-ask-tape/bid-ask-painter'
import { BOOK_DELTA_PAINTER, createBookDeltaPainter } from './panels/book-delta/book-delta-painter'
import { DEPTH_CHART_PAINTER, createDepthChartPainter } from './panels/depth-chart/depth-chart-painter'
import { DOM_PAINTER, createDomPainter } from './panels/dom/dom-painter'
import { createHeatmapPainter } from './panels/heatmap/heatmap-painter'
import { HEATMAP_PAINTER } from './panels/heatmap/heatmap-view'
import { LIQUIDITY_STATS_PAINTER, createLiquidityStatsPainter } from './panels/liquidity-stats/liquidity-stats-painter'
import type { PainterFactory } from './panels/kit/paint/paint-protocol'
import { MARKET_STATS_PAINTER, createMarketStatsPainter } from './panels/market-stats/market-stats-painter'
import { TAPE_PAINTER, createTapePainter } from './panels/tape/tape-painter'
import { FLOW_PAINTER, createFlowPainter } from './panels/trades-liquidations/tl-painter'
import { VOLUME_STATS_PAINTER, createVolumeStatsPainter } from './panels/volume-stats/volume-stats-painter'

// 面板种类 → 画家：画图 Worker（paint-worker.ts）按它建画家；面板的截图测试台（e2e/harness/panel.tsx）也用这一张，
// 测的就是 Worker 里跑的那一份。热力图的画家引 three.js，所以主线程的入口（main.tsx）不许引这个文件。
export const PAINTERS: Readonly<Record<string, PainterFactory>> = {
  [DOM_PAINTER]: createDomPainter,
  [DEPTH_CHART_PAINTER]: createDepthChartPainter,
  [TAPE_PAINTER]: createTapePainter,
  [HEATMAP_PAINTER]: createHeatmapPainter,
  [ALL_PRICES_PAINTER]: createAllPricesPainter,
  [BID_ASK_PAINTER]: createBidAskPainter,
  [BOOK_DELTA_PAINTER]: createBookDeltaPainter,
  [VOLUME_STATS_PAINTER]: createVolumeStatsPainter,
  [LIQUIDITY_STATS_PAINTER]: createLiquidityStatsPainter,
  [MARKET_STATS_PAINTER]: createMarketStatsPainter,
  [FLOW_PAINTER]: createFlowPainter,
}
