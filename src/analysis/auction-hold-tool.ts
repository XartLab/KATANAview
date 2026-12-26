// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「涨停留存」（#3124，TSP A01、复盘吧 Z35 / Z91）：一个 AuctionHold 件加口径和数据来源两段。
// 跟「竞价」（cn-auction，明细榜）分开：那一格看 9:25 的结果，这一格看 9:15 到 9:25 之间谁掉了。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string) => ({ '@call': 'query', args: { dataset, params: DATE } })

export const cnAuctionHold = (): AnalysisDefinition => ({
  title: t`涨停留存`,
  dataModel: { params: { show: 'all' } },
  components: [
    { id: 'root', component: 'Column', children: ['hold', 'note', 'source'] },
    {
      id: 'hold',
      component: 'AuctionHold',
      queue: query('cn.auctionQueue'),
      prev: query('cn.prevLimitUp'),
      // 开盘以后封住没有；开盘前没有，件里就不写。
      ladder: query('cn.ladder'),
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`留在涨停价 = 那一分钟的匹配价等于涨停价。未撮合买单 = 涨停价上买单比卖单多出的部分。9:20 之前可以撤单；之后不能撤，再掉下来就是卖单压低了价格。`,
    },
    {
      id: 'source',
      component: 'Text',
      variant: 'note',
      text: t`数据由本机服务在 9:15 到 9:25 之间每分钟存一份，当时没有运行就没有这一天的数据。`,
    },
  ],
})
