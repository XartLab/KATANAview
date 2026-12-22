// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const LiquidityStatsBody = lazyBody(() => import('./LiquidityStatsBody'), 'LiquidityStatsBody')

// 流动性统计：功能照 OpenMarket 的 Liquidity Stats（2026-10-08 读自其用户指南与截图）：离中间价 2.5% 以内的限价单，
// 最近 24 小时、30 分钟一格，没有设置项。能选品种、能联动、能多开（#38 决定 1）。

export const liquidityStatsSpec: PanelSpec = {
  kind: 'liquidityStats',
  tabs: [],
  fields: [],
  tools: [groupTool, symbolTool],
  Body: LiquidityStatsBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
