// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「A 股事件日历」（#2699，复盘吧 Z44「次日事件」、Z68「财经日历 · A 股部分」）：一个 CnEvents 件（读数、药丸、周视图 / 列表视图）加一句口径。
// 交易日绑联动组的 /tradeDate（锚定那一周与下一周），自选的票置顶（/watchlist）。看板一格只看一天时，格子的参数写 focus（board.ts）。

export const cnEvents = (): AnalysisDefinition => ({
  title: t`A 股事件日历`,
  dataModel: { params: { view: 'week', kinds: [], focus: '' } },
  components: [
    { id: 'root', component: 'Column', children: ['events', 'note'] },
    {
      id: 'events',
      component: 'CnEvents',
      rows: { '@call': 'query', args: { dataset: 'cn.events', params: { date: { '@path': '/tradeDate' } } } },
      date: { '@path': '/tradeDate' },
      watchlist: { '@path': '/watchlist' },
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`日子一律按上海交易日：事件日是周末或休市日的归到下一个交易日并写「顺延」。解禁的「占流通」是本次解禁股占解禁前流通股，大 ≥ 25%、中 5%–25%、小 < 5%（按近一年分布定的，待验证）。停复牌只问到下一个交易日，更晚的停牌多数还没公告。数据来自东方财富数据中心的公开网页接口。`,
    },
  ],
})
