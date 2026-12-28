// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「选股公式」（#2733，复盘吧 Z94「公式库」、tick-stock-panel S03 / S09）：一个 FormulaScreen 件（左栏公式、口径与阈值、合并结果）加一句说明。
// 界面文字不写参考产品的名字（出处在注释与 PR）；价格按交易所昨收后复权、新股头几天不算这类细节在 cn-formulas.ts。
// 数据集是本机服务对全市场日线存档跑公式出的两张表（wire/cn/formulas.ts），交易日绑联动组的 /tradeDate（回放）；
// 范围与本机阈值作为参数交给服务（服务按它们算命中与走势），策略池、盯着、筛哪条只在界面里用。

const DATE = { '@path': '/tradeDate' }
const query = (dataset: string) => ({
  '@call': 'query',
  args: {
    dataset,
    params: { date: DATE, scope: { '@path': '/params/scope' }, settings: { '@path': '/params/settings' } },
  },
})

export const cnFormulaScreen = (): AnalysisDefinition => ({
  title: t`选股公式`,
  dataModel: {
    params: { scope: 'filtered', hidden: '', watch: '', focus: '', settings: '', display: 'table', sort: 'hits' },
  },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'screen', 'note'] },
    { id: 'controls', component: 'Row', children: ['scope'] },
    {
      id: 'scope',
      component: 'Select',
      label: t`范围`,
      value: { '@path': '/params/scope' },
      options: [
        { value: 'filtered', label: t`排除 ST 与北交所` },
        { value: 'all', label: t`全部` },
      ],
    },
    {
      id: 'screen',
      component: 'FormulaScreen',
      hits: query('cn.formulaHits'),
      counts: query('cn.formulaCounts'),
      ...Object.fromEntries(
        ['hidden', 'watch', 'focus', 'settings', 'display', 'sort'].map((name) => [
          name,
          { '@path': `/params/${name}` },
        ]),
      ),
      date: DATE,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`由本机服务对全市场日线逐只算，每天只用那天以前的数据，选往日就是回放。日线不够根数的票不参与。「新」是前一个交易日没命中、这一天命中。只是选股条件，不是买卖建议。`,
    },
  ],
})
