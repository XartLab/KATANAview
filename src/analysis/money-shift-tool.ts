// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { SPAN_DEFAULT } from './money-shift-model'

// 内置工具「资金轮动」（#3124，复盘吧 Z103 / Z100、TSP L16）：一个 MoneyShift 件加一句口径。
// 分钟数据跟「板块盘中轮动」同一份快照（wire/cn/board-intraday.ts），单独成一个工具是因为它要全部板块的全天流水，只在打开它时才取。

const path = (name: string) => ({ '@path': `/params/${name}` })
const DATE = { '@path': '/tradeDate' }
const query = (dataset: string, params: Record<string, unknown>) => ({ '@call': 'query', args: { dataset, params } })

export const cnMoneyShift = (): AnalysisDefinition => ({
  title: t`资金轮动`,
  dataModel: { params: { type: 'industry', minutes: SPAN_DEFAULT, labels: false, board: '', side: 'inflow' } },
  components: [
    { id: 'root', component: 'Column', children: ['shift', 'note'] },
    {
      id: 'shift',
      component: 'MoneyShift',
      flow: query('cn.boardFlowTrail', { type: path('type'), date: DATE }),
      // 点中的板块里谁在吸钱：成分 ∩ 个股资金榜，流出的板块看流出榜。board 是空串时成分回空表、不去问新浪。
      members: query('cn.boardMembers', { board: path('board') }),
      stocks: query('cn.stockFlow', { side: path('side') }),
      limitUp: query('cn.limitUp', { date: DATE }),
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`本机服务在交易时段每分钟存一份新浪板块资金流向，没有运行的时段留空，不补数据。净流入 = 全部成交的流入减流出（不是主力资金口径）；↑↓ 表示名次比前一时段升降了几名。`,
    },
  ],
})
