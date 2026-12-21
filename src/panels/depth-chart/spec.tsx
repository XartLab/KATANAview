// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const DepthChartBody = lazyBody(() => import('./DepthChartBody'), 'DepthChartBody')

// 深度曲线：买卖两侧的累计挂单量，横轴价格、中间价居中。画法与读数照 order-flow-screener 的 Market Depth（Apache-2.0，
// 提交 3b895b7，2026-11-12 读自其源码，#1778）。没有设置项；能选品种、能联动、能多开。
// 名字不叫「市场深度」：那是 dom 面板（竖直的盘口梯）。

export const depthChartSpec: PanelSpec = {
  kind: 'depthChart',
  tabs: [],
  fields: [],
  tools: [groupTool, symbolTool],
  Body: DepthChartBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
