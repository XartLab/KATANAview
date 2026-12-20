// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 题材涨停首屏的两个内置工具（#2739，复盘吧 Z90「题材涨停」）：题材卡与涨停瀑布图（LimitDesk）、两市预测成交（TurnoverForecast）。
// 交易日绑联动组的 /tradeDate：选往日就是那天的四池与那天的分时节奏（回放）；预测成交件里还能悬停或拖动看当天任一分钟。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})

export const cnLimitDesk = (): AnalysisDefinition => ({
  title: t`题材涨停`,
  dataModel: { params: { sort: 'count', query: '' } },
  components: [
    {
      id: 'root',
      component: 'LimitDesk',
      limitUp: query('cn.limitUp', DATE),
      broken: query('cn.broken', DATE),
      reasons: query('cn.limitUpReasons', DATE),
      prevLimitUp: query('cn.prevLimitUp', DATE),
      sort: { '@path': '/params/sort' },
      query: { '@path': '/params/query' },
    },
  ],
})

export const cnTurnoverForecast = (): AnalysisDefinition => ({
  title: t`预测成交`,
  components: [
    {
      id: 'root',
      component: 'TurnoverForecast',
      rows: query('cn.turnoverProjection', DATE),
      sentiment: query('cn.sentiment', DATE),
    },
  ],
})
