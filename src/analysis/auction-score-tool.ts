// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「竞价评分」（#2762，TSP A02「追高风险标记」、复盘吧 Z92「竞价牛」；规则包 #2370 的第一块）：一个 AuctionScore 件。
// 竞价榜 cn.auction 与竞价基准 cn.auctionBase 都绑联动组的交易日（工具条上选日子就是回看那天）；规则与筛选存在这一格的参数里。

const path = (name: string) => ({ '@path': `/params/${name}` })
const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string) => ({ '@call': 'query', args: { dataset, params: DATE } })

export const cnAuctionScore = (): AnalysisDefinition => ({
  title: t`竞价评分`,
  dataModel: { params: { baseDate: '', rules: '', saved: '', view: 'tiers', tier: '', minScore: '0' } },
  components: [
    { id: 'root', component: 'Column', children: ['score'] },
    {
      id: 'score',
      component: 'AuctionScore',
      auction: query('cn.auction'),
      // 基准按竞价榜那一天要（件看到竞价榜换了日子就写 baseDate）：09:25 前打开、或挂过夜，竞价换天了基准跟着重取。
      base: { '@call': 'query', args: { dataset: 'cn.auctionBase', params: { date: path('baseDate') } } },
      baseDate: path('baseDate'),
      rules: path('rules'),
      saved: path('saved'),
      view: path('view'),
      tier: path('tier'),
      minScore: path('minScore'),
      date: { '@path': '/tradeDate' },
    },
  ],
})
