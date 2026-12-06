// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「历史牛股」（#2729，复盘吧 Z63）：一个 BullHistory 件加一句口径。数据集 cn.bullHistory 由本机服务存的全市场日线回算
// （wire/cn/bull-history.ts），回放日绑联动组的 /tradeDate（PIT：往日只用那天及以前的日线）。N、年月、题材的切换在件里。

const path = (name: string) => ({ '@path': `/params/${name}` })

export const cnBullHistory = (): AnalysisDefinition => ({
  title: t`历史牛股`,
  dataModel: { params: { days: '20', year: 'all', month: 'all', theme: 'all' } },
  components: [
    { id: 'root', component: 'Column', children: ['board', 'note'] },
    {
      id: 'board',
      component: 'BullHistory',
      rows: {
        '@call': 'query',
        args: { dataset: 'cn.bullHistory', params: { days: path('days'), date: { '@path': '/tradeDate' } } },
      },
      days: path('days'),
      year: path('year'),
      month: path('month'),
      theme: path('theme'),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`涨幅 = 段内最高收盘 ÷ 起点前一日收盘 − 1，前复权（按交易所昨收连乘，除权那天不算大跌）。每只票取 N 个交易日里涨得最多的段，不重叠、最多 3 段，全市场取前 200 段（待定）。新股剔除上市后 20 个交易日，ST 照列、带标。题材是段内涨停原因里出现最多的，没存到写「—」。回放往日只用那天及以前的日线，见顶日就是那天的标「进行中」。点一行，图上框出起点到见顶。`,
    },
  ],
})
