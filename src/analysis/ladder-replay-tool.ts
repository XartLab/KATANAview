// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「连板回放」（#3124，TSP 连板梯队、复盘吧 Z07 / Z90 / Z107）：一个 LadderReplay 件加一句口径。
// 跟「连板梯队」（表）分开：那张表看现在的一档一档，这一格看一天里谁先封、谁炸了、谁又封回来。

const DATE = { '@path': '/tradeDate' }
const query = (dataset: string, params: Record<string, unknown>) => ({ '@call': 'query', args: { dataset, params } })

export const cnLadderReplay = (): AnalysisDefinition => ({
  title: t`连板回放`,
  dataModel: { params: { group: 'theme', firsts: true } },
  components: [
    { id: 'root', component: 'Column', children: ['ladder', 'note'] },
    {
      id: 'ladder',
      component: 'LadderReplay',
      ladder: query('cn.ladder', { date: DATE }),
      // 首板炸了的不在梯队表里，从炸板池补。
      broken: query('cn.broken', { date: DATE }),
      // 逐笔的封、开时刻只有最近一个交易日的；日子对不上时件里不用它。
      changes: query('cn.changes', { types: ['limit_up_seal', 'limit_up_open'] }),
      reasons: query('cn.limitUpReasons', { date: DATE }),
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`左边是昨天涨停、今天还没封住的，以及今天炸板的。封板率 = 封住 ÷（封住 + 炸板）。封单额只有最新值，回看时不显示。`,
    },
  ],
})
