// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「涨停还剩几只」（#3124，TSP A01、复盘吧 Z35 / Z91）：一个 AuctionHold 件加一句口径。
// 跟「竞价」（cn-auction，明细榜）分开：那一格看 9:25 的结果，这一格看 9:15 到 9:25 之间谁掉了。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string) => ({ '@call': 'query', args: { dataset, params: DATE } })

export const cnAuctionHold = (): AnalysisDefinition => ({
  title: t`涨停还剩几只`,
  dataModel: { params: { show: 'all' } },
  components: [
    { id: 'root', component: 'Column', children: ['hold', 'note'] },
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
      text: t`挂着 = 那一分钟的匹配价就是涨停价。没撮合的买单 = 涨停价上买的比卖的多出来的部分。9:20 之前能撤单；之后不能，再掉是卖单把价压下来了。一分钟一份，是本机服务在 9:15 到 9:25 之间存的，那段时间没开就没有这一天。`,
    },
  ],
})
