// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「概念强度」（#2856，TSP L13「领涨主线与领跌方向」、L14「概念矩阵」）：一个 BoardStrength 件加一句口径。
// 板块名单与涨跌幅来自 cn.fundFlow（新浪），成分来自 cn.boardMembers（新浪，件自己逐个取），连板数来自 cn.limitUp；
// 不带日期，同「热门板块」「新浪板块」：按服务的时钟取当时的数（回放、拨时钟时是那时的）。概念与行业两套分开算，不混。

export const cnBoardStrength = (): AnalysisDefinition => ({
  title: t`概念强度`,
  dataModel: { params: { type: 'concept', sort: 'strength' } },
  components: [
    { id: 'root', component: 'Column', children: ['strength', 'note'] },
    {
      id: 'strength',
      component: 'BoardStrength',
      boards: { '@call': 'query', args: { dataset: 'cn.fundFlow', params: { type: { '@path': '/params/type' } } } },
      params: { '@path': '/params' },
      sector: { '@path': '/sector' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`口径照 tick-stock-panel：龙头分 = 涨幅 35%、换手 22%、成交额 18%、市值 15%、量比 7%、连板 3%；板块强度 = 均涨幅 38%、上涨占比 20%、强势股（涨 5% 以上）占比 16%、成交额 12%、龙头分 14%。跟它不同：缺的数不当 0，那一项不进分，悬停拆解条看按几项算。板块、成分与行情都是新浪的，涨停与连板来自东方财富涨停池。数据来自公开网页接口，不是官方 API。`,
    },
  ],
})
