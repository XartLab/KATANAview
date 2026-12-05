// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「板块盘中轮动」（TSP L16、复盘吧 Z103「盘中资金动向」）：一个 BoardRotation 件（主图、切换走势、榜单）加一句口径。
// 数据集是本机服务存的板块资金流向分钟快照算出来的（wire/cn/board-intraday.ts），交易日绑联动组的 /tradeDate，板块写进联动组的 /sector
// （同「新浪板块」：板块名是新浪的那一套，「板块成分」跟着换）。

/** 每组几条线。依据：复盘吧 Z103 是流入前 10 与流出前 10（docs/parity/fupanba.md）。 */
const LINES_PER_SIDE = 10

const path = (name: string) => ({ '@path': `/params/${name}` })
const DATE = { '@path': '/tradeDate' }
const query = (dataset: string, params: Record<string, unknown>) => ({ '@call': 'query', args: { dataset, params } })

export const cnBoardRotation = (): AnalysisDefinition => ({
  title: t`板块盘中轮动`,
  dataModel: { params: { type: 'industry', metric: 'flow', side: 'all', index: '000001.XSHG' } },
  components: [
    { id: 'root', component: 'Column', children: ['rotation', 'note'] },
    {
      id: 'rotation',
      component: 'BoardRotation',
      lines: query('cn.boardIntraday', {
        type: path('type'),
        by: path('metric'),
        limit: LINES_PER_SIDE,
        pin: { '@path': '/sector' },
        date: DATE,
      }),
      rotation: query('cn.boardRotation', { type: path('type'), date: DATE }),
      rank: query('cn.boardIntradayRank', { type: path('type'), date: DATE }),
      index: query('cn.intraday', { symbol: path('index') }),
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`本机服务在交易时段每分钟存一份新浪板块资金流向，没开着的分钟照实断开、不补。涨跌幅是成分平均，净流入是全部成交的流入减流出（不是主力口径）。口径照 tick-stock-panel：切换走势比的是前 10 名与 1 小时前的重合，活跃度是近 30 分钟成交额（新浪流入加流出，待核对），综合分是涨幅与资金各半。`,
    },
  ],
})
