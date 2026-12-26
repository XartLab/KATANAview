// SPDX-License-Identifier: AGPL-3.0-only
// 内置指标的计算（子路径 ./studies）：不碰 DOM，本机服务判断指标提醒时跟图上用同一段代码（经 @katanaview/market/studies 转出）。
export { studyDef } from './registry'
export { computeWatchSeries, watchBlock } from './watch-series'
