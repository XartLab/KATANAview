// SPDX-License-Identifier: AGPL-3.0-only
// 内置指标的计算（子路径 ./studies）：不碰 DOM，本机服务判断指标提醒时跟图上用同一段代码（经 @katanaview/market/studies 转出）。
export { studyDef } from './registry'
export { loadCommunityStudies } from './pine/community'
export { loadPineStudies } from './pine'
export { computeWatchSeries, studyAhead, watchBlock } from './watch-series'
/** 画线在每一根上的价：图上画的与服务判提醒用同一份。 */
export { linePrices, type LineShape } from '../drawings/line-geometry'
