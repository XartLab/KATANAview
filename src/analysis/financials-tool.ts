// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「财务分析」（#2756，TSP C01–C03）：一个 Financials 件（核心指标卡、三表、报告期对比）加一句口径。
// 数据集 cn.financials 绑联动组的品种（/symbol），换品种就换；按公告日对齐的说明在件的报头上。

export const cnFinancials = (): AnalysisDefinition => ({
  title: t`财务分析`,
  components: [
    { id: 'root', component: 'Column', children: ['financials', 'note'] },
    {
      id: 'financials',
      component: 'Financials',
      table: { '@call': 'query', args: { dataset: 'cn.financials', params: { symbol: { '@path': '/symbol' } } } },
      symbol: { '@path': '/symbol' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`按公告日对齐，只看昨天以前公告的报告；单季是本期累计减同年上一期，同比去年同期 ≤0 不算`,
    },
  ],
})
