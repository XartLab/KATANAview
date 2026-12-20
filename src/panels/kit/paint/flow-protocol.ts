// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeBarRule } from '@katanaview/chart'
import type { SeriesEvent } from '../order/trade-series'

// 订单流 Worker 的消息（#101、#102）：主线程按面板开一条柱序列（数据源、品种、柱的规则、最小价位、加载天数，或只加载最近多久），
// Worker 按数据源 id 自己建数据源（跟画图 Worker 一样，图表包决策记录 0006），在后台取逐笔、建柱，把建好的柱报回来。
// 建柱是纯计算、一天要算好几秒，跟画图分开放：放在画图 Worker 里会挤掉别的面板的帧。

export type FlowOpen = {
  id: number
  source: string
  symbol: string
  rule: TradeBarRule
  tickSize: number
  days: number
  since: number | null
  /** 补推没给主动方向的成交的方向（见 SeriesOptions.inferSide）。 */
  inferSide?: boolean
}

export type ToFlow = ({ type: 'open' } & FlowOpen) | { type: 'close'; id: number }

export type FromFlow = { id: number; event: SeriesEvent }
