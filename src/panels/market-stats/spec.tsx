// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const MarketStatsBody = lazyBody(() => import('./MarketStatsBody'), 'MarketStatsBody')

// 市场统计：功能照 OpenMarket 的 Market Stats（2026-10-08 读自其用户指南与截图）：头部（品种、交易所、最新价、TPS）、
// 盘口深度、成交流三段，各带小折线与悬停；没有设置项。能选品种、能联动、能多开（#38 决定 1）。

export const marketStatsSpec: PanelSpec = {
  kind: 'marketStats',
  tabs: [],
  fields: [],
  tools: [groupTool, symbolTool],
  Body: MarketStatsBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
