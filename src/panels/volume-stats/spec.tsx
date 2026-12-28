// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const VolumeStatsBody = lazyBody(() => import('./VolumeStatsBody'), 'VolumeStatsBody')

// 成交量统计：功能照 OpenMarket 的 Volume Stats（2026-10-08 读自其用户指南与截图）：最近 24 小时、30 分钟一格，没有设置项。
// OpenMarket 的这个面板只跟主图走、只能开一个；我们跟别的面板一样能选品种、能联动、能多开（#38 决定 1）。

export const volumeStatsSpec: PanelSpec = {
  kind: 'volumeStats',
  tabs: [],
  fields: [],
  tools: [groupTool, symbolTool],
  Body: VolumeStatsBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
