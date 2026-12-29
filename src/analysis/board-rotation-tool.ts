// SPDX-License-Identifier: AGPL-3.0-only
import { RELAY_WINDOW_MIN } from '@katanaview/market/cn-board-intraday'
import { t } from '@lingui/core/macro'
import { HOLD_DEFAULT } from './board-relay-model'
import type { AnalysisDefinition } from './definition'

// 内置工具「板块盘中轮动」（TSP L16、复盘吧 Z103「盘中资金动向」）：一个 BoardRotation 件（两种画法：曲线带切换走势与榜单、「轮到谁」）加一句口径。
// 数据集是本机服务存的板块资金流向分钟快照算出来的（wire/cn/board-intraday.ts），交易日绑联动组的 /tradeDate，板块写进联动组的 /sector
// （同「新浪板块」：板块名是新浪的那一套，「板块成分」跟着换）。

/** 每组几条线。依据：复盘吧 Z103 是流入前 10 与流出前 10（docs/parity/fupanba.md）。 */
const LINES_PER_SIDE = 10

const path = (name: string) => ({ '@path': `/params/${name}` })
const DATE = { '@path': '/tradeDate' }
const query = (dataset: string, params: Record<string, unknown>) => ({ '@call': 'query', args: { dataset, params } })

export const cnBoardRotation = (): AnalysisDefinition => ({
  title: t`板块盘中轮动`,
  dataModel: {
    params: {
      type: 'industry',
      view: 'lines',
      metric: 'flow',
      side: 'all',
      index: '000001.XSHG',
      minutes: RELAY_WINDOW_MIN,
      hold: HOLD_DEFAULT,
      board: '',
    },
  },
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
      index: query('cn.intraday', { symbol: path('index'), date: DATE }),
      // 「轮到谁」画法（#3124）：谁在领，点中的板块今天谁涨停（成分 ∩ 涨停池）。board 是空串时成分回空表、不去问新浪。
      relay: query('cn.boardRelay', { type: path('type'), minutes: path('minutes'), date: DATE }),
      members: query('cn.boardMembers', { board: path('board') }),
      limitUp: query('cn.limitUp', { date: DATE }),
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`本机服务在交易时段每分钟存一份新浪板块资金流向，没开着的分钟照实断开、不补。涨跌幅是成分平均，净流入是全部成交的流入减流出（不是主力口径）。`,
    },
  ],
})
