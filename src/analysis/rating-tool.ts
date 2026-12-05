// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// A 股内置工具「技术评级」（#2665，复盘吧 Z69、TSP K01）：联动组品种的 K 线现算（平台函数 technicalRating，口径照 TradingView Technical Ratings），
// 三个仪表（震荡指标、综合、均线，照 TradingView 技术页的排法综合居中）加每一项的可展开明细。周期可选 1 小时、日线、周线，默认日线。
// 样例（piece-samples.ts 的 Rating）用同一份定义，免得两处各写一份字段名。

export const cnTechnicalRating = (): AnalysisDefinition => ({
  title: t`技术评级`,
  dataModel: { params: { interval: 'D' } },
  components: [
    { id: 'root', component: 'Column', children: ['interval', 'rating'] },
    {
      id: 'interval',
      component: 'Select',
      label: t`周期`,
      value: { '@path': '/params/interval' },
      options: [
        { value: 'H1', label: t`1 小时` },
        { value: 'D', label: t`日线` },
        { value: 'W', label: t`周线` },
      ],
    },
    {
      id: 'rating',
      component: 'Rating',
      rows: {
        '@call': 'technicalRating',
        args: { symbol: { '@path': '/symbol' }, interval: { '@path': '/params/interval' } },
      },
      groups: [
        {
          label: t`震荡指标`,
          valueField: 'oscScore',
          sellField: 'oscSell',
          neutralField: 'oscNeutral',
          buyField: 'oscBuy',
        },
        { label: t`综合`, valueField: 'score', sellField: 'sell', neutralField: 'neutral', buyField: 'buy' },
        { label: t`均线`, valueField: 'maScore', sellField: 'maSell', neutralField: 'maNeutral', buyField: 'maBuy' },
      ],
      itemsField: 'items',
    },
  ],
})
