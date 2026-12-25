// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「板块强弱图」（#3124，TSP L12 / L13、复盘吧 Z60 / Z100）：一个 BoardQuadrant 件加一句口径。
// 跟「板块涨幅轮动」（表）同一份 cn.boardRankRotation：那张表看名次，这张图看强弱往哪边转。

const DATE = { '@path': '/tradeDate' }
const path = (name: string) => ({ '@path': `/params/${name}` })
const query = (dataset: string, params: Record<string, unknown>) => ({ '@call': 'query', args: { dataset, params } })

export const cnBoardQuadrant = (): AnalysisDefinition => ({
  title: t`板块强弱图`,
  dataModel: { params: { kind: 'concept', look: 10, labels: false, board: '' } },
  components: [
    { id: 'root', component: 'Column', children: ['map', 'note'] },
    {
      id: 'map',
      component: 'BoardQuadrant',
      // 最多 30 天：近 10 天的累计加 3 天前的对比，能往回拖 18 天。
      days: query('cn.boardRankRotation', { date: DATE, kind: path('kind'), days: 30 }),
      members: query('cn.themeMembers', { date: DATE, board: path('board') }),
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`比大盘 = 板块指数的涨跌幅减全部板块的平均；概念不含昨日涨停、融资融券这类不是题材的，行业是申万二级。这张图说的是现在强弱往哪边转，不是明天涨跌：拿 2024-05 到 2026-12 的真实板块日线算过，四个角第二天比大盘都差不到 0.1%。`,
    },
  ],
})
