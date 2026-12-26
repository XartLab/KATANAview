// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { PAST } from './next-seal-model'
import { PICK } from './next-seal-model'

// 内置工具「明日连板概率」（#3124，TSP 连板梯队与晋级率、复盘吧 Z46「昨日计划今日核对」）：一个 NextSeal 件加一句口径。
// 跟「明日验证」（cn-next-day）分开：那一格是自己写条件、到时候判对错；这一格是拿过去一年的数估，回头能看上一天估得准不准。

const DATE = { '@path': '/tradeDate' }
const query = (dataset: string, params: Record<string, unknown>) => ({ '@call': 'query', args: { dataset, params } })

export const cnNextSeal = (): AnalysisDefinition => ({
  title: t`明日连板概率`,
  dataModel: { params: { ...PICK, back: null } },
  components: [
    { id: 'root', component: 'Column', children: ['seals', 'note', 'bands'] },
    {
      id: 'seals',
      component: 'NextSeal',
      ladder: query('cn.ladder', { date: DATE }),
      reasons: query('cn.limitUpReasons', { date: DATE }),
      // 上一个交易日的：点「看…估得准不准」才有日期（件里写进 /params/back），没点时是 null（空串过不了日期校验），query 把它丢掉，取最近一天。
      before: query('cn.ladder', { date: { '@path': '/params/back' } }),
      beforeReasons: query('cn.limitUpReasons', { date: { '@path': '/params/back' } }),
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`再涨停 = 次日收盘仍封住涨停。统计范围是同花顺 ${PAST.from} 到 ${PAST.to} 的涨停池。盈亏按涨停价买入计算，已做除权调整，未扣手续费；买入后当天炸板的不计入，所以实际打板的结果多半比这里差。`,
    },
    {
      id: 'bands',
      component: 'Text',
      variant: 'note',
      text: t`两条色带是次日收盘的涨跌分布，从左到右：跌 5% 以上、跌或平、涨、涨 5% 以上。`,
    },
  ],
})
